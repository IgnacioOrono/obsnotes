import test from "node:test";
import assert from "node:assert/strict";
import { fold, plainText, searchNotes } from "../server/search.js";

const notes = [
  { slug: "Análisis/Límite", title: "Límite", content: "# Límite\nDefinición $\\varepsilon$–$\\delta$. Ver [[Derivada|la derivada]]." },
  { slug: "Análisis/Derivada", title: "Derivada", content: "# Derivada\n$$f'(x) = \\lim_{h\\to0}$$\nUsa el **límite** de un cociente. Otro límite más." },
  { slug: "Física/Energía", title: "Energía", content: "# Energía\n> [!note] Ojo\n> La energía cinética depende de la velocidad." },
];
const hl = (r) => r.highlights.map(([a, b]) => r.snippet.slice(a, b));

test("fold quita tildes y mayúsculas sin cambiar el largo", () => {
  assert.equal(fold("Límite ÉNFASIS ñandú"), "limite enfasis nandu");
  assert.equal(fold("Límite").length, "Límite".length);
});

test("plainText deja el texto visible, sin marcas de markdown", () => {
  assert.equal(plainText(notes[0].content), "Límite Definición \\varepsilon–\\delta. Ver la derivada.");
  assert.equal(plainText(notes[2].content), "Energía Ojo La energía cinética depende de la velocidad.");
});

test("busca sin importar tildes ni mayúsculas, y primero las que coinciden en el título", () => {
  const r = searchNotes(notes, "LIMITE");
  assert.deepEqual(r.map((x) => x.slug), ["Análisis/Límite", "Análisis/Derivada"]);
  assert.deepEqual(hl(r[1]), ["límite", "límite"]);
  assert.ok(!r[1].snippet.includes("**"));
  assert.ok(r[0].snippet.startsWith("Definición"), "el título no se repite en el fragmento");
});

test("varias palabras: tienen que estar todas, en cualquier orden", () => {
  assert.deepEqual(searchNotes(notes, "velocidad energia").map((x) => x.slug), ["Física/Energía"]);
  assert.deepEqual(searchNotes(notes, "velocidad derivada"), []);
  assert.deepEqual(searchNotes(notes, "   "), []);
});

test("el fragmento se centra en la coincidencia y se corta en palabras", () => {
  const long = { slug: "L", title: "Larga", content: `${"relleno ".repeat(60)}aguja ${"más ".repeat(60)}` };
  const [r] = searchNotes([long], "aguja");
  assert.ok(r.snippet.startsWith("… relleno") && r.snippet.endsWith("más …"), r.snippet);
  assert.deepEqual(hl(r), ["aguja"]);
});

test("si solo coincide el título, el fragmento es el comienzo de la nota, entero si es corto", () => {
  const [r] = searchNotes([{ slug: "I", title: "Integral", content: "# Integral\nTeorema: $F(b)-F(a)$." }], "integral");
  assert.equal(r.snippet, "Teorema: F(b)-F(a).");
  assert.deepEqual(r.highlights, []);
});
