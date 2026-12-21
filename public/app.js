import { marked } from "/vendor/marked/marked.esm.js";
import DOMPurify from "/vendor/dompurify/purify.es.mjs";
import katex from "/vendor/katex/katex.mjs";
import { mathExtensions } from "/math.js";
import { mountGraph, addStep } from "/graph.js";

const $ = (sel) => document.querySelector(sel);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const enc = encodeURIComponent;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) : "");
const noteHref = (slug) => `#/note/${enc(slug)}`;
const folderHref = (path) => `#/folder/${enc(path)}`;

let notes = [];
let currentLinks = {}; // destino de [[enlace]] -> slug resuelto (o null)
let currentEmbeds = {}; // destino de ![[imagen.png]] -> ruta del adjunto en el vault (o null)
const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const fileHref = (rel) => `/files/${rel.split("/").map(enc).join("/")}`;
let pollTimer = null;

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
    : `<a class="wikilink missing" href="#/new?slug=${enc(target)}" title="No existe: crear artículo">${label}</a>`;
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
// Texto de la IA (revisión de propuestas): puede traer fórmulas en $…$ y algo de markdown.
const aiText = (s) => renderMarkdown(String(s ?? ""), { inline: true });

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
    node.files.map((n) => `<li><a href="${noteHref(n.slug)}" data-slug="${esc(n.slug)}">${esc(n.slug.split("/").pop())}</a></li>`).join("") +
    `</ul>`;
  return render(root);
}

async function refreshSidebar() {
  notes = await api("/api/notes");
  graphLoaded = false;
  if (!$("#brain").hidden) loadGraph();
  renderJourney();
  $("#tree").innerHTML = notes.length ? buildTree(notes) : `<p class="empty">Todavía no hay notas.</p>`;
  const open = await api("/api/proposals?status=open");
  const badge = $("#pending-count");
  badge.hidden = !open.length;
  badge.textContent = open.length;
  markCurrent();
}

function markCurrent() {
  const [, kind, slug] = location.hash.split("/");
  document.querySelectorAll("#tree a").forEach((a) => {
    if (kind === "note" && a.dataset.slug === decodeURIComponent(slug ?? "")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

// ---------- Cerebro y viaje ----------
// El viaje es la lista de notas que se fueron abriendo, en orden. Vive en este navegador
// (localStorage), no en el servidor: es de cada lector.
const JOURNEY_KEY = "viaje";
let journey = [];
try {
  journey = JSON.parse(localStorage.getItem(JOURNEY_KEY) || "[]").filter((s) => typeof s === "string");
} catch { /* viaje corrupto: se empieza de cero */ }
let focusSlug = null;
let graphLoaded = false;

const brain = mountGraph($("#brain-canvas"), { onOpen: (slug) => { location.hash = noteHref(slug); } });

async function loadGraph() {
  try {
    brain.setData(await api("/api/graph"));
    graphLoaded = true;
    $("#brain-legend").innerHTML = brain.groups.length > 1 ? brain.groups.map((g) =>
      `<li><span class="dot" style="background:${brain.groupColor(g)}"></span>${esc(g || "Sueltas")}</li>`).join("") : "";
  } catch (e) {
    toast(`No se pudo cargar el cerebro: ${e.message}`);
  }
}

// slug: la nota abierta, o null si la vista no es una nota.
function setFocus(slug) {
  focusSlug = slug;
  if (slug) {
    journey = addStep(journey, slug);
    localStorage.setItem(JOURNEY_KEY, JSON.stringify(journey));
  }
  brain.setFocus(slug, journey);
  renderJourney();
}

const JOURNEY_SHOWN = 12;
function renderJourney() {
  const titles = new Map(notes.map((n) => [n.slug, n.title]));
  const offset = Math.max(0, journey.length - JOURNEY_SHOWN);
  $("#journey-list").innerHTML = journey.length
    ? journey.slice(offset).map((s, i) => `<li value="${offset + i + 1}"${s === focusSlug && offset + i === journey.length - 1 ? ' aria-current="step"' : ""}>
        <a href="${noteHref(s)}" title="${esc(s)}">${esc(titles.get(s) ?? s.split("/").pop())}</a></li>`).join("")
    : `<li class="empty">Abrí una nota y el recorrido se va a dibujar acá.</li>`;
  $("#journey-reset").hidden = !journey.length;
}

function setBrainOpen(open) {
  localStorage.setItem("cerebro", open ? "1" : "0");
  $("#brain").hidden = !open;
  document.body.classList.toggle("brain-open", open);
  $("#brain-toggle").hidden = open;
  $("#brain-toggle").setAttribute("aria-pressed", String(open));
  brain.setVisible(open);
  if (open && !graphLoaded) loadGraph();
}

function setBrainMode(mode) {
  localStorage.setItem("cerebro-modo", mode);
  document.querySelectorAll("#brain [data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  brain.setMode(mode);
}

$("#brain-toggle").addEventListener("click", () => setBrainOpen(true));
$("#brain-close").addEventListener("click", () => setBrainOpen(false));
$("#brain-fit").addEventListener("click", () => brain.fit());
document.querySelectorAll("#brain [data-mode]").forEach((b) => b.addEventListener("click", () => setBrainMode(b.dataset.mode)));
$("#journey-reset").addEventListener("click", () => {
  journey = focusSlug ? [focusSlug] : [];
  localStorage.setItem(JOURNEY_KEY, JSON.stringify(journey));
  brain.setFocus(focusSlug, journey);
  renderJourney();
});
// G muestra u oculta el cerebro, salvo mientras se escribe.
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

let searchTimer;
$("#search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = e.target.value.trim();
    location.hash = q ? `#/search?q=${enc(q)}` : "#/";
  }, 250);
});

// ---------- Vistas ----------
const views = {
  async home() {
    const { folders, files } = folderContents("");
    main.innerHTML = `<div class="page">
      <h1>Bóveda</h1>
      ${folders.length ? `<div class="folders">${folders.map(folderCard).join("")}</div>` : ""}
      ${files.length ? `<h2>${folders.length ? "Notas sueltas" : "Notas"}</h2>${noteList(files)}` : ""}
      ${notes.length ? "" : `<p class="empty">Todavía no hay notas.</p>`}
      <p class="hint">Subí una carpeta (por ejemplo, la de una materia) con <strong>Subir carpeta</strong> o arrastrándola a la ventana:
      vas a poder elegir con qué nombre se guarda. También podés subir notas <code>.md</code> e imágenes sueltas.
      Cualquiera puede <a href="#/new">proponer un artículo</a> o una edición; los cambios se revisan en
      <a href="#/proposals">Cambios pendientes</a>.</p>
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
    const results = await api(`/api/search?q=${enc(q)}`);
    main.innerHTML = `<div class="page"><h1>Búsqueda: “${esc(q)}”</h1>
      ${results.length ? `<ul class="list">${results.map((r) => `<li><div><a href="${noteHref(r.slug)}">${esc(r.title)}</a>
        <div class="sub">${esc(r.snippet)}</div></div></li>`).join("")}</ul>` : `<p class="empty">Sin resultados.</p>`}</div>`;
  },

  async note([slug]) {
    let note;
    try {
      note = await api(`/api/note?slug=${enc(slug)}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      main.innerHTML = `<div class="page"><h1>${esc(slug)}</h1><p>Este artículo no existe.
        <a href="#/new?slug=${enc(slug)}">Proponer su creación</a>.</p></div>`;
      setFocus(null);
      return;
    }
    currentLinks = note.links;
    currentEmbeds = note.embeds ?? {};
    setFocus(note.slug);

    main.innerHTML = `<article class="page">
      ${breadcrumbs(note.slug.split("/").slice(0, -1))}
      <div class="toolbar">
        <a class="button" href="#/edit/${enc(note.slug)}">Proponer edición</a>
        <a class="button ghost" href="#/history/${enc(note.slug)}">Historial</a>
        ${note.openProposals ? `<a class="notice" href="#/proposals?slug=${enc(note.slug)}">${note.openProposals} propuesta(s) abierta(s)</a>` : ""}
      </div>
      <div class="prose">${renderMarkdown(note.content)}</div>
      ${note.backlinks.length ? `<section class="backlinks"><h2>Enlazado desde</h2><ul>${note.backlinks.map((b) =>
        `<li><a href="${noteHref(b.slug)}">${esc(b.title)}</a></li>`).join("")}</ul></section>` : ""}
    </article>`;
  },

  async edit([slug]) {
    const note = await api(`/api/note?slug=${enc(slug)}`);
    editor({ slug: note.slug, content: note.content, baseHash: note.hash, isNew: false });
  },

  async new(_, params) {
    editor({ slug: params.get("slug") || "", content: "", baseHash: null, isNew: true });
  },

  async proposals(_, params) {
    const status = params.get("status") ?? "open";
    const slug = params.get("slug") || "";
    const list = await api(`/api/proposals?${new URLSearchParams({ ...(status && { status }), ...(slug && { slug }) })}`);
    const tab = (s, label) => `<a href="#/proposals?status=${s}${slug ? `&slug=${enc(slug)}` : ""}" ${s === status ? 'aria-current="page"' : ""}>${label}</a>`;
    main.innerHTML = `<div class="page"><h1>Cambios pendientes${slug ? `: ${esc(slug)}` : ""}</h1>
      <nav class="tabs">${tab("open", "Abiertas")}${tab("merged", "Fusionadas")}${tab("rejected", "Rechazadas")}${tab("conflict", "Con conflicto")}${tab("", "Todas")}</nav>
      ${list.length ? `<ul class="list">${list.map((p) => `<li><div>
          <a href="#/proposal/${enc(p.id)}">${esc(p.message || "(sin descripción)")}</a>
          <div class="sub">${p.isNew ? "Nuevo artículo" : "Edición"} · ${esc(p.slug)} · ${esc(p.author)} · ${fmtDate(p.createdAt)}</div>
        </div><span class="status ${p.status}">${statusLabel(p.status)}</span></li>`).join("")}</ul>`
        : `<p class="empty">No hay propuestas en esta lista.</p>`}</div>`;
  },

  async proposal([id]) {
    const p = await api(`/api/proposals/${enc(id)}`);
    main.innerHTML = `<div class="page">
      <div class="breadcrumbs"><a href="#/proposals">Cambios pendientes</a></div>
      <h1>${esc(p.message || "(sin descripción)")}</h1>
      <p class="sub">${p.isNew ? "Crear" : "Editar"} <a href="${noteHref(p.slug)}">${esc(p.slug)}</a> · propuesto por ${esc(p.author)} · ${fmtDate(p.createdAt)}
        · <span class="status ${p.status}">${statusLabel(p.status)}</span></p>
      ${p.stale ? `<p class="notice">⚠ El artículo cambió desde que se hizo esta propuesta: al aprobarla se marcará como conflicto.</p>` : ""}
      ${p.status !== "open" && p.reviewer ? `<p class="sub">Resuelta por ${esc(p.reviewer)} · ${fmtDate(p.resolvedAt)}${p.reason ? ` — ${esc(p.reason)}` : ""}</p>` : ""}
      <section class="ai-review" id="ai-review">${aiReviewHtml(p.aiReview)}</section>
      ${p.status === "open" ? `<div class="toolbar">
        <input type="text" id="reviewer" placeholder="Tu nombre (revisor)" style="max-width:220px">
        <button id="approve">Aprobar y fusionar</button>
        <button class="ghost" id="reject">Rechazar</button></div>` : ""}
      <h2>Cambios</h2>
      ${diffHtml(p.diff)}
    </div>`;
    if (p.status === "open") {
      const act = async (action, body) => {
        try {
          await api(`/api/proposals/${enc(id)}/${action}`, { method: "POST", body });
          toast(action === "approve" ? "Propuesta fusionada" : "Propuesta rechazada");
        } catch (e) {
          toast(e.message);
        }
        await refreshSidebar();
        route();
      };
      $("#approve").onclick = () => act("approve", { reviewer: $("#reviewer").value });
      $("#reject").onclick = () => {
        const reason = prompt("Motivo del rechazo (opcional):");
        if (reason !== null) act("reject", { reviewer: $("#reviewer").value, reason });
      };
    }
    if (p.aiReview?.status === "pending") poll(async () => {
      const fresh = await api(`/api/proposals/${enc(id)}`);
      $("#ai-review").innerHTML = aiReviewHtml(fresh.aiReview);
      return fresh.aiReview.status !== "pending";
    });
  },

  async history([slug]) {
    const revs = await api(`/api/history?slug=${enc(slug)}`);
    main.innerHTML = `<div class="page">
      <div class="breadcrumbs"><a href="${noteHref(slug)}">${esc(slug)}</a></div>
      <h1>Historial</h1>
      ${revs.length ? `<ul class="list">${revs.map((r, i) => `<li><div>
        <a href="#/revision/${enc(slug)}/${enc(r.id)}">${fmtDate(r.savedAt)}</a>${i === 0 ? " <span class=\"sub\">(actual)</span>" : ""}
        <div class="sub">${esc(r.author)} — ${esc(r.message)}</div></div></li>`).join("")}</ul>`
        : `<p class="empty">Sin revisiones guardadas.</p>`}</div>`;
  },

  async revision([slug, id]) {
    const rev = await api(`/api/history/revision?slug=${enc(slug)}&id=${enc(id)}`);
    main.innerHTML = `<div class="page">
      <div class="breadcrumbs"><a href="#/history/${enc(slug)}">Historial de ${esc(slug)}</a></div>
      <h1>Revisión del ${fmtDate(rev.savedAt)}</h1>
      <p class="sub">${esc(rev.author)} — ${esc(rev.message)}. Diferencias entre esta revisión y la versión actual:</p>
      ${diffHtml(rev.diff)}</div>`;
  },
};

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
  `<li><a href="${noteHref(n.slug)}">${esc(n.title)}</a><span class="sub">${esc(n.slug.split("/").pop())}</span></li>`).join("")}</ul>`;

// Migas de pan con enlace a cada carpeta: Bóveda / Sistemas Operativos / Unidad 2
function breadcrumbs(parts) {
  if (!parts.length) return "";
  const links = parts.map((name, i) => `<a href="${folderHref(parts.slice(0, i + 1).join("/"))}">${esc(name)}</a>`);
  return `<div class="breadcrumbs"><a href="#/">Bóveda</a> / ${links.join(" / ")}</div>`;
}

const statusLabel = (s) => ({ open: "abierta", merged: "fusionada", rejected: "rechazada", conflict: "conflicto" })[s] ?? s;

function aiReviewHtml(r) {
  if (!r || r.status === "pending") return `<strong>Revisión de IA:</strong> <em>analizando la propuesta…</em>`;
  if (r.status === "error") return `<strong>Revisión de IA no disponible:</strong> ${esc(r.error)}`;
  const verdict = r.verdict === "approve" ? "✅ Recomienda aprobar" : "✋ Recomienda pedir cambios";
  return `<strong>Revisión de IA — ${verdict}</strong><p>${aiText(r.summary_of_change)}</p>
    ${r.notes?.length ? `<ul>${r.notes.map((n) => `<li>${aiText(n)}</li>`).join("")}</ul>` : ""}`;
}

function diffHtml(parts) {
  if (!parts?.some((p) => p.type !== "same")) return `<p class="empty">Sin diferencias.</p>`;
  const lines = [];
  for (const part of parts) {
    const ls = part.value.replace(/\n$/, "").split("\n");
    if (part.type === "same" && ls.length > 6) {
      lines.push(...ls.slice(0, 3).map((l) => ["same", l]), ["fold", `… ${ls.length - 6} líneas sin cambios …`], ...ls.slice(-3).map((l) => ["same", l]));
    } else lines.push(...ls.map((l) => [part.type, l]));
  }
  return `<div class="diff">${lines.map(([t, l]) => `<div class="${t}">${esc(l) || " "}</div>`).join("")}</div>`;
}

// Consulta cada 2 s mientras la vista siga siendo la misma (máx. ~2 min).
function poll(check, tries = 60) {
  clearTimeout(pollTimer);
  const hash = location.hash;
  pollTimer = setTimeout(async () => {
    if (location.hash !== hash) return;
    try {
      if (!(await check()) && tries > 1) poll(check, tries - 1);
    } catch { /* se reintenta en la próxima visita */ }
  }, 2000);
}

function editor({ slug, content, baseHash, isNew }) {
  main.innerHTML = `<div class="page">
    <h1>${isNew ? "Proponer artículo nuevo" : `Proponer edición: ${esc(slug)}`}</h1>
    <p class="sub">Tu cambio quedará como propuesta hasta que alguien lo revise y lo apruebe.</p>
    <form class="editor">
      ${isNew ? `<label>Ruta del artículo (p. ej. <code>Carpeta/Mi nota</code>)<input type="text" name="slug" required value="${esc(slug)}"></label>` : ""}
      <label>Contenido (markdown)<textarea name="content" required spellcheck="true">${esc(content)}</textarea></label>
      <div class="row">
        <label>Tu nombre<input type="text" name="author" autocomplete="name" value="${esc(localStorage.getItem("author") || "")}"></label>
        <label>Descripción del cambio<input type="text" name="message" required placeholder="Qué cambiaste y por qué"></label>
      </div>
      <div class="toolbar"><button type="submit">Enviar propuesta</button>
        <a class="button ghost" href="${isNew ? "#/" : noteHref(slug)}">Cancelar</a></div>
    </form></div>`;
  main.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    localStorage.setItem("author", f.get("author") || "");
    try {
      const p = await api("/api/proposals", {
        method: "POST",
        body: { slug: isNew ? f.get("slug") : slug, content: f.get("content"), author: f.get("author"), message: f.get("message"), baseHash },
      });
      await refreshSidebar();
      location.hash = `#/proposal/${enc(p.id)}`;
    } catch (err) {
      toast(err.message);
    }
  });
}

// ---------- Router ----------
async function route() {
  clearTimeout(pollTimer);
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
  main.focus({ preventScroll: true });
  scrollTo(0, 0);
}

addEventListener("hashchange", route);
await refreshSidebar();
setBrainMode(localStorage.getItem("cerebro-modo") === "local" ? "local" : "global");
setBrainOpen(localStorage.getItem("cerebro") === "1");
route();
