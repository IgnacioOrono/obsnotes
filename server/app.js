import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createVault, normalizeSlug, normalizeAttachmentPath,
  extractLinks, extractEmbeds, resolveLink, resolveAttachment,
} from "./vault.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

export function createApp({
  vaultDir = path.join(root, "vault"),
  logger = console,
} = {}) {
  const vault = createVault({ vaultDir });
  const app = express();
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const slugParam = (req) => normalizeSlug(String(req.query.slug ?? ""));

  app.get("/api/notes", wrap(async (_req, res) => res.json(await vault.listNotes())));

  app.get("/api/note", wrap(async (req, res) => {
    const slug = slugParam(req);
    const note = await vault.readNote(slug);
    if (!note) return res.status(404).json({ error: "nota no encontrada" });
    const slugs = await vault.listSlugs();
    const text = note.code ? "" : note.content; // el código no tiene enlaces ni imágenes
    const links = Object.fromEntries(extractLinks(text).map((l) => [l, resolveLink(l, slugs)]));
    const files = await vault.listAttachments();
    const embeds = Object.fromEntries(extractEmbeds(text).map((e) => [e, resolveAttachment(e, files)]));
    res.json({ ...note, links, embeds, backlinks: await vault.backlinks(slug) });
  }));

  app.get("/api/folders", wrap(async (_req, res) => res.json(await vault.folderInfo())));

  app.get("/api/search", wrap(async (req, res) => res.json(await vault.search(String(req.query.q ?? "")))));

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
    if (/inválido|fuera del vault/.test(err.message)) return res.status(400).json({ error: err.message });
    logger.error?.(err);
    res.status(500).json({ error: "error interno" });
  });

  return app;
}
