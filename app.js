import { marked } from "./vendor/marked/marked.esm.js";
import DOMPurify from "./vendor/dompurify/purify.es.mjs";
import katex from "./vendor/katex/katex.mjs";
import { KATEX_MACROS, mathExtensions } from "./math.js";
import { mountGraph, rememberNote, brainGraph } from "./graph.js";
import { highlightCode, canHighlight } from "./highlight.js";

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
// Datos de las carpetas de primer nivel (GET /api/folders): { "Sistemas Operativos": { año } }.
let folderInfo = {};
let currentLinks = {}; // destino de [[enlace]] -> slug resuelto (o null)
let currentEmbeds = {}; // destino de ![[imagen.png]] -> ruta del adjunto en el vault (o null)
const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const fileHref = (rel) => `files/${rel.split("/").map(enc).join("/")}`;

async function getJSON(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// La versión estática (npm run build, para GitHub Pages) no tiene servidor: build.js deja la
// marca <meta name="obsnotes-static"> y las mismas respuestas en archivos JSON de data/, y la
// búsqueda corre acá con el mismo search.js del servidor (cargado recién en la primera búsqueda).
const STATIC = document.querySelector('meta[name="obsnotes-static"]') !== null;
let staticSearch;

async function api(url) {
  if (!STATIC) return getJSON(url);
  const [route, query] = url.split("?");
  const params = new URLSearchParams(query);
  if (route === "api/notes" || route === "api/folders") return getJSON(`data/${route.slice(4)}.json`);
  if (route === "api/note") {
    const n = notes.find((x) => x.slug === params.get("slug")); // notes.json dice en qué archivo está
    if (!n) throw Object.assign(new Error("nota no encontrada"), { status: 404 });
    return getJSON(`data/note/${n.file}.json`);
  }
  if (route === "api/search") {
    staticSearch ??= Promise.all([import("./search.js"), getJSON("data/search.json")]);
    const [{ searchNotes }, all] = await staticSearch;
    return searchNotes(all, params.get("q") || "");
  }
  throw new Error(`ruta desconocida: ${route}`);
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
  mathOut.push(katex.renderToString(tex, { displayMode, throwOnError: false, output: "htmlAndMathml", macros: { ...KATEX_MACROS } }));
  return `<span data-math="${mathOut.length - 1}"></span>`;
};

// Sintaxis de Obsidian como extensiones de marked, así no se procesa dentro del código.
marked.use({
  // Los bloques ```python se resaltan con colores; los demás quedan como los arma marked.
  renderer: {
    code({ text, lang }) {
      const name = (lang ?? "").trim().split(/\s+/)[0];
      if (!canHighlight(name)) return false;
      return `<pre><code class="language-${esc(name.toLowerCase())}">${highlightCode(text, name)}</code></pre>\n`;
    },
  },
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
// Árbol de carpetas. Todas arrancan cerradas: se abre solo la que se toca, y se recuerda cuáles
// abrió el lector (localStorage). Al abrir una nota o una carpeta se despliega el camino hasta
// ella, sin recordarlo, para no ir dejando abierto todo lo que se visitó.
const OPEN_KEY = "carpetas-abiertas";
let openFolders = new Set();
try {
  openFolders = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || "[]"));
} catch { /* se empieza con todo cerrado */ }

function buildTree(list) {
  const root = { dirs: {}, files: [] };
  for (const n of list) {
    const parts = n.slug.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) node = node.dirs[dir] ??= { dirs: {}, files: [] };
    node.files.push(n);
  }
  // Las notas sueltas van antes que las subcarpetas: así una nota índice o principal de una
  // carpeta (el "(main)" o el "Índice") queda arriba de todo y no debajo de las carpetas.
  const render = (node, prefix) =>
    `<ul>${node.files.map((n) => `<li><a href="${noteHref(n.slug)}" data-slug="${esc(n.slug)}"><span class="name">${esc(n.slug.split("/").pop())}</span>${connBadge(n.connections)}</a></li>`).join("")}` +
    Object.entries(node.dirs).map(([name, d]) => {
      const path = prefix + name;
      return `<li><details data-path="${esc(path)}"${openFolders.has(path) ? " open" : ""}><summary>${esc(name)}</summary>${render(d, `${path}/`)}</details></li>`;
    }).join("") +
    `</ul>`;
  return render(root, "");
}

// "toggle" no burbujea: se escucha en captura. Las aperturas automáticas llevan data-auto y no
// se guardan.
$("#tree").addEventListener("toggle", (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement)) return;
  if (d.dataset.auto) {
    delete d.dataset.auto;
    return;
  }
  if (d.open) openFolders.add(d.dataset.path);
  else openFolders.delete(d.dataset.path);
  localStorage.setItem(OPEN_KEY, JSON.stringify([...openFolders]));
}, true);

async function refreshSidebar() {
  [notes, folderInfo] = await Promise.all([api("api/notes"), api("api/folders")]);
  brain.setData(brainData(), null, { animate: false }); // quita notas borradas
  const known = new Set(notes.flatMap((n) => n.slug.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
  openFolders = new Set([...openFolders].filter((p) => known.has(p))); // carpetas que ya no existen
  $("#tree").innerHTML = notes.length ? buildTree(notes) : `<p class="empty">Todavía no hay notas.</p>`;
  markCurrent();
}

// Marca la nota actual y despliega las carpetas que la contienen (o la carpeta abierta).
function markCurrent() {
  const [, kind, raw] = location.hash.split("/");
  const target = decodeURIComponent(raw ?? "");
  let current = null;
  document.querySelectorAll("#tree a").forEach((a) => {
    const on = kind === "note" && a.dataset.slug === target;
    if (on) current = a;
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const path = kind === "note" ? target.split("/").slice(0, -1) : kind === "folder" ? target.split("/") : [];
  for (let i = 1; i <= path.length; i++) {
    const d = document.querySelector(`#tree details[data-path="${CSS.escape(path.slice(0, i).join("/"))}"]`);
    if (d && !d.open) {
      d.dataset.auto = "1";
      d.open = true;
    }
  }
  current?.scrollIntoView({ block: "nearest" });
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
const CODE_NAMES = { python: "Python", haskell: "Haskell", prolog: "Prolog", wollok: "Wollok", text: "Texto" };

const views = {
  async home() {
    const { folders, files } = folderContents("");
    main.innerHTML = `<div class="page">
      <h1>ObsNotes</h1>
      ${folders.length ? `<div class="folders">${folders.map(folderCard).join("")}</div>` : ""}
      ${files.length ? `<h2>${folders.length ? "Notas sueltas" : "Notas"}</h2>${noteList(files)}` : ""}
      ${notes.length ? "" : `<p class="empty">Todavía no hay notas: copiá tus apuntes (carpetas con archivos <code>.md</code> e imágenes) en la carpeta <code>vault/</code> del proyecto.</p>`}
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
      ${folderInfo[path]?.año ? `<p class="sub">${esc(String(folderInfo[path].año))}</p>` : ""}
      ${files.length ? `${folders.length ? "<h2>Notas</h2>" : ""}${noteList(files)}` : ""}
      ${folders.length ? `${files.length ? "<h2>Carpetas</h2>" : ""}<div class="folders">${folders.map(folderCard).join("")}</div>` : ""}
    </div>`;
  },

  async search(_, params) {
    const q = params.get("q") || "";
    if ($("#search").value.trim() !== q) $("#search").value = q; // al entrar por un enlace o volver atrás
    const results = await api(`api/search?q=${enc(q)}`);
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
      note = await api(`api/note?slug=${enc(slug)}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      main.innerHTML = `<div class="page"><h1>${esc(slug)}</h1><p class="empty">Esta nota no existe.</p></div>`;
      setFocus(null);
      return;
    }
    currentLinks = note.links;
    currentEmbeds = note.embeds ?? {};
    setFocus({ slug: note.slug, title: note.title, links: Object.values(note.links) });

    // Un archivo de código (.py) se muestra resaltado y con las líneas numeradas, en un bloque
    // como los de markdown: highlightCode escapa todo, nunca pasa por marked ni se ejecuta.
    const lineCount = note.content.replace(/\r?\n$/, "").split("\n").length;
    const body = note.code
      ? `<h1>${esc(note.title)}</h1>
        <div class="prose"><figure class="code-file">
          <figcaption><span class="code-lang">${esc(CODE_NAMES[note.code] ?? note.code)}</span><span class="code-meta">${lineCount} línea${lineCount === 1 ? "" : "s"}${COPY_BUTTON}</span></figcaption>
          <pre><code class="numbered">${highlightCode(note.content, note.code, { lines: true })}</code></pre>
        </figure></div>`
      : `<div class="prose">${renderMarkdown(note.content)}</div>`;
    main.innerHTML = `<article class="page">
      ${breadcrumbs(note.slug.split("/").slice(0, -1))}
      ${body}
      ${note.backlinks.length ? `<section class="backlinks"><h2>Enlazado desde</h2><ul>${note.backlinks.map((b) =>
        `<li><a href="${noteHref(b.slug)}">${esc(b.title)}</a></li>`).join("")}</ul></section>` : ""}
    </article>`;
    addCopyButtons(main);
  },

};

// ---------- Copiar código ----------
// Cada bloque de código lleva un botón «Copiar»: el de un archivo .py/.txt va en su barra y el de
// un bloque de markdown, arriba a la derecha. Se copia el textContent del <code>, que no incluye
// los números de línea (son ::before de CSS).
const COPY_BUTTON = `<button type="button" class="copy-code" title="Copiar el código">Copiar</button>`;

function addCopyButtons(root) {
  for (const pre of root.querySelectorAll(".prose pre:not(.code-file pre)")) {
    const box = document.createElement("div");
    box.className = "code-block";
    pre.replaceWith(box);
    box.append(pre);
    box.insertAdjacentHTML("afterbegin", COPY_BUTTON);
  }
}

// navigator.clipboard solo existe en contextos seguros (https o localhost); si la página se abre
// por http desde otra máquina, se copia seleccionando el texto con execCommand.
async function copyText(text) {
  if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text);
  const area = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("No se pudo copiar");
}

main.addEventListener("click", async (e) => {
  const button = e.target.closest(".copy-code");
  if (!button) return;
  const code = button.closest(".code-file, .code-block")?.querySelector("pre");
  if (!code) return;
  clearTimeout(button._reset);
  try {
    await copyText(code.textContent);
    button.textContent = "Copiado ✓";
    button.classList.add("done");
  } catch {
    button.textContent = "No se pudo copiar";
  }
  button._reset = setTimeout(() => { button.textContent = "Copiar"; button.classList.remove("done"); }, 1600);
});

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
    .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  return { folders, files };
}

const folderCard = (f) => `<a class="folder-card" href="${folderHref(f.path)}">
  <span class="folder-name">${esc(f.name)}</span>${folderInfo[f.path]?.año ? `<span class="year">${esc(String(folderInfo[f.path].año))}</span>` : ""}
  <span class="sub">${f.count} nota${f.count === 1 ? "" : "s"}</span></a>`;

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
