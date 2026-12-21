import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSlug, normalizeAttachmentPath, extractLinks, countConnections, extractEmbeds, resolveLink, resolveAttachment, titleOf,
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
