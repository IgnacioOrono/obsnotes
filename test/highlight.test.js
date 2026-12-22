import test from "node:test";
import assert from "node:assert/strict";
import { tokenizePython, highlightPython, highlightCode, canHighlight } from "../public/highlight.js";

// Solo las piezas con tipo, como "tipo:texto", para comparar fácil.
const kinds = (src) => tokenizePython(src).filter((t) => t.type).map((t) => `${t.type}:${t.text}`);

test("las piezas unidas dan exactamente el texto original", () => {
  const src = "def f(x):\n    '''doc\n    larga'''\n    return x**2 # cuadrado\n\nprint(f(3), 'ok', \"a\\\"b\")\n";
  assert.equal(tokenizePython(src).map((t) => t.text).join(""), src);
});

test("palabras clave, constantes, funciones propias, llamadas y builtins", () => {
  assert.deepEqual(kinds("def suma(a, b):\n    return None"), ["keyword:def", "def:suma", "keyword:return", "constant:None"]);
  assert.deepEqual(kinds("class Tpila:"), ["keyword:class", "def:Tpila"]);
  assert.deepEqual(kinds("x = calcular(len(v))"), ["op:=", "call:calcular", "builtin:len"]);
  assert.deepEqual(kinds("match op:\n    case 'A'|'a':"), ["keyword:match", "keyword:case", "string:'A'", "op:|", "string:'a'"]);
});

test("comentarios y cadenas no resaltan lo de adentro", () => {
  assert.deepEqual(kinds("# def if while"), ["comment:# def if while"]);
  assert.deepEqual(kinds("s = 'if # no es comentario'"), ["op:=", "string:'if # no es comentario'"]);
  assert.deepEqual(kinds("f'{x}' + r\"\\d\""), ["string:f'{x}'", "op:+", 'string:r"\\d"']);
  assert.deepEqual(kinds("'''uno\n# dos\ntres'''"), ["string:'''uno\n# dos\ntres'''"]);
});

test("números, y nombres con números o tildes no se parten", () => {
  assert.deepEqual(kinds("a = 3.5e2 + 0x1F + .5 + 10j"), ["op:=", "number:3.5e2", "op:+", "number:0x1F", "op:+", "number:.5", "op:+", "number:10j"]);
  assert.deepEqual(kinds("v2 = año1"), ["op:="]);
});

test("una cadena sin cerrar no se come el resto del archivo", () => {
  assert.deepEqual(kinds("s = 'abierta\nprint(1)"), ["op:=", "string:'abierta", "builtin:print", "number:1"]);
});

test("el HTML escapa todo y numera las líneas cortando las piezas largas", () => {
  assert.equal(highlightPython("x = '<b>' # <i>"),
    "x <span class=\"tok-op\">=</span> <span class=\"tok-string\">&#39;&lt;b&gt;&#39;</span> <span class=\"tok-comment\"># &lt;i&gt;</span>");
  assert.equal(highlightPython('"""a\nb"""\npass\n', { lines: true }),
    '<span class="line"><span class="tok-string">&quot;&quot;&quot;a</span></span>\n' +
    '<span class="line"><span class="tok-string">b&quot;&quot;&quot;</span></span>\n' +
    '<span class="line"><span class="tok-keyword">pass</span></span>');
  assert.equal(highlightPython("a\r\n\r\nb", { lines: true }), '<span class="line">a</span>\n<span class="line"></span>\n<span class="line">b</span>');
});

test("otros lenguajes solo se escapan, también con líneas numeradas", () => {
  assert.equal(highlightCode("if <x>", "text"), "if &lt;x&gt;");
  assert.equal(highlightCode("1;2\n3;4\n", "text", { lines: true }), '<span class="line">1;2</span>\n<span class="line">3;4</span>');
  assert.equal(highlightCode("def f", "PY"), highlightPython("def f"));
  assert.equal(canHighlight("python"), true);
  assert.equal(canHighlight("c"), false);
  assert.equal(canHighlight(undefined), false);
});
