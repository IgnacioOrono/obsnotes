import { marked } from "/vendor/marked/marked.esm.js";
import DOMPurify from "/vendor/dompurify/purify.es.mjs";

const $ = (sel) => document.querySelector(sel);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const enc = encodeURIComponent;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) : "");
const noteHref = (slug) => `#/note/${enc(slug)}`;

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

// Sintaxis de Obsidian como extensiones de marked, así no se procesa dentro del código.
marked.use({
  extensions: [{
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

const renderMarkdown = (md) => DOMPurify.sanitize(marked.parse(md));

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

// ---------- Subida ----------
const UPLOADABLE_RE = /\.(md|markdown|png|jpe?g|gif|webp|avif|bmp)$/i;

async function uploadFiles(fileList) {
  const files = [...fileList].filter((f) => UPLOADABLE_RE.test(f.name));
  if (!files.length) return toast("Solo se aceptan notas .md e imágenes (png, jpg, gif, webp)");
  const form = new FormData();
  files.forEach((f) => form.append("files", f, f.name));
  try {
    const { saved } = await api("/api/upload", { method: "POST", body: form });
    const notesSaved = saved.filter((s) => s.kind === "note");
    const images = saved.length - notesSaved.length;
    await refreshSidebar();
    toast([
      notesSaved.length && `${notesSaved.length} nota(s)`,
      images && `${images} imagen(es)`,
    ].filter(Boolean).join(" y ") + " subida(s)." + (notesSaved.some((s) => !s.unchanged) ? " Generando resúmenes…" : ""));
    if (notesSaved.length === 1 && !images) location.hash = noteHref(notesSaved[0].slug);
    else if (images) route(); // la nota abierta puede tener imágenes nuevas
  } catch (e) {
    toast(`Error al subir: ${e.message}`);
  }
}

$("#upload-btn").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", (e) => {
  uploadFiles(e.target.files);
  e.target.value = "";
});
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; $("#drop-overlay").hidden = false; } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop-overlay").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("#drop-overlay").hidden = true;
  uploadFiles(e.dataTransfer.files);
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
    main.innerHTML = `<div class="page">
      <h1>Bóveda</h1>
      <p>Subí tus notas <code>.md</code> con el botón o arrastrándolas a la ventana. Enlazá notas con <code>[[Nombre]]</code>.
      Cualquiera puede <a href="#/new">proponer un artículo</a> o una edición; los cambios se revisan en
      <a href="#/proposals">Cambios pendientes</a>. Claude revisa cada artículo y escribe un resumen al principio.</p>
      <h2>Notas</h2>
      ${notes.length ? `<ul class="list">${notes.map((n) => `<li><a href="${noteHref(n.slug)}">${esc(n.title)}</a><span class="sub">${esc(n.slug)}</span></li>`).join("")}</ul>`
        : `<p class="empty">Todavía no hay notas.</p>`}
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
      return;
    }
    currentLinks = note.links;
    currentEmbeds = note.embeds ?? {};
    const folder = note.slug.includes("/") ? note.slug.split("/").slice(0, -1).join(" / ") : "";
    main.innerHTML = `<article class="page">
      ${folder ? `<div class="breadcrumbs">${esc(folder)}</div>` : ""}
      <div class="toolbar">
        <a class="button" href="#/edit/${enc(note.slug)}">Proponer edición</a>
        <a class="button ghost" href="#/history/${enc(note.slug)}">Historial</a>
        ${note.openProposals ? `<a class="notice" href="#/proposals?slug=${enc(note.slug)}">${note.openProposals} propuesta(s) abierta(s)</a>` : ""}
      </div>
      <section id="summary"></section>
      <div class="prose">${renderMarkdown(note.content)}</div>
      ${note.backlinks.length ? `<section class="backlinks"><h2>Enlazado desde</h2><ul>${note.backlinks.map((b) =>
        `<li><a href="${noteHref(b.slug)}">${esc(b.title)}</a></li>`).join("")}</ul></section>` : ""}
    </article>`;
    renderSummary(note.slug, note.meta);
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

const statusLabel = (s) => ({ open: "abierta", merged: "fusionada", rejected: "rechazada", conflict: "conflicto" })[s] ?? s;

function aiReviewHtml(r) {
  if (!r || r.status === "pending") return `<strong>Revisión de IA:</strong> <em>analizando la propuesta…</em>`;
  if (r.status === "error") return `<strong>Revisión de IA no disponible:</strong> ${esc(r.error)}`;
  const verdict = r.verdict === "approve" ? "✅ Recomienda aprobar" : "✋ Recomienda pedir cambios";
  return `<strong>Revisión de IA — ${verdict}</strong><p>${esc(r.summary_of_change)}</p>
    ${r.notes?.length ? `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}`;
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

function renderSummary(slug, meta) {
  const box = $("#summary");
  if (!box) return;
  const regen = `<button class="linkbtn" id="regen">Regenerar</button>`;
  if (meta?.status === "ready") {
    box.className = "summary";
    box.innerHTML = `<h2>Resumen</h2><p>${esc(meta.summary)}</p>
      ${meta.review?.issues?.length ? `<details><summary>Revisión de IA: calidad ${esc(meta.review.quality)} · ${meta.review.issues.length} observación(es)</summary>
        <ul>${meta.review.issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></details>` : ""}
      <div class="meta">Generado por ${esc(meta.model)} · ${fmtDate(meta.generatedAt)} ${regen}</div>`;
  } else if (meta?.status === "error") {
    box.className = "summary pending";
    box.innerHTML = `<h2>Resumen</h2><p>No se pudo generar el resumen: ${esc(meta.error)}</p><div class="meta">${regen}</div>`;
  } else {
    box.className = "summary pending";
    box.innerHTML = `<h2>Resumen</h2><p>Resumen pendiente: Claude está revisando el artículo…</p>`;
    poll(async () => {
      const fresh = await api(`/api/note?slug=${enc(slug)}`);
      if (fresh.meta.status === "pending") return false;
      renderSummary(slug, fresh.meta);
      return true;
    });
  }
  box.querySelector("#regen")?.addEventListener("click", async () => {
    await api("/api/note/summary", { method: "POST", body: { slug } });
    renderSummary(slug, { status: "pending" });
  });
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
route();
