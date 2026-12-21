import { marked } from "/vendor/marked/marked.esm.js";
import DOMPurify from "/vendor/dompurify/purify.es.mjs";
import katex from "/vendor/katex/katex.mjs";
import { mathExtensions } from "/math.js";
import { mountGraph, rememberNote, brainGraph } from "/graph.js";

const $ = (sel) => document.querySelector(sel);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const enc = encodeURIComponent;
const noteHref = (slug) => `#/note/${enc(slug)}`;
const folderHref = (path) => `#/folder/${enc(path)}`;
// Cantidad de notas unidas a esta por [[enlaces]], en cualquier dirección (sale de /api/notes).
const connBadge = (count = 0) =>
  `<span class="conn${count ? "" : " none"}" title="${count ? `Conectada con ${count} nota${count === 1 ? "" : "s"}` : "Sin conexiones con otras notas"}">${count}</span>`;

let notes = [];
let currentLinks = {}; // destino de [[enlace]] -> slug resuelto (o null)
let currentEmbeds = {}; // destino de ![[imagen.png]] -> ruta del adjunto en el vault (o null)
const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const fileHref = (rel) => `/files/${rel.split("/").map(enc).join("/")}`;

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 3500);
}

const wikilinkHtml = (target, alias) => {
  const slug = currentLinks[target];
  const label = esc(alias || target);
  return slug
    ? `<a class="wikilink" href="${noteHref(slug)}">${label}</a>`
    : `<span class="wikilink missing" title="Esta nota no existe">${label}</span>`;
};

// Fórmulas: KaTeX genera MathML con <semantics>/<annotation>, que DOMPurify elimina. Por eso la
// extensión deja un marcador y la fórmula se inserta después de sanitizar. Es seguro porque
// KaTeX, sin la opción trust, no genera enlaces ni HTML arbitrario (\href, \htmlClass…).
let mathOut = [];
const renderMath = (tex, displayMode) => {
  mathOut.push(katex.renderToString(tex, { displayMode, throwOnError: false, output: "htmlAndMathml" }));
  return `<span data-math="${mathOut.length - 1}"></span>`;
};

// Sintaxis de Obsidian como extensiones de marked, así no se procesa dentro del código.
marked.use({
  extensions: [...mathExtensions(renderMath), {
    // ![[imagen.png]], ![[imagen.png|300]] (ancho) o ![[imagen.png|texto alternativo]]; ![[Nota]] queda como enlace.
    name: "embed",
    level: "inline",
    start: (src) => src.indexOf("![["),
    tokenizer(src) {
      const m = /^!\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/.exec(src);
      if (m) return { type: "embed", raw: m[0], target: m[1].trim(), alias: m[2]?.trim() };
    },
    renderer({ target, alias }) {
      if (!IMAGE_RE.test(target)) return wikilinkHtml(target, alias);
      const rel = currentEmbeds[target];
      if (!rel) return `<span class="embed-missing" title="Subila con el botón «Subir»">Falta la imagen «${esc(target)}»</span>`;
      const size = /^(\d+)(?:x(\d+))?$/.exec(alias ?? "");
      const dims = size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ""}` : "";
      return `<img src="${fileHref(rel)}" alt="${esc(size ? target : alias || target)}" loading="lazy"${dims}>`;
    },
  }, {
    // [[Destino]], [[Destino|alias]], [[Destino#sección]]
    name: "wikilink",
    level: "inline",
    start: (src) => src.indexOf("[["),
    tokenizer(src) {
      const m = /^\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/.exec(src);
      if (m) return { type: "wikilink", raw: m[0], target: m[1].trim(), alias: m[2]?.trim() };
    },
    renderer: ({ target, alias }) => wikilinkHtml(target, alias),
  }, {
    // ==resaltado==
    name: "highlight",
    level: "inline",
    start: (src) => src.indexOf("=="),
    tokenizer(src) {
      const m = /^==(?=\S)([^\n]*?\S)==/.exec(src);
      if (m) return { type: "highlight", raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(token) { return `<mark>${this.parser.parseInline(token.tokens)}</mark>`; },
  }, {
    // Callouts: > [!NOTE] Título opcional; con - o + después del tipo se pueden plegar.
    name: "callout",
    level: "block",
    start: (src) => src.match(/^ {0,3}> ?\[!/m)?.index,
    tokenizer(src) {
      const m = /^ {0,3}> ?\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)\n?((?: {0,3}>[^\n]*(?:\n|$))*)/.exec(src);
      if (!m) return;
      const body = m[4].replace(/^ {0,3}> ?/gm, "");
      return {
        type: "callout", raw: m[0], kind: m[1].toLowerCase(), fold: m[2],
        title: this.lexer.inlineTokens(m[3].trim() || m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()),
        tokens: this.lexer.blockTokens(body),
      };
    },
    renderer(token) {
      const title = this.parser.parseInline(token.title);
      const body = this.parser.parse(token.tokens);
      return token.fold
        ? `<details class="callout" data-callout="${esc(token.kind)}"${token.fold === "+" ? " open" : ""}><summary class="callout-title">${title}</summary><div class="callout-body">${body}</div></details>`
        : `<div class="callout" data-callout="${esc(token.kind)}"><div class="callout-title">${title}</div><div class="callout-body">${body}</div></div>`;
    },
  }],
});

function renderMarkdown(md, { inline = false } = {}) {
  mathOut = [];
  const html = DOMPurify.sanitize(inline ? marked.parseInline(md) : marked.parse(md));
  return html.replace(/<span data-math="(\d+)"><\/span>/g, (_, i) => mathOut[i] ?? "");
}

// ---------- Barra lateral ----------
function buildTree(list) {
  const root = { dirs: {}, files: [] };
  for (const n of list) {
    const parts = n.slug.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) node = node.dirs[dir] ??= { dirs: {}, files: [] };
    node.files.push(n);
  }
  const render = (node) =>
    `<ul>${Object.entries(node.dirs).map(([name, d]) =>
      `<li><details open><summary>${esc(name)}</summary>${render(d)}</details></li>`).join("")}` +
    node.files.map((n) => `<li><a href="${noteHref(n.slug)}" data-slug="${esc(n.slug)}"><span class="name">${esc(n.slug.split("/").pop())}</span>${connBadge(n.connections)}</a></li>`).join("") +
    `</ul>`;
  return render(root);
}

async function refreshSidebar() {
  notes = await api("/api/notes");
  brain.setData(brainData(), null, { animate: false }); // quita notas borradas
  $("#tree").innerHTML = notes.length ? buildTree(notes) : `<p class="empty">Todavía no hay notas.</p>`;
  markCurrent();
}

function markCurrent() {
  const [, kind, slug] = location.hash.split("/");
  document.querySelectorAll("#tree a").forEach((a) => {
    if (kind === "note" && a.dataset.slug === decodeURIComponent(slug ?? "")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

// ---------- Brain ----------
// Cada nota que se abre se marca como un nodo y se recuerdan sus enlaces; cuando dos notas
// abiertas se referencian, aparece la unión. Vive en este navegador (localStorage): es de
// cada lector, no del servidor.
// Las claves de localStorage conservan el nombre viejo ("cerebro") para no perder lo ya marcado.
const MEMORY_KEY = "cerebro-notas";
let memory = {};
try {
  const saved = JSON.parse(localStorage.getItem(MEMORY_KEY) || "{}");
  for (const [slug, v] of Object.entries(saved))
    if (typeof v?.title === "string" && Array.isArray(v.links)) memory[slug] = { title: v.title, links: v.links.filter((l) => typeof l === "string") };
} catch { /* memoria corrupta: se empieza de cero */ }
let focusSlug = null;

const brain = mountGraph($("#brain-canvas"), { onOpen: (slug) => { location.hash = noteHref(slug); } });
// Solo notas que siguen existiendo (antes de cargar la lista, todas).
const brainData = () => {
  const known = new Set(notes.map((n) => n.slug));
  return brainGraph(memory, (s) => !notes.length || known.has(s));
};

// slug: la nota abierta (con su título y los slugs a los que enlaza), o null si la vista no es una nota.
function setFocus(note) {
  const prev = focusSlug;
  focusSlug = note?.slug ?? null;
  if (note) {
    memory = rememberNote(memory, note);
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
    brain.setData(brainData(), prev);
  }
  brain.setFocus(focusSlug);
  $("#brain-reset").hidden = !Object.keys(memory).length;
}

function setBrainOpen(open) {
  localStorage.setItem("cerebro", open ? "1" : "0");
  $("#brain").hidden = !open;
  document.body.classList.toggle("brain-open", open);
  $("#brain-toggle").hidden = open;
  $("#brain-toggle").setAttribute("aria-pressed", String(open));
  brain.setVisible(open);
}

$("#brain-toggle").addEventListener("click", () => setBrainOpen(true));
$("#brain-close").addEventListener("click", () => setBrainOpen(false));
$("#brain-fit").addEventListener("click", () => brain.fit());
$("#brain-reset").addEventListener("click", () => {
  if (!confirm("¿Borrar el Brain y empezar de nuevo?")) return;
  memory = {};
  localStorage.removeItem(MEMORY_KEY);
  brain.setData(brainData());
  route(); // si hay una nota abierta, vuelve a marcarse como primer nodo
});
// G muestra u oculta el Brain, salvo mientras se escribe.
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "g" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  setBrainOpen($("#brain").hidden);
});

// ---------- Subida ----------
const UPLOADABLE_RE = /\.(md|markdown|png|jpe?g|gif|webp|avif|bmp)$/i;
const BATCH = 40; // archivos por petición: una carpeta grande se sube en tandas

// items: [{ file, path? }]. path es la ruta relativa dentro del vault (solo al subir carpetas).
async function sendFiles(items) {
  const saved = [];
  for (let i = 0; i < items.length; i += BATCH) {
    const chunk = items.slice(i, i + BATCH);
    const form = new FormData();
    chunk.forEach(({ file }) => form.append("files", file, file.name));
    form.append("paths", JSON.stringify(chunk.map(({ path }) => path ?? "")));
    if (items.length > BATCH) toast(`Subiendo… ${Math.min(i + BATCH, items.length)} de ${items.length}`);
    saved.push(...(await api("/api/upload", { method: "POST", body: form })).saved);
  }
  return saved;
}

function reportUpload(saved) {
  const notesSaved = saved.filter((s) => s.kind === "note");
  const images = saved.length - notesSaved.length;
  toast([
    notesSaved.length && `${notesSaved.length} nota(s)`,
    images && `${images} imagen(es)`,
  ].filter(Boolean).join(" y ") + " subida(s).");
  return notesSaved;
}

async function uploadFiles(fileList) {
  const files = [...fileList].filter((f) => UPLOADABLE_RE.test(f.name));
  if (!files.length) return toast("Solo se aceptan notas .md e imágenes (png, jpg, gif, webp)");
  try {
    const saved = await sendFiles(files.map((file) => ({ file })));
    await refreshSidebar();
    const notesSaved = reportUpload(saved);
    if (notesSaved.length === 1 && saved.length === 1) location.hash = noteHref(notesSaved[0].slug);
    else route(); // la nota abierta puede tener imágenes nuevas
  } catch (e) {
    toast(`Error al subir: ${e.message}`);
  }
}

// Ruta relativa de Obsidian -> ruta dentro de la carpeta subida, o null si se descarta.
// .obsidian (configuración) se ignora. De otras carpetas ocultas como .trash solo se rescatan
// las imágenes, a <carpeta>/adjuntos/: las notas de .trash están borradas.
function folderPath(rest) {
  const parts = rest.split("/");
  const name = parts.at(-1);
  if (!UPLOADABLE_RE.test(name) || parts.includes(".obsidian")) return null;
  if (!parts.some((p) => p.startsWith("."))) return rest;
  return IMAGE_RE.test(name) && !name.startsWith(".") ? `adjuntos/${name}` : null;
}

// entries: [{ file, path: "Carpeta/sub/nota.md" }], una o varias carpetas raíz.
async function uploadFolders(entries) {
  const roots = new Map();
  for (const { file, path } of entries) {
    const [root, ...rest] = path.split("/");
    const rel = rest.length ? folderPath(rest.join("/")) : null;
    if (!rel) continue;
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push({ file, rel });
  }
  if (!roots.size) return toast("La carpeta no tiene notas .md ni imágenes");
  let last;
  for (const [root, items] of roots) {
    const name = await askFolderName(root, items);
    if (!name) continue;
    try {
      reportUpload(await sendFiles(items.map(({ file, rel }) => ({ file, path: `${name}/${rel}` }))));
      last = name;
    } catch (e) {
      toast(`Error al subir «${name}»: ${e.message}`);
    }
  }
  await refreshSidebar();
  if (last) location.hash = folderHref(last);
}

// Pide el nombre con el que se guarda la carpeta (por defecto, el suyo).
function askFolderName(root, items) {
  const dialog = $("#folder-dialog");
  const input = dialog.querySelector("input");
  const notesCount = items.filter((i) => !IMAGE_RE.test(i.rel)).length;
  dialog.querySelector(".count").textContent =
    `${notesCount} nota(s) y ${items.length - notesCount} imagen(es) de «${root}».`;
  input.value = root;
  dialog.returnValue = "";
  dialog.showModal();
  input.select();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      const name = input.value.trim().replace(/[\\/]+/g, " ").trim();
      resolve(dialog.returnValue === "ok" && name ? name : null);
    }, { once: true });
  });
}

// Recorre las carpetas soltadas con la API de entradas del navegador.
async function readDropped(items) {
  const out = [];
  const readAll = (reader) => new Promise((resolve, reject) => {
    const acc = [];
    const next = () => reader.readEntries((batch) => (batch.length ? (acc.push(...batch), next()) : resolve(acc)), reject);
    next();
  });
  async function walk(entry, prefix) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile) out.push({ file: await new Promise((res, rej) => entry.file(res, rej)), path });
    else if (entry.isDirectory && entry.name !== ".obsidian")
      for (const child of await readAll(entry.createReader())) await walk(child, path);
  }
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  const loose = [];
  for (const e of entries) {
    if (e.isDirectory) await walk(e, "");
    else loose.push(await new Promise((res, rej) => e.file(res, rej)));
  }
  return { folders: out, loose };
}

$("#upload-btn").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", (e) => {
  uploadFiles(e.target.files);
  e.target.value = "";
});
$("#folder-btn").addEventListener("click", () => $("#folder-input").click());
$("#folder-input").addEventListener("change", (e) => {
  uploadFolders([...e.target.files].map((file) => ({ file, path: file.webkitRelativePath })));
  e.target.value = "";
});
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; $("#drop-overlay").hidden = false; } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop-overlay").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("#drop-overlay").hidden = true;
  const { folders, loose } = await readDropped(e.dataTransfer.items);
  if (loose.length) await uploadFiles(loose);
  if (folders.length) await uploadFolders(folders);
});

// Busca mientras se escribe (con una pausa breve), con Enter al instante y Escape limpia.
// Solo la primera búsqueda deja una entrada en el historial (así "atrás" vuelve a la nota);
// las letras siguientes la reemplazan.
let searchTimer;
const runSearch = () => {
  clearTimeout(searchTimer);
  const q = $("#search").value.trim();
  const target = q ? `#/search?q=${enc(q)}` : "#/";
  if (location.hash === target) return;
  if (location.hash.startsWith("#/search")) location.replace(target);
  else location.hash = target;
};
$("#search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 200);
});
$("#search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") runSearch();
  if (e.key === "Escape") {
    e.target.value = "";
    runSearch();
  }
});

// ---------- Vistas ----------
const views = {
  async home() {
    const { folders, files } = folderContents("");
    main.innerHTML = `<div class="page">
      <h1>ObsNotes</h1>
      ${folders.length ? `<div class="folders">${folders.map(folderCard).join("")}</div>` : ""}
      ${files.length ? `<h2>${folders.length ? "Notas sueltas" : "Notas"}</h2>${noteList(files)}` : ""}
      ${notes.length ? "" : `<p class="empty">Todavía no hay notas.</p>`}
      <p class="hint">Subí una carpeta (por ejemplo, la de una materia) con <strong>Subir carpeta</strong> o arrastrándola a la ventana:
      vas a poder elegir con qué nombre se guarda. También podés subir notas <code>.md</code> e imágenes sueltas.</p>
    </div>`;
  },

  async folder([path]) {
    const { folders, files } = folderContents(path);
    if (!folders.length && !files.length) {
      main.innerHTML = `<div class="page"><h1>${esc(path)}</h1><p class="empty">Esta carpeta está vacía o no existe.</p></div>`;
      return;
    }
    main.innerHTML = `<div class="page">
      ${breadcrumbs(path.split("/").slice(0, -1))}
      <h1>${esc(path.split("/").pop())}</h1>
      ${folders.length ? `<div class="folders">${folders.map(folderCard).join("")}</div>` : ""}
      ${files.length ? noteList(files) : ""}
    </div>`;
  },

  async search(_, params) {
    const q = params.get("q") || "";
    if ($("#search").value.trim() !== q) $("#search").value = q; // al entrar por un enlace o volver atrás
    const results = await api(`/api/search?q=${enc(q)}`);
    const connections = new Map(notes.map((n) => [n.slug, n.connections]));
    if ((new URLSearchParams(location.hash.split("?")[1]).get("q") || "") !== q) return; // llegó otra búsqueda
    main.innerHTML = `<div class="page"><h1>Búsqueda</h1>
      <p class="sub">${results.length ? `${results.length} nota${results.length === 1 ? "" : "s"} con` : "Ninguna nota tiene"} “${esc(q)}”</p>
      ${results.length ? `<ul class="results">${results.map((r) => `<li>
        <a href="${noteHref(r.slug)}">${esc(r.title)}</a>${connBadge(connections.get(r.slug))}
        <span class="where">${esc(r.slug.split("/").slice(0, -1).join(" / ") || "ObsNotes")}</span>
        ${r.snippet ? `<p>${highlight(r.snippet, r.highlights)}</p>` : ""}</li>`).join("")}</ul>` : ""}</div>`;
  },

  async note([slug]) {
    let note;
    try {
      note = await api(`/api/note?slug=${enc(slug)}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      main.innerHTML = `<div class="page"><h1>${esc(slug)}</h1><p class="empty">Esta nota no existe.</p></div>`;
      setFocus(null);
      return;
    }
    currentLinks = note.links;
    currentEmbeds = note.embeds ?? {};
    setFocus({ slug: note.slug, title: note.title, links: Object.values(note.links) });

    main.innerHTML = `<article class="page">
      ${breadcrumbs(note.slug.split("/").slice(0, -1))}
      <div class="prose">${renderMarkdown(note.content)}</div>
      ${note.backlinks.length ? `<section class="backlinks"><h2>Enlazado desde</h2><ul>${note.backlinks.map((b) =>
        `<li><a href="${noteHref(b.slug)}">${esc(b.title)}</a></li>`).join("")}</ul></section>` : ""}
    </article>`;
  },

};

// Texto con <mark> en las posiciones [inicio, fin] que marcó el servidor.
function highlight(text, ranges) {
  let out = "";
  let at = 0;
  for (const [a, b] of ranges) {
    out += `${esc(text.slice(at, a))}<mark>${esc(text.slice(a, b))}</mark>`;
    at = b;
  }
  return out + esc(text.slice(at));
}

// Subcarpetas y notas directas de una carpeta ("" es la raíz), a partir de la lista de notas.
function folderContents(path) {
  const prefix = path ? `${path}/` : "";
  const sub = new Map();
  const files = [];
  for (const n of notes) {
    if (!n.slug.startsWith(prefix)) continue;
    const rest = n.slug.slice(prefix.length).split("/");
    if (rest.length === 1) files.push(n);
    else sub.set(rest[0], (sub.get(rest[0]) ?? 0) + 1);
  }
  const folders = [...sub].map(([name, count]) => ({ path: prefix + name, name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  return { folders, files };
}

const folderCard = (f) => `<a class="folder-card" href="${folderHref(f.path)}">
  <span class="folder-name">${esc(f.name)}</span><span class="sub">${f.count} nota${f.count === 1 ? "" : "s"}</span></a>`;

const noteList = (list) => `<ul class="list">${list.map((n) =>
  `<li><a href="${noteHref(n.slug)}">${esc(n.title)}</a>${connBadge(n.connections)}</li>`).join("")}</ul>`;

// Migas de pan con enlace a cada carpeta: ObsNotes / Sistemas Operativos / Unidad 2
function breadcrumbs(parts) {
  if (!parts.length) return "";
  const links = parts.map((name, i) => `<a href="${folderHref(parts.slice(0, i + 1).join("/"))}">${esc(name)}</a>`);
  return `<div class="breadcrumbs"><a href="#/">ObsNotes</a> / ${links.join(" / ")}</div>`;
}

// ---------- Router ----------
async function route() {
  const [path, query] = location.hash.slice(2).split("?");
  const [kind, ...rest] = path.split("/");
  const view = views[kind || "home"] ?? views.home;
  markCurrent();
  if (kind !== "note") setFocus(null);
  try {
    await view(rest.map(decodeURIComponent), new URLSearchParams(query));
  } catch (e) {
    main.innerHTML = `<div class="page"><h1>Error</h1><p>${esc(e.message)}</p></div>`;
  }
  // El foco pasa al contenido al navegar, salvo mientras se escribe en la búsqueda: antes se lo
  // robaba a la primera pausa y se perdía el resto de lo que se tecleaba.
  if (document.activeElement !== $("#search")) main.focus({ preventScroll: true });
  scrollTo(0, 0);
}

addEventListener("hashchange", route);
await refreshSidebar();
// Visible salvo que se haya cerrado; en pantallas angostas tapa el texto, así que ahí arranca oculto.
setBrainOpen(localStorage.getItem("cerebro") === "1" || (localStorage.getItem("cerebro") === null && innerWidth > 1180));
route();
