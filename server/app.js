import express from "express";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createVault, normalizeSlug, normalizeAttachmentPath, isImageName,
  extractLinks, extractEmbeds, resolveLink, resolveAttachment,
} from "./vault.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const MAX_NOTE_BYTES = 2 * 1024 * 1024;

export function createApp({
  vaultDir = path.join(root, "vault"),
  logger = console,
} = {}) {
  const vault = createVault({ vaultDir });
  const app = express();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 100 }, // el frontend sube carpetas en tandas
    fileFilter: (_req, file, cb) => cb(null, /\.(md|markdown)$/i.test(file.originalname) || isImageName(file.originalname)),
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const slugParam = (req) => normalizeSlug(String(req.query.slug ?? ""));

  app.get("/api/notes", wrap(async (_req, res) => res.json(await vault.listNotes())));

  app.get("/api/note", wrap(async (req, res) => {
    const slug = slugParam(req);
    const note = await vault.readNote(slug);
    if (!note) return res.status(404).json({ error: "nota no encontrada" });
    const slugs = await vault.listSlugs();
    const links = Object.fromEntries(extractLinks(note.content).map((l) => [l, resolveLink(l, slugs)]));
    const files = await vault.listAttachments();
    const embeds = Object.fromEntries(extractEmbeds(note.content).map((e) => [e, resolveAttachment(e, files)]));
    res.json({ ...note, links, embeds, backlinks: await vault.backlinks(slug) });
  }));

  app.get("/api/search", wrap(async (req, res) => res.json(await vault.search(String(req.query.q ?? "")))));

  // Subida del dueño del vault: notas .md e imágenes, sueltas o carpetas enteras.
  // `paths` (JSON, en el mismo orden que los archivos) trae la ruta relativa de cada uno
  // cuando se sube una carpeta; `folder` es un prefijo opcional para todos.
  // Una imagen sin carpeta va a adjuntos/; da igual dónde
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

  app.use("/vendor/marked", express.static(path.join(root, "node_modules/marked/lib")));
  app.use("/vendor/dompurify", express.static(path.join(root, "node_modules/dompurify/dist")));
  app.use("/vendor/katex", express.static(path.join(root, "node_modules/katex/dist")));
  for (const font of ["stix-two-text", "ibm-plex-sans", "jetbrains-mono"])
    app.use(`/vendor/fonts/${font}`, express.static(path.join(root, "node_modules/@fontsource-variable", font)));
  app.use(express.static(path.join(root, "public")));

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (/inválido|fuera del vault/.test(err.message)) return res.status(400).json({ error: err.message });
    logger.error?.(err);
    res.status(500).json({ error: "error interno" });
  });

  return app;
}
