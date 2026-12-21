import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

test("subir .md crea la nota y resuelve enlaces y backlinks", async (t) => {
  const { req, upload } = await startApp(t);
  const up = await upload({ "Inicio.md": "# Inicio\nVer [[Otra]] y [[Falta]]", "Otra.md": "# Otra" }, "Wiki");
  assert.equal(up.status, 201);
  assert.deepEqual(up.body.saved.map((s) => s.slug), ["Wiki/Inicio", "Wiki/Otra"]);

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

test("subir el mismo contenido no reescribe la nota", async (t) => {
  const { upload } = await startApp(t);
  await upload({ "A.md": "# A" });
  assert.equal((await upload({ "A.md": "# A" })).body.saved[0].unchanged, true);
  assert.equal((await upload({ "A.md": "# A v2" })).body.saved[0].replaced, true);
});

test("rechaza archivos que no son .md y rutas peligrosas", async (t) => {
  const { req, upload } = await startApp(t);
  assert.equal((await upload({ "x.txt": "hola" })).status, 400);
  assert.equal((await req("GET", "/api/note?slug=../../etc/passwd")).status, 400);
});

test("ya no hay propuestas, historial ni edición", async (t) => {
  const { req } = await startApp(t);
  for (const url of ["/api/proposals", "/api/history?slug=A"]) assert.equal((await req("GET", url)).status, 404, url);
  assert.equal((await req("POST", "/api/proposals", { slug: "A", content: "x" })).status, 404);
});

test("subir imágenes: se guardan en adjuntos/, se sirven y se resuelven por nombre", async (t) => {
  const { req, upload, base } = await startApp(t);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const up = await upload({ "Pasted image 1.png": png, "Nota.md": "# Nota\n![[pasted image 1.PNG|200]] ![[falta.png]]" });
  assert.equal(up.status, 201);
  assert.deepEqual(up.body.saved.map((s) => s.kind), ["attachment", "note"]);
  assert.equal(up.body.saved[0].path, "adjuntos/Pasted image 1.png");

  const note = await req("GET", "/api/note?slug=Nota");
  assert.deepEqual(note.body.embeds, { "pasted image 1.PNG": "adjuntos/Pasted image 1.png", "falta.png": null });
  assert.deepEqual(note.body.links, {});

  const img = await fetch(`${base}/files/adjuntos/Pasted%20image%201.png`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await img.arrayBuffer()), png);

  assert.equal((await upload({ "Pasted image 1.png": png })).body.saved[0].unchanged, true);
});

test("/files no sirve notas, archivos ocultos ni rutas fuera del vault", async (t) => {
  const { upload, base } = await startApp(t);
  await upload({ "Nota.md": "secreto" });
  for (const url of ["/files/Nota.md", "/files/.trash/x.png", "/files/..%2F..%2Fetc%2Fpasswd.png", "/files/no-existe.png"]) {
    const res = await fetch(base + url);
    assert.ok([400, 404].includes(res.status), `${url} -> ${res.status}`);
  }
});

test("subir una carpeta conserva la estructura con el nombre elegido", async (t) => {
  const { req, base } = await startApp(t);
  const form = new FormData();
  const files = [["Clase 1.md", "# Clase 1\n![[diagrama.png]]"], ["Pipes.md", "# Pipes"], ["diagrama.png", new Uint8Array([1, 2])]];
  for (const [name, content] of files) form.append("files", new Blob([content]), name);
  form.append("paths", JSON.stringify(["Sistemas Operativos/Clase 1.md", "Sistemas Operativos/Unidad 2/Pipes.md", "Sistemas Operativos/adjuntos/diagrama.png"]));
  const up = await req("POST", "/api/upload", form);
  assert.equal(up.status, 201);
  assert.deepEqual(up.body.saved.map((s) => s.slug ?? s.path), [
    "Sistemas Operativos/Clase 1", "Sistemas Operativos/Unidad 2/Pipes", "Sistemas Operativos/adjuntos/diagrama.png",
  ]);
  const notes = await req("GET", "/api/notes");
  assert.deepEqual(notes.body.map((n) => n.slug), ["Sistemas Operativos/Clase 1", "Sistemas Operativos/Unidad 2/Pipes"]);
  const note = await req("GET", "/api/note?slug=Sistemas Operativos/Clase 1");
  assert.equal(note.body.embeds["diagrama.png"], "Sistemas Operativos/adjuntos/diagrama.png");
  assert.equal((await fetch(`${base}/files/Sistemas%20Operativos/adjuntos/diagrama.png`)).status, 200);

  const bad = new FormData();
  bad.append("files", new Blob(["x"]), "x.md");
  bad.append("paths", JSON.stringify(["../fuera.md"]));
  assert.equal((await req("POST", "/api/upload", bad)).status, 400);
});
