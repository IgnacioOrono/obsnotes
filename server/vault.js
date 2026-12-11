// Almacenamiento en archivos: notas (.md), metadatos de IA e historial de revisiones.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export const hashContent = (content) =>
  crypto.createHash("sha256").update(content ?? "").digest("hex").slice(0, 16);

// "Carpeta/Mi Nota.md" -> "Carpeta/Mi Nota". Rechaza "..", rutas absolutas y caracteres raros.
export function normalizeSlug(input) {
  if (typeof input !== "string") throw new Error("slug inválido");
  const parts = input
    .replace(/\\/g, "/")
    .replace(/\.md$/i, "")
    .split("/")
    .map((p) => p.trim().replace(/[<>:"|?*\x00-\x1f]/g, ""))
    .filter(Boolean);
  if (!parts.length || parts.some((p) => p === "." || p === ".." || p.startsWith(".")))
    throw new Error("slug inválido");
  return parts.join("/");
}

const WIKILINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]+)?\]\]/g;

export function extractLinks(content) {
  return [...content.matchAll(WIKILINK_RE)].map((m) => m[1].trim());
}

// Resolución estilo Obsidian: ruta exacta, o por nombre de archivo (sin distinguir mayúsculas).
export function resolveLink(target, slugs) {
  const t = target.replace(/\.md$/i, "").toLowerCase();
  return (
    slugs.find((s) => s.toLowerCase() === t) ??
    slugs.find((s) => s.split("/").pop().toLowerCase() === t.split("/").pop()) ??
    null
  );
}

export function titleOf(slug, content) {
  const h1 = content.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].trim() : slug.split("/").pop();
}

export function createVault({ vaultDir, dataDir }) {
  const metaDir = path.join(dataDir, "meta");
  const historyDir = path.join(dataDir, "history");

  const inside = (base, rel) => {
    const full = path.resolve(base, rel);
    if (!full.startsWith(path.resolve(base) + path.sep)) throw new Error("ruta fuera del vault");
    return full;
  };
  const notePath = (slug) => inside(vaultDir, normalizeSlug(slug) + ".md");
  const metaPath = (slug) => inside(metaDir, normalizeSlug(slug) + ".json");

  async function walk(dir, prefix = "") {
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
      if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel)));
      else if (e.name.toLowerCase().endsWith(".md")) out.push(rel.replace(/\.md$/i, ""));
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

  async function getMeta(slug) {
    try {
      return JSON.parse(await fs.readFile(metaPath(slug), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  async function setMeta(slug, meta) {
    const p = metaPath(slug);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(meta, null, 2));
    return meta;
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
    readNote, writeNote, listNotes, listSlugs: () => walk(vaultDir), backlinks, search,
    getMeta, setMeta, saveRevision, listRevisions, readRevision,
  };
}
