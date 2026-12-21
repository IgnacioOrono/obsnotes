import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

test("lee las notas del vault con enlaces, backlinks y conexiones", async (t) => {
  const { req, write } = await startApp(t);
  await write({ "Wiki/Inicio.md": "# Inicio\nVer [[Otra]] y [[Falta]]", "Wiki/Otra.md": "# Otra", ".obsidian/x.md": "oculta" });

  const note = await req("GET", "/api/note?slug=Wiki/Inicio");
  assert.equal(note.body.title, "Inicio");
  assert.deepEqual(note.body.links, { Otra: "Wiki/Otra", Falta: null });

  const otra = await req("GET", "/api/note?slug=Wiki/Otra");
  assert.deepEqual(otra.body.backlinks.map((b) => b.slug), ["Wiki/Inicio"]);
  assert.equal((await req("GET", "/api/note?slug=Wiki/Nada")).status, 404);
  const list = await req("GET", "/api/notes");
  assert.deepEqual(list.body, [
    { slug: "Wiki/Inicio", title: "Inicio", connections: 1 },
    { slug: "Wiki/Otra", title: "Otra", connections: 1 },
  ]);
});

test("los cambios en el vault se ven sin reiniciar", async (t) => {
  const { req, write } = await startApp(t);
  assert.deepEqual((await req("GET", "/api/notes")).body, []);
  await write({ "A.md": "# A" });
  assert.equal((await req("GET", "/api/note?slug=A")).body.content, "# A");
});

test("rechaza rutas peligrosas", async (t) => {
  const { req } = await startApp(t);
  assert.equal((await req("GET", "/api/note?slug=../../etc/passwd")).status, 400);
});

test("solo se puede leer: no hay subida, propuestas, historial ni edición", async (t) => {
  const { req } = await startApp(t);
  for (const url of ["/api/proposals", "/api/history?slug=A"]) assert.equal((await req("GET", url)).status, 404, url);
  for (const url of ["/api/upload", "/api/proposals"]) assert.equal((await req("POST", url, {})).status, 404, url);
});

test("imágenes: se sirven y se resuelven por nombre en cualquier carpeta", async (t) => {
  const { req, write, base } = await startApp(t);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  await write({
    "Materia/adjuntos/Pasted image 1.png": png,
    "Materia/Nota.md": "# Nota\n![[pasted image 1.PNG|200]] ![[falta.png]]",
  });

  const note = await req("GET", "/api/note?slug=Materia/Nota");
  assert.deepEqual(note.body.embeds, { "pasted image 1.PNG": "Materia/adjuntos/Pasted image 1.png", "falta.png": null });
  assert.deepEqual(note.body.links, {});

  const img = await fetch(`${base}/files/Materia/adjuntos/Pasted%20image%201.png`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await img.arrayBuffer()), png);
});

test("/files no sirve notas, archivos ocultos ni rutas fuera del vault", async (t) => {
  const { write, base } = await startApp(t);
  await write({ "Nota.md": "secreto", ".trash/x.png": new Uint8Array([1]) });
  for (const url of ["/files/Nota.md", "/files/.trash/x.png", "/files/..%2F..%2Fetc%2Fpasswd.png", "/files/no-existe.png"]) {
    const res = await fetch(base + url);
    assert.ok([400, 404].includes(res.status), `${url} -> ${res.status}`);
  }
});
