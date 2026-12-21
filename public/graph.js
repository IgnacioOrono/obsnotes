// El "cerebro": grafo de notas al estilo de la vista de grafo de Obsidian, con el viaje del
// lector dibujado encima (en qué orden fue abriendo las notas).
// addStep y createSimulation no usan el DOM, así que se testean en node; mountGraph dibuja en
// un <canvas> y maneja el mouse.

// ---------- Viaje ----------

// Agrega una nota al viaje. Volver a la misma nota no cuenta como paso, y se guardan los
// últimos `max` pasos.
export function addStep(steps, slug, max = 60) {
  if (steps.at(-1) === slug) return steps;
  return [...steps, slug].slice(-max);
}

// ---------- Simulación de fuerzas ----------

const REPULSION = 3000; // empuje entre todo par de nodos
const LINK_LENGTH = 60; // largo de reposo de una arista
const LINK_STRENGTH = 0.05;
const GRAVITY = 0.005; // atracción suave hacia el centro, para que no se dispersen los sueltos
const DAMPING = 0.55; // cuánta velocidad se conserva en cada paso
const ALPHA_DECAY = 0.985; // la "temperatura" baja en cada paso hasta que el grafo se queda quieto
const ALPHA_MIN = 0.004;

// Hash estable del slug: la posición inicial de cada nota es siempre la misma, así el grafo
// no cambia de forma en cada recarga.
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
  const remembered = new Map(); // posiciones de nodos que salieron (vista local) por si vuelven
  let alpha = 1;

  function setData(data) {
    for (const n of nodes) remembered.set(n.slug, n);
    const next = new Map();
    for (const { slug, title } of data.nodes) {
      const prev = byId.get(slug) ?? remembered.get(slug);
      if (prev) {
        next.set(slug, Object.assign(prev, { title }));
        continue;
      }
      const a = hash(slug) * Math.PI * 2;
      const r = 40 + hash(`${slug}#r`) * 160;
      next.set(slug, { slug, title, group: groupOf(slug), x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, degree: 0 });
    }
    links = data.links
      .filter((l) => next.has(l.source) && next.has(l.target))
      .map((l) => ({ source: next.get(l.source), target: next.get(l.target) }));
    for (const n of next.values()) n.degree = 0;
    for (const l of links) {
      l.source.degree++;
      l.target.degree++;
    }
    // Una nota nueva arranca al lado de una vecina que ya tenía lugar, no en cualquier parte.
    for (const l of links) {
      for (const [a, b] of [[l.source, l.target], [l.target, l.source]]) {
        if (!byId.has(a.slug) && !remembered.has(a.slug) && (byId.has(b.slug) || remembered.has(b.slug))) {
          a.x = b.x + (hash(a.slug) - 0.5) * 30;
          a.y = b.y + (hash(`${a.slug}#y`) - 0.5) * 30;
        }
      }
    }
    const changed = next.size !== byId.size || [...next.keys()].some((k) => !byId.has(k));
    nodes = [...next.values()];
    byId = next;
    alpha = Math.max(alpha, changed ? 1 : 0.3);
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

// Vista local: la nota actual, sus vecinas y las notas del viaje, con las aristas entre ellas.
export function localSubgraph(data, focus, steps) {
  if (!focus) return data;
  const keep = new Set([focus, ...steps]);
  for (const l of data.links) {
    if (l.source === focus) keep.add(l.target);
    if (l.target === focus) keep.add(l.source);
  }
  return {
    nodes: data.nodes.filter((n) => keep.has(n.slug)),
    links: data.links.filter((l) => keep.has(l.source) && keep.has(l.target)),
  };
}

// ---------- Dibujo e interacción ----------

// Tonos por carpeta de primer nivel (cada materia), separados por el ángulo áureo para que
// carpetas vecinas no queden con colores parecidos. Arrancan en turquesa para no confundirse
// con el violeta de la nota actual, y las notas sueltas (sin carpeta) van en gris.
const groupHue = (group, groups) => (groups.filter(Boolean).indexOf(group) * 137.508 + 185) % 360;
const groupFill = (group, groups, dark) =>
  group ? `hsl(${groupHue(group, groups)}, 45%, ${dark ? 66 : 50}%)` : dark ? "#77738a" : "#a7a2b6";

export function mountGraph(canvas, { onOpen }) {
  const ctx = canvas.getContext("2d");
  const sim = createSimulation();
  const view = { x: 0, y: 0, k: 1.5 }; // desplazamiento (px de pantalla) y zoom
  let full = { nodes: [], links: [] };
  let mode = "global";
  let focus = null;
  let steps = [];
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
  const radius = (n) => 3.2 + Math.sqrt(n.degree) * 1.6;

  function applyData() {
    sim.setData(mode === "local" ? localSubgraph(full, focus, steps) : full);
    groups = [...new Set(full.nodes.map((n) => groupOf(n.slug)))].sort();
    wake();
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    w = r.width;
    h = r.height;
    const dpr = devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    wake();
  }

  function wake() {
    if (visible && !frame) frame = requestAnimationFrame(loop);
  }

  function loop() {
    frame = 0;
    const moving = sim.tick();
    let camera = false;
    const target = focus && sim.node(focus);
    if (follow && target) {
      const tx = -target.x * view.k;
      const ty = -target.y * view.k;
      view.x += (tx - view.x) * 0.12;
      view.y += (ty - view.y) * 0.12;
      camera = Math.abs(tx - view.x) + Math.abs(ty - view.y) > 0.5;
    }
    draw();
    if (moving || camera) wake();
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    const accent = color("--accent");
    const text = color("--text");
    const muted = color("--muted");
    const edge = color("--graph-edge");
    const bg = color("--bg");
    const font = css("--font-ui");
    const neighbors = new Set();
    const lit = hover ?? (focus && sim.node(focus));
    if (lit) {
      neighbors.add(lit);
      for (const l of sim.links) {
        if (l.source === lit) neighbors.add(l.target);
        if (l.target === lit) neighbors.add(l.source);
      }
    }
    const dim = (n) => hover && !neighbors.has(n);

    // Aristas
    ctx.lineWidth = 1;
    for (const l of sim.links) {
      const [x1, y1] = toScreen(l.source);
      const [x2, y2] = toScreen(l.target);
      const on = lit && (l.source === lit || l.target === lit);
      ctx.strokeStyle = on ? accent : edge;
      ctx.globalAlpha = hover && !on ? 0.25 : on ? 0.8 : 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Viaje: una flecha por cada paso, más opaca cuanto más reciente.
    const trail = steps.map((s) => sim.node(s)).filter(Boolean);
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1];
      const b = trail[i];
      if (a === b) continue;
      const [x1, y1] = toScreen(a);
      const [x2, y2] = toScreen(b);
      const age = (i + 1) / trail.length;
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.25 + 0.65 * age;
      ctx.lineWidth = 1.5 + 1.5 * age;
      // Curva hacia un costado, así ida y vuelta entre dos notas no se superponen.
      const mx = (x1 + x2) / 2 - (y2 - y1) * 0.18;
      const my = (y1 + y2) / 2 + (x2 - x1) * 0.18;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();
      // Punta de flecha al llegar, un poco antes del borde del nodo.
      const ang = Math.atan2(y2 - my, x2 - mx);
      const back = radius(b) * view.k + 3;
      const px = x2 - Math.cos(ang) * back;
      const py = y2 - Math.sin(ang) * back;
      const size = 5 + 2 * age;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - Math.cos(ang - 0.45) * size, py - Math.sin(ang - 0.45) * size);
      ctx.lineTo(px - Math.cos(ang + 0.45) * size, py - Math.sin(ang + 0.45) * size);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;

    // Nodos
    const lastStep = new Map(steps.map((s, i) => [s, i + 1]));
    const isDark = dark();
    for (const n of sim.nodes) {
      const [x, y] = toScreen(n);
      const r = radius(n) * Math.min(1.6, Math.max(0.7, view.k));
      const current = n.slug === focus;
      ctx.globalAlpha = dim(n) ? 0.3 : 1;
      if (current) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.18;
        ctx.beginPath();
        ctx.arc(x, y, r + 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = current ? accent : groupFill(n.group, groups, isDark);
      ctx.beginPath();
      ctx.arc(x, y, current ? r + 2 : r, 0, Math.PI * 2);
      ctx.fill();
      if (lastStep.has(n.slug) && !current) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }

    // Etiquetas: siempre para la nota actual, la señalada, sus vecinas y el viaje; el resto
    // solo con zoom.
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const n of sim.nodes) {
      const important = n.slug === focus || n === hover || (lit && neighbors.has(n)) || lastStep.has(n.slug);
      if (!important && view.k < 1.3) continue;
      if (dim(n)) continue;
      const [x, y] = toScreen(n);
      const r = radius(n) * Math.min(1.6, Math.max(0.7, view.k));
      const strong = n.slug === focus || n === hover;
      ctx.font = `${strong ? 650 : 500} ${strong ? 12.5 : 11}px ${font}`;
      ctx.fillStyle = strong ? text : muted;
      const label = n.title.length > 28 ? `${n.title.slice(0, 27)}…` : n.title;
      // Contorno del color del fondo: la etiqueta se lee aunque pase una arista por detrás.
      ctx.strokeStyle = bg;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.strokeText(label, x, y + r + 4);
      ctx.fillText(label, x, y + r + 4);
      ctx.lineWidth = 1;
      if (lastStep.has(n.slug)) { // número del último paso en que se visitó
        ctx.font = `700 9.5px ${font}`;
        ctx.fillStyle = accent;
        ctx.fillText(String(lastStep.get(n.slug)), x + r + 6, y - r - 8);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Nodo bajo el puntero (en px de pantalla), con un margen para que los chicos sean fáciles de tocar.
  function hit(px, py) {
    let best = null;
    let bestD = Infinity;
    for (const n of sim.nodes) {
      const [x, y] = toScreen(n);
      const d = Math.hypot(px - x, py - y);
      if (d < radius(n) * Math.max(1, view.k) + 6 && d < bestD) {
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
        wake();
        if (!frame) draw();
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
    wake();
    if (!frame) draw();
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
    draw();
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
    draw();
  }, { passive: false });
  canvas.addEventListener("dblclick", (e) => {
    const [px, py] = local(e);
    if (!hit(px, py)) api.fit();
  });

  new ResizeObserver(resize).observe(canvas);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => draw());

  const api = {
    setData(data) {
      full = data;
      applyData();
    },
    setFocus(slug, journey) {
      const refilter = mode === "local" && (slug !== focus || journey.length !== steps.length);
      focus = slug;
      steps = journey;
      follow = true;
      if (refilter) applyData();
      else wake();
      if (!frame) draw();
    },
    setMode(m) {
      mode = m;
      applyData();
      follow = true;
    },
    setVisible(v) {
      visible = v;
      if (v) {
        resize();
        wake();
      } else if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
    // Encuadra todos los nodos visibles.
    fit() {
      const ns = sim.nodes;
      if (!ns.length || !w) return;
      follow = false;
      const xs = ns.map((n) => n.x);
      const ys = ns.map((n) => n.y);
      const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      view.k = Math.min(2, Math.max(0.2, Math.min((w - 60) / (maxX - minX || 1), (h - 60) / (maxY - minY || 1))));
      view.x = -((minX + maxX) / 2) * view.k;
      view.y = -((minY + maxY) / 2) * view.k;
      draw();
    },
    center() {
      follow = true;
      wake();
    },
    groupColor: (group) => groupFill(group, groups, dark()),
    get groups() { return groups; },
  };
  return api;
}
