// Almacenamiento en archivos: notas (.md), adjuntos e historial de revisiones.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export const hashContent = (content) =>
  crypto.createHash("sha256").update(content ?? "").digest("hex").slice(0, 16);

// Parte texto del usuario en segmentos de ruta seguros. Rechaza "..", archivos ocultos y caracteres raros.
function safeParts(input) {
  if (typeof input !== "string") throw new Error("slug inválido");
  const parts = input
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim().replace(/[<>:"|?*\x00-\x1f]/g, ""))
    .filter(Boolean);
  if (!parts.length || parts.some((p) => p === "." || p === ".." || p.startsWith(".")))
    throw new Error("slug inválido");
  return parts;
}

// "Carpeta/Mi Nota.md" -> "Carpeta/Mi Nota".
export function normalizeSlug(input) {
  if (typeof input !== "string") throw new Error("slug inválido");
  return safeParts(input.replace(/\.md$/i, "")).join("/");
}

// Imágenes que se pueden subir y mostrar. SVG queda afuera: puede llevar scripts.
export const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
export const isImageName = (name) => IMAGE_RE.test(name);

// "adjuntos/Pasted image 1.png" -> ruta relativa segura dentro del vault (con extensión).
export function normalizeAttachmentPath(input) {
  const rel = safeParts(input).join("/");
  if (!isImageName(rel)) throw new Error("tipo de adjunto inválido");
  return rel;
}

// [[Destino]], [[Destino#sección]], [[Destino|alias]] y sus incrustaciones ![[...]].
const WIKILINK_RE = /(!?)\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]+)?\]\]/g;

// Destinos que son notas (enlaces y notas incrustadas). Las imágenes van por extractEmbeds.
export function extractLinks(content) {
  return [...content.matchAll(WIKILINK_RE)].map((m) => m[2].trim()).filter((t) => !isImageName(t));
}

export function extractEmbeds(content) {
  return [...content.matchAll(WIKILINK_RE)].filter((m) => m[1] && isImageName(m[2].trim())).map((m) => m[2].trim());
}

const baseName = (p) => p.split("/").pop().toLowerCase();

// Resolución estilo Obsidian: ruta exacta, o por nombre de archivo (sin distinguir mayúsculas).
export function resolveLink(target, slugs) {
  const t = target.replace(/\.md$/i, "").toLowerCase();
  return slugs.find((s) => s.toLowerCase() === t) ?? slugs.find((s) => baseName(s) === baseName(t)) ?? null;
}

// Igual que resolveLink pero para adjuntos, que conservan la extensión. Obsidian los encuentra
// por nombre esté donde esté la carpeta, así que da igual en qué carpeta se subieron.
export function resolveAttachment(target, paths) {
  const t = target.toLowerCase();
  return paths.find((p) => p.toLowerCase() === t) ?? paths.find((p) => baseName(p) === baseName(t)) ?? null;
}

export function titleOf(slug, content) {
  const h1 = content.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].trim() : slug.split("/").pop();
}

export function createVault({ vaultDir, dataDir }) {
  const historyDir = path.join(dataDir, "history");

  const inside = (base, rel) => {
    const full = path.resolve(base, rel);
    if (!full.startsWith(path.resolve(base) + path.sep)) throw new Error("ruta fuera del vault");
    return full;
  };
  const notePath = (slug) => inside(vaultDir, normalizeSlug(slug) + ".md");

  async function walk(dir, prefix = "", keep = (name) => name.toLowerCase().endsWith(".md")) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    const out = [];
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel, keep)));
      else if (keep(e.name)) out.push(keep === isImageName ? rel : rel.replace(/\.md$/i, ""));
    }
    return out;
  }

  async function readNote(slug) {
    try {
      const content = await fs.readFile(notePath(slug), "utf8");
      const s = normalizeSlug(slug);
      return { slug: s, content, hash: hashContent(content), title: titleOf(s, content) };
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  async function writeNote(slug, content) {
    const p = notePath(slug);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content, "utf8");
    return readNote(slug);
  }

  const listAttachments = () => walk(vaultDir, "", isImageName);

  async function writeAttachment(rel, buffer) {
    const p = inside(vaultDir, normalizeAttachmentPath(rel));
    const prev = await fs.readFile(p).catch(() => null);
    if (prev?.equals(buffer)) return { path: normalizeAttachmentPath(rel), unchanged: true };
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, buffer);
    return { path: normalizeAttachmentPath(rel), replaced: Boolean(prev) };
  }

  async function listNotes() {
    const slugs = (await walk(vaultDir)).sort((a, b) => a.localeCompare(b));
    return Promise.all(slugs.map(async (slug) => {
      const n = await readNote(slug);
      return { slug, title: n.title };
    }));
  }

  async function backlinks(slug) {
    const target = normalizeSlug(slug);
    const slugs = await walk(vaultDir);
    const out = [];
    for (const s of slugs) {
      if (s === target) continue;
      const n = await readNote(s);
      if (extractLinks(n.content).some((l) => resolveLink(l, slugs) === target))
        out.push({ slug: s, title: n.title });
    }
    return out;
  }

  // Grafo de notas para el "cerebro": un nodo por nota y una arista por cada par de notas
  // enlazadas con [[...]] (sin dirección ni repetidos). Los enlaces rotos no aparecen.
  async function graph() {
    const slugs = (await walk(vaultDir)).sort((a, b) => a.localeCompare(b));
    const nodes = [];
    const links = [];
    const seen = new Set();
    for (const s of slugs) {
      const n = await readNote(s);
      nodes.push({ slug: s, title: n.title });
      for (const l of extractLinks(n.content)) {
        const t = resolveLink(l, slugs);
        if (!t || t === s) continue;
        const key = s < t ? `${s}\n${t}` : `${t}\n${s}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ source: s, target: t });
      }
    }
    return { nodes, links };
  }

  async function search(q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    const out = [];
    for (const s of await walk(vaultDir)) {
      const n = await readNote(s);
      const i = n.content.toLowerCase().indexOf(needle);
      if (i >= 0 || s.toLowerCase().includes(needle)) {
        const start = Math.max(0, i - 40);
        out.push({
          slug: s,
          title: n.title,
          snippet: i >= 0 ? n.content.slice(start, i + needle.length + 60).replace(/\s+/g, " ") : "",
        });
      }
    }
    return out;
  }

  // Historial: data/history/<slug>/<timestamp>.json  { id, content, hash, author, message, savedAt }
  const revDir = (slug) => inside(historyDir, normalizeSlug(slug));

  async function saveRevision(slug, content, { author = "desconocido", message = "" } = {}) {
    const dir = revDir(slug);
    await fs.mkdir(dir, { recursive: true });
    const id = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const rev = { id, content, hash: hashContent(content), author, message, savedAt: new Date().toISOString() };
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(rev, null, 2));
    return rev;
  }

  async function listRevisions(slug) {
    let files;
    try {
      files = await fs.readdir(revDir(slug));
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    const revs = await Promise.all(
      files.filter((f) => f.endsWith(".json")).map(async (f) =>
        JSON.parse(await fs.readFile(path.join(revDir(slug), f), "utf8")))
    );
    return revs.sort((a, b) => b.id.localeCompare(a.id));
  }

  async function readRevision(slug, id) {
    if (!/^[\w-]+$/.test(id)) throw new Error("id inválido");
    try {
      return JSON.parse(await fs.readFile(path.join(revDir(slug), `${id}.json`), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  return {
    readNote, writeNote, listNotes, listSlugs: () => walk(vaultDir), backlinks, graph, search,
    listAttachments, writeAttachment,
    saveRevision, listRevisions, readRevision,
  };
}
