import express from "express";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diffLines } from "diff";
import {
  createVault, normalizeSlug, normalizeAttachmentPath, isImageName,
  extractLinks, extractEmbeds, resolveLink, resolveAttachment,
} from "./vault.js";
import { createProposals, ProposalError } from "./proposals.js";
import { createAI } from "./ai.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

// Un error de IA se reintenta solo al abrir la nota, pero no más de una vez por minuto,
// para no llamar a la API en cada visita si el problema persiste.
const ERROR_RETRY_MS = 60_000;
const MAX_NOTE_BYTES = 2 * 1024 * 1024;

const toDiff = (a, b) => diffLines(a ?? "", b ?? "").map((p) => ({
  value: p.value,
  type: p.added ? "add" : p.removed ? "del" : "same",
}));

export function createApp({
  vaultDir = path.join(root, "vault"),
  dataDir = path.join(root, "data"),
  ai = createAI(),
  logger = console,
} = {}) {
  const vault = createVault({ vaultDir, dataDir });
  const proposals = createProposals({ dataDir, vault });
  const jobs = new Set(); // promesas en curso (los tests las esperan)

  const track = (promise) => {
    jobs.add(promise);
    promise.finally(() => jobs.delete(promise));
    return promise;
  };

  // Genera resumen + revisión en segundo plano. No repite si el hash no cambió.
  function queueSummary(slug, { force = false } = {}) {
    return track((async () => {
      const note = await vault.readNote(slug);
      if (!note) return;
      const meta = await vault.getMeta(slug);
      if (!force && meta?.hash === note.hash && (meta.status === "ready" || meta.status === "pending")) return;
      await vault.setMeta(slug, { status: "pending", hash: note.hash, startedAt: new Date().toISOString() });
      try {
        const result = await ai.reviewArticle({ slug, content: note.content });
        const latest = await vault.readNote(slug);
        if (latest?.hash !== note.hash) return; // cambió mientras tanto; habrá otro trabajo
        await vault.setMeta(slug, { status: "ready", hash: note.hash, ...result, generatedAt: new Date().toISOString() });
      } catch (error) {
        logger.warn?.(`[ai] resumen de "${slug}" falló: ${error.message}`);
        await vault.setMeta(slug, { status: "error", hash: note.hash, error: error.message, failedAt: new Date().toISOString() });
      }
    })());
  }

  function queueProposalReview(p) {
    return track((async () => {
      try {
        const review = await ai.reviewProposal(p);
        await proposals.update(p.id, { aiReview: { status: "ready", ...review } });
      } catch (error) {
        logger.warn?.(`[ai] revisión de propuesta ${p.id} falló: ${error.message}`);
        await proposals.update(p.id, { aiReview: { status: "error", error: error.message } });
      }
    })());
  }

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 100 }, // el frontend sube carpetas en tandas
    fileFilter: (_req, file, cb) => cb(null, /\.(md|markdown)$/i.test(file.originalname) || isImageName(file.originalname)),
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const slugParam = (req) => normalizeSlug(String(req.query.slug ?? req.body?.slug ?? ""));

  app.get("/api/notes", wrap(async (_req, res) => res.json(await vault.listNotes())));

  app.get("/api/note", wrap(async (req, res) => {
    const slug = slugParam(req);
    const note = await vault.readNote(slug);
    if (!note) return res.status(404).json({ error: "nota no encontrada" });
    const slugs = await vault.listSlugs();
    const links = Object.fromEntries(extractLinks(note.content).map((l) => [l, resolveLink(l, slugs)]));
    const files = await vault.listAttachments();
    const embeds = Object.fromEntries(extractEmbeds(note.content).map((e) => [e, resolveAttachment(e, files)]));
    let meta = await vault.getMeta(slug);
    const retryError = meta?.status === "error" && Date.now() - Date.parse(meta.failedAt ?? 0) > ERROR_RETRY_MS;
    if (!meta || meta.hash !== note.hash || retryError) {
      queueSummary(slug);
      meta = { status: "pending" };
    }
    const openProposals = (await proposals.list({ slug, status: "open" })).length;
    res.json({ ...note, meta, links, embeds, backlinks: await vault.backlinks(slug), openProposals });
  }));

  app.post("/api/note/summary", wrap(async (req, res) => {
    const slug = slugParam(req);
    if (!(await vault.readNote(slug))) return res.status(404).json({ error: "nota no encontrada" });
    queueSummary(slug, { force: true });
    res.status(202).json({ status: "pending" });
  }));

  app.get("/api/search", wrap(async (req, res) => res.json(await vault.search(String(req.query.q ?? "")))));

  // Subida directa (el dueño del vault): notas .md e imágenes, sueltas o carpetas enteras.
  // `paths` (JSON, en el mismo orden que los archivos) trae la ruta relativa de cada uno
  // cuando se sube una carpeta; `folder` es un prefijo opcional para todos.
  // Las notas guardan una revisión. Una imagen sin carpeta va a adjuntos/; da igual dónde
  // quede porque se resuelve por nombre, como en Obsidian.
  app.post("/api/upload", upload.array("files"), wrap(async (req, res) => {
    const folder = String(req.body?.folder ?? "").trim();
    let paths = [];
    try {
      paths = JSON.parse(req.body?.paths ?? "[]");
    } catch {
      return res.status(400).json({ error: "paths inválido" });
    }
    if (!Array.isArray(paths)) return res.status(400).json({ error: "paths inválido" });
    const saved = [];
    for (const [i, f] of (req.files ?? []).entries()) {
      const base = Buffer.from(f.originalname, "latin1").toString("utf8"); // multer entrega latin1
      const rel = typeof paths[i] === "string" && paths[i].trim() ? paths[i] : base;
      const full = folder ? `${folder}/${rel}` : rel;
      if (isImageName(rel)) {
        const target = normalizeAttachmentPath(full.includes("/") ? full : `adjuntos/${full}`);
        saved.push({ kind: "attachment", ...(await vault.writeAttachment(target, f.buffer)) });
        continue;
      }
      if (f.size > MAX_NOTE_BYTES) return res.status(400).json({ error: `${base} supera los 2 MB` });
      const slug = normalizeSlug(full);
      const content = f.buffer.toString("utf8");
      const prev = await vault.readNote(slug);
      if (prev?.content === content) {
        saved.push({ kind: "note", slug, unchanged: true });
        continue;
      }
      await vault.writeNote(slug, content);
      await vault.saveRevision(slug, content, { author: "subida", message: prev ? "reemplazo por subida" : "subida inicial" });
      queueSummary(slug);
      saved.push({ kind: "note", slug, replaced: Boolean(prev) });
    }
    if (!saved.length) return res.status(400).json({ error: "no se recibió ningún archivo .md ni imagen" });
    res.status(201).json({ saved });
  }));

  // Imágenes del vault. sendFile con root impide salir del vault y rechaza archivos ocultos.
  app.get("/files/*rel", wrap(async (req, res) => {
    const rel = normalizeAttachmentPath(req.params.rel.join("/"));
    res.sendFile(rel, { root: vaultDir, dotfiles: "deny", headers: { "X-Content-Type-Options": "nosniff" } }, (err) => {
      if (err && !res.headersSent) res.status(err.status === 404 ? 404 : 500).json({ error: "archivo no encontrado" });
    });
  }));

  app.get("/api/proposals", wrap(async (req, res) => {
    const list = await proposals.list({ status: req.query.status || undefined, slug: req.query.slug || undefined });
    res.json(list.map(({ content, baseContent, ...p }) => p));
  }));

  app.post("/api/proposals", wrap(async (req, res) => {
    const { content, author, message, baseHash } = req.body ?? {};
    const slug = slugParam(req);
    const current = await vault.readNote(slug);
    if ((current?.hash ?? null) !== (baseHash ?? null))
      return res.status(409).json({ error: "el artículo cambió mientras editabas; recargá y volvé a aplicar tus cambios" });
    const p = await proposals.create({ slug, content, author, message });
    queueProposalReview(p);
    res.status(201).json(p);
  }));

  app.get("/api/proposals/:id", wrap(async (req, res) => {
    const p = await proposals.get(req.params.id);
    if (!p) return res.status(404).json({ error: "propuesta no encontrada" });
    const current = await vault.readNote(p.slug);
    res.json({
      ...p,
      diff: toDiff(p.baseContent, p.content),
      stale: p.status === "open" && (current?.hash ?? null) !== p.baseHash,
    });
  }));

  app.post("/api/proposals/:id/approve", wrap(async (req, res) => {
    const p = await proposals.approve(req.params.id, req.body ?? {});
    queueSummary(p.slug);
    res.json(p);
  }));

  app.post("/api/proposals/:id/reject", wrap(async (req, res) => {
    res.json(await proposals.reject(req.params.id, req.body ?? {}));
  }));

  app.get("/api/history", wrap(async (req, res) => {
    const revs = await vault.listRevisions(slugParam(req));
    res.json(revs.map(({ content, ...r }) => r));
  }));

  app.get("/api/history/revision", wrap(async (req, res) => {
    const slug = slugParam(req);
    const rev = await vault.readRevision(slug, String(req.query.id ?? ""));
    if (!rev) return res.status(404).json({ error: "revisión no encontrada" });
    const current = await vault.readNote(slug);
    res.json({ ...rev, diff: toDiff(rev.content, current?.content ?? "") });
  }));

  app.use("/vendor/marked", express.static(path.join(root, "node_modules/marked/lib")));
  app.use("/vendor/dompurify", express.static(path.join(root, "node_modules/dompurify/dist")));
  app.use("/vendor/katex", express.static(path.join(root, "node_modules/katex/dist")));
  app.use("/vendor/nunito", express.static(path.join(root, "node_modules/@fontsource-variable/nunito")));
  app.use(express.static(path.join(root, "public")));

  app.use((err, _req, res, _next) => {
    if (err instanceof ProposalError) return res.status(err.status).json({ error: err.message });
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (/inválido|fuera del vault/.test(err.message)) return res.status(400).json({ error: err.message });
    logger.error?.(err);
    res.status(500).json({ error: "error interno" });
  });

  app.locals.idle = () => Promise.all([...jobs]);
  return app;
}
