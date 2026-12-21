import test from "node:test";
import assert from "node:assert/strict";
import { Marked } from "marked";
import katex from "katex";
import { KATEX_MACROS, mathExtensions } from "../public/math.js";

// Renderizador que deja ver qué se tomó como fórmula y en qué modo.
const md = new Marked({ extensions: mathExtensions((tex, display) => `<M${display ? " d" : ""}>${tex}</M>`) });
const html = (src) => md.parse(src);

test("$$ en bloque, en una o varias líneas y con líneas en blanco", () => {
  assert.match(html("$$x^2$$"), /<div class="math-block"><M d>x\^2<\/M><\/div>/);
  assert.match(html("$$\n\\int_0^1 f\\,dx\n\\\\\n\na = b\n$$\n\nDespués"), /<M d>\\int_0\^1 f\\,dx\n\\\\\n\na = b<\/M>[\s\S]*<p>Después<\/p>/);
  assert.match(html("Antes\n$$\na+b\n$$"), /<p>Antes<\/p>\n<div class="math-block"><M d>a\+b<\/M>/);
});

test("$$ dentro de un párrafo se muestra en modo bloque", () => {
  assert.match(html("La suma $$a+b$$ es conmutativa"), /<p>La suma <M d>a\+b<\/M> es conmutativa<\/p>/);
});

test("$…$ en línea sin que markdown toque su contenido", () => {
  assert.match(html("Si $a_1 * b_2 * c$ y $[[x]]$"), /<M>a_1 \* b_2 \* c<\/M> y <M>\[\[x\]\]<\/M>/);
  assert.match(html("Precio $\\$5$ fijo"), /<M>\\\$5<\/M>/);
  assert.match(html("Si $P(X) = \\{X\\}$."), /<M>P\(X\) = \\\{X\\\}<\/M>\./);
  assert.match(html("$A - \\{\\varepsilon\\}$ y $b$"), /<M>A - \\\{\\varepsilon\\\}<\/M> y <M>b<\/M>/);
});

test("no confunde montos, dólares escapados ni código con fórmulas", () => {
  assert.doesNotMatch(html("cuesta $5 y $10"), /<M/);
  assert.doesNotMatch(html("de $ 3 a $ 4"), /<M/);
  assert.doesNotMatch(html("\\$x\\$"), /<M/);
  assert.doesNotMatch(html("`$x$`\n\n```\n$$y$$\n```"), /<M/);
});

test("con KaTeX real genera MathML y marca los errores sin lanzar", () => {
  const real = new Marked({ extensions: mathExtensions((tex, displayMode) =>
    katex.renderToString(tex, { displayMode, throwOnError: false })) });
  const out = real.parse("$$\\frac{a}{b}$$\n\n$\\frac{1}{$ y $x$");
  assert.match(out, /class="katex-display"/);
  assert.match(out, /<math/);
  assert.match(out, /class="katex-error"/);
});

test("\\displaylines de Obsidian funciona con KaTeX", () => {
  const render = (tex) => katex.renderToString(tex, { displayMode: true, throwOnError: true, macros: { ...KATEX_MACROS } });
  assert.throws(() => katex.renderToString("\\displaylines{a \\\\ b}", { throwOnError: true }));
  assert.match(render("\\displaylines{\nE \\to T \\\\\nT \\to F \\newline\nF \\to id\n}"), /class="katex-display"/);
});
