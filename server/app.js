import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVault, normalizeSlug, normalizeAttachmentPath } from "./vault.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

// Dependencias del navegador: /vendor/<nombre> sirve esta carpeta de node_modules. El build
// estático copia las mismas.
export const VENDOR = {
  marked: "node_modules/marked/lib",
  dompurify: "node_modules/dompurify/dist",
  katex: "node_modules/katex/dist",
  "fonts/stix-two-text": "node_modules/@fontsource-variable/stix-two-text",
  "fonts/ibm-plex-sans": "node_modules/@fontsource-variable/ibm-plex-sans",
  "fonts/jetbrains-mono": "node_modules/@fontsource-variable/jetbrains-mono",
};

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
    const note = await vault.noteWithDetails(slugParam(req));
    if (!note) return res.status(404).json({ error: "nota no encontrada" });
    res.json(note);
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

  for (const [name, dir] of Object.entries(VENDOR))
    app.use(`/vendor/${name}`, express.static(path.join(root, dir)));
  app.use(express.static(path.join(root, "public")));

  app.use((err, _req, res, _next) => {
    if (/inválido|fuera del vault/.test(err.message)) return res.status(400).json({ error: err.message });
    logger.error?.(err);
    res.status(500).json({ error: "error interno" });
  });

  return app;
}
