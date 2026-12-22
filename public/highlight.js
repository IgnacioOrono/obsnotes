// Resaltado de sintaxis para Python, Haskell, Prolog, Wollok y C. No usa el DOM (se testea en node)
// ni ejecuta nada: una expresión regular por lenguaje separa el texto en piezas y cada una va en un
// <span class="tok-…">, con todo el texto escapado. Es un resaltador visual, no un analizador:
// alcanza con que acierte en el código común de los apuntes.

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

// Piezas que comparten casi todos los lenguajes.
const DQ = String.raw`"(?:\\.|[^"\\\n])*(?:"|(?=\n)|$)`; // "cadena", sin cruzar líneas
const SQ = String.raw`'(?:\\.|[^'\\\n])*(?:'|(?=\n)|$)`; // 'cadena'
const NUMBER = String.raw`\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?j?)|\B\.\d+(?:[eE][+-]?\d+)?`;
const OP = String.raw`\*\*=?|\/\/=?|::|->|<-|=>|:-|\\=|[-+*\/%<>=!]=|&&|\|\||[-+*\/%<>=&|^~!.$]`;

// Cada lenguaje: comment y string (fuentes de regex), name (identificadores), y conjuntos de
// palabras. defAfter: palabras tras las que viene un nombre que se está definiendo (def, class…).
const LANGS = {
  python: {
    comment: String.raw`#[^\n]*`,
    string: String.raw`(?:[rRbBuUfF]{1,2})?(?:'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|${SQ}|${DQ})`,
    decorator: String.raw`@[A-Za-z_]\w*`,
    name: String.raw`[A-Za-z_À-ÿ][\wÀ-ÿ]*`,
    keywords: words(`and as assert async await break class continue def del elif else except finally for
      from global if import in is lambda nonlocal not or pass raise return try while with yield match case`),
    constants: words("True False None self"),
    builtins: words(`abs all any bool chr dict divmod enumerate filter float format input int isinstance len
      list map max min next open ord pow print range reversed round set sorted str sum tuple type zip`),
    defAfter: words("def class"),
  },
  haskell: {
    // "--" abre un comentario salvo que sea parte de un operador como -->; en los apuntes los {- -}
    // no se anidan, así que alcanza con cerrar en el primer -}.
    comment: String.raw`--+(?![!#$%&*+.\/<=>?@\\^|~:])[^\n]*|\{-[\s\S]*?(?:-\}|$)`,
    string: String.raw`${DQ}|'(?:\\.|[^'\\\n])'`,
    name: String.raw`[A-Za-z_À-ÿ][\wÀ-ÿ']*`,
    keywords: words("module import qualified as hiding where let in case of if then else data type newtype class instance deriving do"),
    constants: words("True False Nothing Just otherwise"),
    builtins: words(`map filter foldl foldr foldl1 foldr1 sum product length head tail last init null elem
      notElem take drop reverse concat concatMap zip zipWith unzip lookup fst snd show read words unwords lines
      unlines max min maximum minimum abs mod div even odd not and or any all flip id const fromIntegral
      replicate splitAt span takeWhile dropWhile iterate repeat cycle error print putStrLn subtract`),
    upperIsType: true,
    lineStartDef: true, // en Haskell lo que empieza en la columna 0 es una definición o su tipo
  },
  prolog: {
    comment: String.raw`%[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`,
    string: `${DQ}|${SQ}`,
    name: String.raw`[A-Za-z_][\w]*`,
    keywords: words("is not fail true false findall forall between member length sumlist sum_list nth0 nth1 append"),
    constants: words(""),
    builtins: words(""),
    upperIsVariable: true, // las variables empiezan con mayúscula o _
  },
  wollok: {
    comment: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`,
    string: `${DQ}|${SQ}`,
    name: String.raw`[A-Za-z_À-ÿ][\wÀ-ÿ]*`,
    keywords: words(`object class method var const property inherits override return if else new import
      program describe test fixture try catch then always throw mixed with and or not`),
    constants: words("true false null self super"),
    builtins: words("assert game keyboard console"),
    upperIsType: true,
    defAfter: words("method object class"),
  },
  c: {
    comment: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`,
    string: `${DQ}|${SQ}`,
    decorator: String.raw`#\s*[a-z]+`, // #include, #define…
    name: String.raw`[A-Za-z_]\w*`,
    keywords: words(`auto break case char const continue default do double else enum extern float for goto if
      int long register return short signed sizeof static struct switch typedef union unsigned void volatile while`),
    constants: words("NULL true false"),
    builtins: words(`printf scanf fprintf sprintf malloc free exit fork wait waitpid execl execlp execv
      execvp pipe read write close open kill signal alarm sleep getpid getppid memset strcpy strlen`),
  },
};

const ALIASES = { python: "python", py: "python", haskell: "haskell", hs: "haskell", prolog: "prolog", pl: "prolog",
  wollok: "wollok", wlk: "wollok", wtest: "wollok", wpgm: "wollok", c: "c", h: "c" };
const langOf = (lang) => ALIASES[String(lang ?? "").toLowerCase()];
export const canHighlight = (lang) => Boolean(langOf(lang));

// La expresión de cada lenguaje se arma una sola vez, en el orden en que tienen prioridad las piezas.
const REGEX = {};
function regexFor(name) {
  const l = LANGS[name];
  return REGEX[name] ??= new RegExp([
    `(?<comment>${l.comment})`,
    `(?<string>${l.string})`,
    `(?<number>${NUMBER})`,
    ...(l.decorator ? [`(?<decorator>${l.decorator})`] : []),
    `(?<name>${l.name})`,
    `(?<op>${OP})`,
  ].join("|"), "g");
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Piezas [{ type, text }] que, unidas, dan exactamente el texto original. type null = texto común.
export function tokenize(src, lang = "python") {
  const name = langOf(lang) ?? "python";
  const l = LANGS[name];
  const out = [];
  let last = 0;
  let prev = null; // última palabra clave vista, para reconocer el nombre después de def/class/method
  for (const m of src.matchAll(regexFor(name))) {
    if (m.index > last) out.push({ type: null, text: src.slice(last, m.index) });
    const [kind, text] = Object.entries(m.groups).find(([, v]) => v !== undefined);
    let type = kind;
    if (kind === "name") {
      const atLineStart = m.index === 0 || src[m.index - 1] === "\n";
      if (l.defAfter?.has(prev)) type = "def";
      else if (l.keywords.has(text)) type = "keyword";
      else if (l.constants.has(text)) type = "constant";
      else if (l.upperIsVariable && /^[A-Z_]/.test(text)) type = "variable";
      else if (l.upperIsType && /^[A-Z]/.test(text)) type = "type";
      else if (l.lineStartDef && atLineStart) type = "def";
      else if (l.builtins.has(text)) type = "builtin";
      else if (/^\s*\(/.test(src.slice(m.index + text.length))) type = "call";
      else type = null;
      prev = l.keywords.has(text) ? text : null;
    } else {
      prev = null;
    }
    out.push({ type, text });
    last = m.index + text.length;
  }
  if (last < src.length) out.push({ type: null, text: src.slice(last) });
  return out;
}
export const tokenizePython = (src) => tokenize(src, "python");

// HTML resaltado. Con lines: true cada línea va en su <span class="line"> (para numerarlas con
// CSS); una pieza que ocupa varias líneas, como una cadena triple, se corta en cada salto.
// Con un lenguaje que no se resalta (texto plano) solo se escapa.
export function highlightCode(src, lang, { lines = false } = {}) {
  const text = src.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const span = (type, s) => (type && s ? `<span class="tok-${type}">${esc(s)}</span>` : esc(s));
  const tokens = canHighlight(lang) ? tokenize(text, lang) : [{ type: null, text }];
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
