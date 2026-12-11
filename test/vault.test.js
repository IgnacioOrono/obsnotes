import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSlug, extractLinks, resolveLink, titleOf } from "../server/vault.js";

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
