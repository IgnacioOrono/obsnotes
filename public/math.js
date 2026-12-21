// Fórmulas LaTeX como en Obsidian: $$…$$ en bloque (puede ocupar varias líneas) y $…$ en línea.
// No depende de KaTeX ni del DOM: `render(tex, displayMode)` devuelve el HTML, así los tests usan
// el mismo código que el navegador.

// $$ al comienzo de la línea, hasta el $$ que cierra seguido solo de espacios y fin de línea.
const BLOCK_RE = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/;
// $$…$$ dentro de un párrafo: también se muestra centrado, como en Obsidian.
const INLINE_DISPLAY_RE = /^\$\$(?!\$)([\s\S]+?)\$\$/;
// $…$ sin espacio después del primero ni antes del último, y sin dígito después del cierre,
// para que "cuesta $5 y $10" no se tome como fórmula. \$ dentro de la fórmula no la cierra.
// Puede terminar en un carácter escapado, como en $\{a\}$.
const INLINE_RE = /^\$(?=[^\s$])((?:\\[\s\S]|[^\\$\n])*?(?:\\[^\s$]|[^\s\\]))\$(?!\d)/;

// Comandos que Obsidian acepta (usa MathJax) y KaTeX no trae. \displaylines{a \\ b} apila líneas
// centradas, igual que gathered. Se pasa una copia a cada llamada porque KaTeX modifica el objeto.
export const KATEX_MACROS = {
  "\\displaylines": "\\begin{gathered}#1\\end{gathered}",
};

export function mathExtensions(render) {
  return [{
    name: "mathBlock",
    level: "block",
    start: (src) => src.match(/^ {0,3}\$\$/m)?.index,
    tokenizer(src) {
      const m = BLOCK_RE.exec(src);
      if (m && m[1].trim()) return { type: "mathBlock", raw: m[0], text: m[1].trim() };
    },
    renderer: ({ text }) => `<div class="math-block">${render(text, true)}</div>\n`,
  }, {
    name: "math",
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenizer(src) {
      const d = INLINE_DISPLAY_RE.exec(src);
      if (d && d[1].trim()) return { type: "math", raw: d[0], text: d[1].trim(), display: true };
      const m = INLINE_RE.exec(src);
      if (m) return { type: "math", raw: m[0], text: m[1], display: false };
    },
    renderer: ({ text, display }) => render(text, display),
  }];
}
