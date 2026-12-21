// El "cerebro": un grafo que se arma a medida que el lector abre notas, como la vista de grafo
// de Obsidian. Cada nota abierta se marca como un nodo, y cuando dos notas abiertas se
// referencian con [[...]] aparece la unión entre ellas.
// rememberNote, brainGraph y createSimulation no usan el DOM, así que se testean en node;
// mountGraph dibuja en un <canvas> y maneja el mouse.

// ---------- Memoria: qué notas se abrieron y a cuáles enlazan ----------

// memory: { [slug]: { title, links: [slug…] } }, en el orden en que se abrieron por primera vez.
// Reabrir una nota actualiza su título y sus enlaces (pudo haber cambiado) sin moverla.
export function rememberNote(memory, { slug, title, links }) {
  const clean = [...new Set(links.filter((l) => l && l !== slug))];
  return { ...memory, [slug]: { title, links: clean } };
}

// Nodos = notas abiertas; uniones = pares de notas abiertas en que una enlaza a la otra
// (sin dirección ni repetidas). `exists` descarta notas que ya no están en el vault.
export function brainGraph(memory, exists = () => true) {
  const slugs = Object.keys(memory).filter(exists);
  const open = new Set(slugs);
  const seen = new Set();
  const links = [];
  for (const s of slugs) {
    for (const t of memory[s].links) {
      if (!open.has(t)) continue;
      const key = s < t ? `${s}\n${t}` : `${t}\n${s}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: s, target: t });
    }
  }
  return { nodes: slugs.map((slug) => ({ slug, title: memory[slug].title })), links };
}

// ---------- Simulación de fuerzas ----------

const REPULSION = 3000; // empuje entre todo par de nodos
const LINK_LENGTH = 70; // largo de reposo de una unión
const LINK_STRENGTH = 0.05;
const GRAVITY = 0.005; // atracción suave hacia el centro, para que no se dispersen los sueltos
const DAMPING = 0.55; // cuánta velocidad se conserva en cada paso
const ALPHA_DECAY = 0.985; // la "temperatura" baja en cada paso hasta que el grafo se queda quieto
const ALPHA_MIN = 0.004;

// Hash estable de un texto, entre 0 y 1.
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}

export const groupOf = (slug) => (slug.includes("/") ? slug.split("/")[0] : "");

export function createSimulation() {
  let nodes = [];
  let links = [];
  let byId = new Map();
  let alpha = 1;

  // anchor: slug junto al que aparece una nota nueva que no está unida a ninguna de las que ya
  // estaban (normalmente, la nota desde la que se llegó).
  function setData(data, { anchor, now = 0 } = {}) {
    const next = new Map();
    const fresh = [];
    for (const { slug, title } of data.nodes) {
      const prev = byId.get(slug);
      if (prev) {
        next.set(slug, Object.assign(prev, { title }));
        continue;
      }
      const n = { slug, title, group: groupOf(slug), x: 0, y: 0, vx: 0, vy: 0, degree: 0, born: now };
      next.set(slug, n);
      fresh.push(n);
    }
    const prevLinks = new Set(links.map((l) => `${l.source.slug}\n${l.target.slug}`));
    links = data.links
      .filter((l) => next.has(l.source) && next.has(l.target))
      .map((l) => ({
        source: next.get(l.source),
        target: next.get(l.target),
        born: prevLinks.has(`${l.source}\n${l.target}`) ? -Infinity : now,
      }));
    for (const n of next.values()) n.degree = 0;
    for (const l of links) {
      l.source.degree++;
      l.target.degree++;
    }
    // Una nota nueva arranca al lado de una vecina que ya estaba; si no tiene, al lado del
    // ancla, y si tampoco hay ancla, cerca del centro.
    for (const n of fresh) {
      const l = links.find((k) => (k.source === n && !fresh.includes(k.target)) || (k.target === n && !fresh.includes(k.source)));
      const base = l ? (l.source === n ? l.target : l.source) : byId.get(anchor);
      const a = hash(n.slug) * Math.PI * 2;
      const r = base ? 35 : 20 + hash(`${n.slug}#r`) * 60;
      n.x = (base?.x ?? 0) + Math.cos(a) * r;
      n.y = (base?.y ?? 0) + Math.sin(a) * r;
    }
    const changed = fresh.length > 0 || next.size !== byId.size;
    nodes = [...next.values()];
    byId = next;
    alpha = Math.max(alpha, changed ? 0.8 : 0.2);
  }

  function tick() {
    if (alpha < ALPHA_MIN) return false;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { // nodos encimados: se separan en una dirección fija
          dx = hash(a.slug + b.slug) - 0.5;
          dy = 0.5 - hash(b.slug + a.slug);
          d2 = 1;
        }
        if (d2 > 250_000) continue; // a más de 500 px el empuje ya no se nota
        const f = (REPULSION * alpha) / d2;
        const d = Math.sqrt(d2);
        a.vx -= (dx / d) * f; a.vy -= (dy / d) * f;
        b.vx += (dx / d) * f; b.vy += (dy / d) * f;
      }
    }
    for (const { source: a, target: b } of links) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - LINK_LENGTH) * LINK_STRENGTH * alpha;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      n.vx = (n.vx - n.x * GRAVITY * alpha) * DAMPING;
      n.vy = (n.vy - n.y * GRAVITY * alpha) * DAMPING;
      if (n.fixed) { // arrastrado con el mouse
        n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0;
      } else {
        n.x += n.vx; n.y += n.vy;
      }
    }
    alpha *= ALPHA_DECAY;
    return true;
  }

  return {
    setData,
    tick,
    reheat: (a = 0.3) => { alpha = Math.max(alpha, a); },
    get nodes() { return nodes; },
    get links() { return links; },
    get alpha() { return alpha; },
    node: (slug) => byId.get(slug),
  };
}

// ---------- Dibujo e interacción ----------

const BIRTH_MS = 900; // duración de la animación con que aparece un nodo o una unión
const ease = (t) => 1 - (1 - t) ** 3;

// Tonos por carpeta de primer nivel (cada materia), separados por el ángulo áureo para que
// carpetas vecinas no queden con colores parecidos. Arrancan en turquesa para no confundirse
// con el violeta de la nota actual, y las notas sueltas (sin carpeta) van en gris.
const groupHue = (group, groups) => (groups.filter(Boolean).indexOf(group) * 137.508 + 185) % 360;
const groupFill = (group, groups, dark) =>
  group ? `hsl(${groupHue(group, groups)}, 45%, ${dark ? 66 : 50}%)` : dark ? "#77738a" : "#a7a2b6";

export function mountGraph(canvas, { onOpen }) {
  const ctx = canvas.getContext("2d");
  const sim = createSimulation();
  const view = { x: 0, y: 0, k: 1.4 }; // desplazamiento (px de pantalla) y zoom
  let focus = null;
  let groups = [];
  let hover = null;
  let follow = true; // la cámara sigue a la nota actual hasta que el usuario mueve la vista
  let frame = 0;
  let visible = false;
  let w = 0;
  let h = 0;

  // Los colores son variables con light-dark(): getPropertyValue devuelve ese texto sin
  // resolver, que el canvas no entiende. Un elemento sonda lo convierte en rgb().
  const probe = document.createElement("span");
  probe.hidden = true;
  canvas.after(probe);
  const color = (name) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  const css = (name) => getComputedStyle(canvas).getPropertyValue(name).trim();
  const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
  const toScreen = (n) => [n.x * view.k + view.x + w / 2, n.y * view.k + view.y + h / 2];
  const radius = (n) => (4 + Math.sqrt(n.degree) * 1.8) * Math.min(1.5, Math.max(0.7, view.k));
  const growth = (born, now) => ease(Math.min(1, Math.max(0, (now - born) / BIRTH_MS)));

  function resize() {
    const r = canvas.getBoundingClientRect();
    w = r.width;
    h = r.height;
    const dpr = devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
    wake();
  }

  function wake() {
    if (visible && !frame) frame = requestAnimationFrame(loop);
  }

  function loop() {
    frame = 0;
    const now = performance.now();
    const moving = sim.tick();
    let camera = false;
    const target = focus && sim.node(focus);
    if (follow && target) {
      const tx = -target.x * view.k;
      const ty = -target.y * view.k;
      view.x += (tx - view.x) * 0.1;
      view.y += (ty - view.y) * 0.1;
      camera = Math.abs(tx - view.x) + Math.abs(ty - view.y) > 0.5;
    }
    const animating = sim.nodes.some((n) => now - n.born < BIRTH_MS) || sim.links.some((l) => now - l.born < BIRTH_MS);
    draw(now);
    if (moving || camera || animating) wake();
  }

  function draw(now = performance.now()) {
    if (!w) return;
    ctx.clearRect(0, 0, w, h);
    const accent = color("--accent");
    const text = color("--text");
    const muted = color("--muted");
    const edge = color("--graph-edge");
    const bg = color("--bg");
    const font = css("--font-ui");

    if (!sim.nodes.length) {
      ctx.fillStyle = muted;
      ctx.font = `14px ${font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Abrí una nota: cada una que leas", w / 2, h / 2 - 10);
      ctx.fillText("se va a marcar acá.", w / 2, h / 2 + 10);
      return;
    }

    const lit = hover ?? (focus && sim.node(focus));
    const neighbors = new Set(lit ? [lit] : []);
    for (const l of sim.links) {
      if (l.source === lit) neighbors.add(l.target);
      if (l.target === lit) neighbors.add(l.source);
    }
    const dim = (n) => hover && !neighbors.has(n);

    // Uniones: una nueva se dibuja creciendo desde la nota recién abierta.
    for (const l of sim.links) {
      const g = growth(l.born, now);
      if (!g) continue;
      const fromNew = l.target.born > l.source.born;
      const [a, b] = fromNew ? [l.target, l.source] : [l.source, l.target];
      const [x1, y1] = toScreen(a);
      const [x2, y2] = toScreen(b);
      const on = lit && (l.source === lit || l.target === lit);
      ctx.strokeStyle = on || g < 1 ? accent : edge;
      ctx.globalAlpha = hover && !on ? 0.2 : on ? 0.75 : 1;
      ctx.lineWidth = on ? 1.6 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + (x2 - x1) * g, y1 + (y2 - y1) * g);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Nodos: uno nuevo aparece creciendo, con una onda que se expande.
    const isDark = dark();
    for (const n of sim.nodes) {
      const [x, y] = toScreen(n);
      const g = growth(n.born, now);
      const current = n.slug === focus;
      const r = radius(n) * (current ? 1.25 : 1) * g;
      if (g < 1) {
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 1 - g;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, radius(n) + 26 * g, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = dim(n) ? 0.3 : 1;
      if (current) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.16;
        ctx.beginPath();
        ctx.arc(x, y, r + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = current ? accent : groupFill(n.group, groups, isDark);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;

    // Etiquetas: con pocas notas, todas; con muchas, solo con zoom o cerca de la señalada.
    const all = sim.nodes.length <= 40 || view.k >= 1.2;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    for (const n of sim.nodes) {
      if (dim(n) || (!all && !neighbors.has(n))) continue;
      const [x, y] = toScreen(n);
      const strong = n.slug === focus || n === hover;
      ctx.globalAlpha = growth(n.born, now);
      ctx.font = `${strong ? 600 : 450} ${strong ? 12.5 : 11.5}px ${font}`;
      ctx.fillStyle = strong ? text : muted;
      const label = n.title.length > 30 ? `${n.title.slice(0, 29)}…` : n.title;
      // Contorno del color del fondo: la etiqueta se lee aunque pase una unión por detrás.
      ctx.strokeStyle = bg;
      ctx.lineWidth = 3;
      ctx.strokeText(label, x, y + radius(n) * (strong ? 1.25 : 1) + 5);
      ctx.fillText(label, x, y + radius(n) * (strong ? 1.25 : 1) + 5);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  }

  // Nodo bajo el puntero (en px de pantalla), con margen para que los chicos sean fáciles de tocar.
  function hit(px, py) {
    let best = null;
    let bestD = Infinity;
    for (const n of sim.nodes) {
      const [x, y] = toScreen(n);
      const d = Math.hypot(px - x, py - y);
      if (d < radius(n) + 7 && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  }

  let drag = null; // { node?, startX, startY, moved, viewX, viewY }
  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const redraw = () => {
    wake();
    if (!frame) draw();
  };

  canvas.addEventListener("pointerdown", (e) => {
    const [px, py] = local(e);
    const node = hit(px, py);
    canvas.setPointerCapture(e.pointerId);
    drag = { node, startX: px, startY: py, moved: false, viewX: view.x, viewY: view.y };
    if (node) Object.assign(node, { fixed: true, fx: node.x, fy: node.y });
  });
  canvas.addEventListener("pointermove", (e) => {
    const [px, py] = local(e);
    if (!drag) {
      const n = hit(px, py);
      if (n !== hover) {
        hover = n;
        canvas.style.cursor = n ? "pointer" : "grab";
        redraw();
      }
      return;
    }
    if (Math.hypot(px - drag.startX, py - drag.startY) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.node) {
      drag.node.fx = (px - view.x - w / 2) / view.k;
      drag.node.fy = (py - view.y - h / 2) / view.k;
      sim.reheat(0.25);
    } else {
      follow = false;
      canvas.style.cursor = "grabbing";
      view.x = drag.viewX + px - drag.startX;
      view.y = drag.viewY + py - drag.startY;
    }
    redraw();
  });
  const end = () => {
    if (!drag) return;
    if (drag.node) drag.node.fixed = false;
    if (drag.node && !drag.moved) onOpen(drag.node.slug);
    drag = null;
    canvas.style.cursor = hover ? "pointer" : "grab";
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => {
    if (drag || !hover) return;
    hover = null;
    redraw();
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = local(e);
    const k = Math.min(4, Math.max(0.2, view.k * Math.exp(-e.deltaY * 0.0015)));
    // Zoom alrededor del puntero: el punto bajo el mouse queda quieto.
    const cx = px - w / 2;
    const cy = py - h / 2;
    view.x = cx - ((cx - view.x) * k) / view.k;
    view.y = cy - ((cy - view.y) * k) / view.k;
    view.k = k;
    follow = false;
    redraw();
  }, { passive: false });
  canvas.addEventListener("dblclick", (e) => {
    const [px, py] = local(e);
    if (!hit(px, py)) api.fit();
  });

  new ResizeObserver(resize).observe(canvas);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => draw());

  const api = {
    // data: { nodes, links } de brainGraph. anchor: ver createSimulation.setData.
    // Con animate: false (al cargar la página) los nodos aparecen sin animación.
    setData(data, anchor, { animate = true } = {}) {
      sim.setData(data, { anchor, now: animate ? performance.now() : -Infinity });
      groups = [...new Set(data.nodes.map((n) => groupOf(n.slug)))].sort();
      redraw();
    },
    setFocus(slug) {
      focus = slug;
      follow = true;
      redraw();
    },
    setVisible(v) {
      visible = v;
      if (v) resize();
      else if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
    // Encuadra todos los nodos.
    fit() {
      const ns = sim.nodes;
      if (!ns.length || !w) return;
      follow = false;
      const xs = ns.map((n) => n.x);
      const ys = ns.map((n) => n.y);
      const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      view.k = Math.min(1.8, Math.max(0.2, Math.min((w - 80) / (maxX - minX || 1), (h - 80) / (maxY - minY || 1))));
      view.x = -((minX + maxX) / 2) * view.k;
      view.y = -((minY + maxY) / 2) * view.k;
      redraw();
    },
  };
  return api;
}
