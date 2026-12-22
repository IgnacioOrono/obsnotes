import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSlug, normalizeAttachmentPath, extractLinks, countConnections, extractEmbeds, resolveLink, resolveAttachment, titleOf,
  codeLanguage, naturalCompare, linkIndex, noteDetails,
} from "../server/vault.js";

test("normalizeSlug limpia rutas y quita .md", () => {
  assert.equal(normalizeSlug("Carpeta/Mi Nota.md"), "Carpeta/Mi Nota");
  assert.equal(normalizeSlug("a\\b//c"), "a/b/c");
});

test("normalizeSlug rechaza path traversal y archivos ocultos", () => {
  for (const bad of ["../x", "a/../../x", ".git/config", "", "   "]) {
    assert.throws(() => normalizeSlug(bad), /inválido/, bad);
  }
});

test("extractLinks entiende alias y secciones", () => {
  assert.deepEqual(extractLinks("ver [[Uno]], [[Dos|alias]] y [[Tres#sección]]"), ["Uno", "Dos", "Tres"]);
});

test("resolveLink: ruta exacta y luego nombre de archivo, sin mayúsculas", () => {
  const slugs = ["Ideas/Proyecto", "Diario/Hoy"];
  assert.equal(resolveLink("ideas/proyecto", slugs), "Ideas/Proyecto");
  assert.equal(resolveLink("hoy", slugs), "Diario/Hoy");
  assert.equal(resolveLink("No existe", slugs), null);
});

test("titleOf usa el primer encabezado o el nombre", () => {
  assert.equal(titleOf("a/b", "texto\n# Título real\n"), "Título real");
  assert.equal(titleOf("a/b", "sin título"), "b");
});

test("las imágenes incrustadas no cuentan como enlaces a notas", () => {
  const md = "![[Pasted image 1.png]] ![[foto.JPG|300]] [[Nota]] ![[Otra nota]] [[plano.png]]";
  assert.deepEqual(extractLinks(md), ["Nota", "Otra nota"]);
  assert.deepEqual(extractEmbeds(md), ["Pasted image 1.png", "foto.JPG"]);
});

test("normalizeAttachmentPath solo acepta imágenes dentro del vault", () => {
  assert.equal(normalizeAttachmentPath("adjuntos\\Pasted image 1.png"), "adjuntos/Pasted image 1.png");
  for (const bad of ["../x.png", ".trash/x.png", "nota.md", "dibujo.svg", "x.png/../../y.png"]) {
    assert.throws(() => normalizeAttachmentPath(bad), /inválido/, bad);
  }
});

test("resolveAttachment encuentra la imagen por nombre en cualquier carpeta", () => {
  const files = ["adjuntos/Pasted image 1.png", "Fotos/gato.jpg"];
  assert.equal(resolveAttachment("pasted image 1.PNG", files), "adjuntos/Pasted image 1.png");
  assert.equal(resolveAttachment("Fotos/gato.jpg", files), "Fotos/gato.jpg");
  assert.equal(resolveAttachment("falta.png", files), null);
});

test("countConnections cuenta notas distintas unidas en cualquier dirección", () => {
  const notes = [
    { slug: "M/A", content: "[[B]] [[b]] [[M/B|otra vez]] [[C]] [[A]] [[Falta]] ![[foto.png]]" },
    { slug: "M/B", content: "vuelve a [[A]]" },
    { slug: "Sub/C", content: "nada" },
    { slug: "D", content: "sola" },
  ];
  assert.deepEqual(Object.fromEntries(countConnections(notes)), { "M/A": 2, "M/B": 1, "Sub/C": 1, D: 0 });
});

test("codeLanguage reconoce los archivos de código sin importar mayúsculas", () => {
  assert.equal(codeLanguage("Clases/4_30.PY"), "python");
  assert.equal(codeLanguage("horno.txt"), "text");
  assert.equal(codeLanguage("Práctica/Piratas.hs"), "haskell");
  assert.equal(codeLanguage("familia.pl"), "prolog");
  for (const w of ["naves.wlk", "tests.wtest", "juego.wpgm"]) assert.equal(codeLanguage(w), "wollok", w);
  for (const other of ["nota.md", "foto.png", "x.py.bak", "script.js"]) assert.equal(codeLanguage(other), null, other);
});

test("naturalCompare ordena los números por su valor", () => {
  assert.deepEqual(["10_01.py", "4_12.py", "9_17v2.py", "9_17.py"].sort(naturalCompare), ["4_12.py", "9_17.py", "9_17v2.py", "10_01.py"]);
});

test("noteDetails resuelve enlaces e imágenes y busca los backlinks", () => {
  const notes = [
    { slug: "M/A", title: "A", content: "[[B]] [[Falta]] ![[foto.png]] [[A]]" },
    { slug: "M/B", title: "B", content: "nada" },
    { slug: "M/C", title: "C", content: "[[M/B|alias]]" },
    { slug: "M/x.py", title: "x.py", content: "v = [[B]]", code: "python" },
  ];
  const index = linkIndex(notes);
  assert.deepEqual([...index.get("M/A")], ["M/B"]); // sin rotos ni a sí misma
  assert.deepEqual([...index.get("M/x.py")], []); // el código no tiene enlaces
  const a = noteDetails(notes[0], notes, ["adjuntos/foto.png"], index);
  assert.deepEqual(a.links, { B: "M/B", Falta: null, A: "M/A" });
  assert.deepEqual(a.embeds, { "foto.png": "adjuntos/foto.png" });
  assert.deepEqual(a.backlinks, []);
  assert.deepEqual(noteDetails(notes[1], notes, []).backlinks, [{ slug: "M/A", title: "A" }, { slug: "M/C", title: "C" }]);
  assert.deepEqual(noteDetails(notes[3], notes, []).links, {});
});
