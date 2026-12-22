// Resaltado de sintaxis de Python. No usa el DOM (se testea en node) ni ejecuta nada: separa el
// texto en piezas con una expresión regular y envuelve cada una en <span class="tok-…">, con todo
// el texto escapado. Es un resaltador visual, no un analizador: alcanza con que acierte en el
// código común de los apuntes.

const KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else",
  "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not",
  "or", "pass", "raise", "return", "try", "while", "with", "yield", "match", "case",
]);
const CONSTANTS = new Set(["True", "False", "None", "self"]);
const BUILTINS = new Set([
  "abs", "all", "any", "bool", "chr", "dict", "divmod", "enumerate", "filter", "float", "format", "input",
  "int", "isinstance", "len", "list", "map", "max", "min", "next", "open", "ord", "pow", "print", "range",
  "reversed", "round", "set", "sorted", "str", "sum", "tuple", "type", "zip",
]);

// En orden: comentario, cadena (con prefijo r/b/f/u, triple o simple), número, decorador,
// nombre, operador. Lo que no coincide (espacios, comas…) queda como texto común.
const TOKEN = new RegExp([
  /(?<comment>#[^\n]*)/,
  /(?<string>(?:[rRbBuUfF]{1,2})?(?:'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|'(?:\\.|[^'\\\n])*(?:'|(?=\n)|$)|"(?:\\.|[^"\\\n])*(?:"|(?=\n)|$)))/,
  /(?<number>\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?j?)|\B\.\d+(?:[eE][+-]?\d+)?)/,
  /(?<decorator>@[A-Za-z_]\w*)/,
  /(?<name>[A-Za-z_À-ÿ][\wÀ-ÿ]*)/,
  /(?<op>\*\*=?|\/\/=?|[-+*\/%<>=!]=|->|[-+*\/%<>=&|^~])/,
].map((r) => r.source).join("|"), "g");

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Piezas [{ type, text }] que, unidas, dan exactamente el texto original. type null = texto común.
export function tokenizePython(src) {
  const out = [];
  let last = 0;
  let prev = null; // última palabra clave vista, para reconocer el nombre después de def/class
  for (const m of src.matchAll(TOKEN)) {
    if (m.index > last) out.push({ type: null, text: src.slice(last, m.index) });
    const [kind, text] = Object.entries(m.groups).find(([, v]) => v !== undefined);
    let type = kind;
    if (kind === "name") {
      if (prev === "def" || prev === "class") type = "def";
      else if (KEYWORDS.has(text)) type = "keyword";
      else if (CONSTANTS.has(text)) type = "constant";
      else if (BUILTINS.has(text)) type = "builtin";
      else if (/^\s*\(/.test(src.slice(m.index + text.length))) type = "call";
      else type = null;
      prev = KEYWORDS.has(text) ? text : null;
    } else {
      prev = null;
    }
    out.push({ type, text });
    last = m.index + text.length;
  }
  if (last < src.length) out.push({ type: null, text: src.slice(last) });
  return out;
}

// Lenguajes que se resaltan; con cualquier otro, highlightCode solo escapa el texto.
const LANGS = { python: "python", py: "python" };
export const canHighlight = (lang) => Boolean(LANGS[String(lang ?? "").toLowerCase()]);

// HTML resaltado. Con lines: true cada línea va en su <span class="line"> (para numerarlas con
// CSS); una pieza que ocupa varias líneas, como una cadena triple, se corta en cada salto.
export function highlightCode(src, lang, { lines = false } = {}) {
  const text = src.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const span = (type, s) => (type && s ? `<span class="tok-${type}">${esc(s)}</span>` : esc(s));
  const tokens = canHighlight(lang) ? tokenizePython(text) : [{ type: null, text }];
  if (!lines) return tokens.map((t) => span(t.type, t.text)).join("");
  const rows = [[]];
  for (const t of tokens) {
    t.text.split("\n").forEach((part, i) => {
      if (i > 0) rows.push([]);
      rows[rows.length - 1].push(span(t.type, part));
    });
  }
  return rows.map((r) => `<span class="line">${r.join("")}</span>`).join("\n");
}

export const highlightPython = (src, opts) => highlightCode(src, "python", opts);
