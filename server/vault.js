// Almacenamiento en archivos: notas (.md) y adjuntos (imágenes) del vault.
import fs from "node:fs/promises";
import path from "node:path";
import { searchNotes } from "./search.js";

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

// Archivos de código que se muestran como notas: el slug conserva la extensión
// ("Clases/4_12.py") y el contenido se ve tal cual, como un bloque de código. Nunca se ejecutan.
// .pl es Prolog (no Perl) y .wlk/.wtest/.wpgm son los archivos de Wollok: código, tests y programas.
const CODE_LANGS = { py: "python", hs: "haskell", pl: "prolog", wlk: "wollok", wtest: "wollok", wpgm: "wollok", txt: "text" };
const CODE_RE = new RegExp(`\\.(${Object.keys(CODE_LANGS).join("|")})$`, "i");
export const codeLanguage = (name) => CODE_LANGS[name.match(CODE_RE)?.[1].toLowerCase()] ?? null;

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

// Conexiones de cada nota: cuántas notas distintas están unidas a ella por un [[enlace]] en
// cualquier dirección (la enlaza o la enlazan), sin contarse a sí misma ni enlaces rotos.
// Es lo mismo que las uniones del Brain, pero sobre todo el vault.
export function countConnections(notes, index = linkIndex(notes)) {
  const neighbors = new Map(notes.map((n) => [n.slug, new Set()]));
  for (const [from, targets] of index) {
    for (const t of targets) {
      neighbors.get(from).add(t);
      neighbors.get(t).add(from);
    }
  }
  return new Map([...neighbors].map(([s, set]) => [s, set.size]));
}

// slug -> notas a las que enlaza (ya resueltas, sin enlaces rotos ni a sí misma). Resolver cada
// enlace es lo caro, así que se hace una sola vez y lo usan las conexiones y los backlinks.
export function linkIndex(notes) {
  const slugs = notes.map((n) => n.slug);
  return new Map(notes.map((n) => [
    n.slug,
    new Set(linksOf(n).map((l) => resolveLink(l, slugs)).filter((t) => t && t !== n.slug)),
  ]));
}

// Lo que devuelve GET /api/note (y el build estático): la nota con sus enlaces e imágenes
// resueltos y las notas que la enlazan. notes son todas las notas leídas, attachments las rutas
// de las imágenes. El código no tiene enlaces ni imágenes.
export function noteDetails(note, notes, attachments, index = linkIndex(notes)) {
  const slugs = notes.map((n) => n.slug);
  const text = note.code ? "" : note.content;
  const links = Object.fromEntries(extractLinks(text).map((l) => [l, resolveLink(l, slugs)]));
  const embeds = Object.fromEntries(extractEmbeds(text).map((e) => [e, resolveAttachment(e, attachments)]));
  const backlinks = notes
    .filter((n) => index.get(n.slug)?.has(note.slug))
    .map(({ slug, title }) => ({ slug, title }));
  return { ...note, links, embeds, backlinks };
}

// Enlaces de una nota leída: el código no tiene, aunque algo como [[1, 2]] lo parezca.
const linksOf = (note) => (note.code ? [] : extractLinks(note.content));

// Orden natural ("4_12" antes que "10_01") y en español.
export const naturalCompare = (a, b) => a.localeCompare(b, "es", { numeric: true });

export function titleOf(slug, content) {
  const h1 = content.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].trim() : slug.split("/").pop();
}

export function createVault({ vaultDir }) {

  const inside = (base, rel) => {
    const full = path.resolve(base, rel);
    if (!full.startsWith(path.resolve(base) + path.sep)) throw new Error("ruta fuera del vault");
    return full;
  };
  const notePath = (slug) => {
    const s = normalizeSlug(slug);
    return inside(vaultDir, codeLanguage(s) ? s : s + ".md");
  };
  const isNoteName = (name) => name.toLowerCase().endsWith(".md") || codeLanguage(name) !== null;

  async function walk(dir, prefix = "", keep = isNoteName) {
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
      const code = codeLanguage(s);
      if (code) return { slug: s, content, title: s.split("/").pop(), code };
      return { slug: s, content, title: titleOf(s, content) };
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  const listAttachments = () => walk(vaultDir, "", isImageName);

  // Todas las notas leídas, en orden natural.
  const readAll = async () => Promise.all((await walk(vaultDir)).sort(naturalCompare).map(readNote));

  async function listNotes() {
    const notes = await readAll();
    const connections = countConnections(notes);
    return notes.map(({ slug, title }) => ({ slug, title, connections: connections.get(slug) }));
  }

  // La nota con enlaces, imágenes y backlinks (noteDetails), o null si no existe.
  async function noteWithDetails(slug) {
    const note = await readNote(slug);
    if (!note) return null;
    return noteDetails(note, await readAll(), await listAttachments());
  }

  const search = async (q) => searchNotes(await readAll(), q);

  // Datos de las carpetas que el dueño escribe a mano en vault/materias.json, como el año en que
  // cursó cada materia: { "Sistemas Operativos": { "año": 2026 } }. Se lee en cada pedido, así
  // un cambio se ve al recargar. Si falta o está mal escrito, no hay datos: nunca rompe la app.
  async function folderInfo() {
    let raw;
    try {
      raw = JSON.parse(await fs.readFile(path.join(vaultDir, "materias.json"), "utf8"));
    } catch {
      return {};
    }
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [folder, info] of Object.entries(raw)) {
      const año = info?.año;
      if (Number.isInteger(año) && año >= 1900 && año <= 2200) out[folder] = { año };
    }
    return out;
  }

  return {
    readNote, readAll, listNotes, noteWithDetails, folderInfo, search, listAttachments,
  };
}
