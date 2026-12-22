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

test("los .py se leen como código: tal cual, sin enlaces y en orden natural", async (t) => {
  const { req, write } = await startApp(t);
  const py = "# comentario, no título\nm = [[1, 2]]  # parece un [[enlace]]\nprint(m)\n";
  await write({
    "AyED/Clases/10_01.py": py,
    "AyED/Clases/4_12.PY": "x = 1",
    "AyED/datos.txt": "1;2;3",
    "AyED/Índice.md": "# Índice\n[[10_01.py]]",
    "AyED/script.sh": "rm -rf /",
  });
  const list = (await req("GET", "/api/notes")).body;
  assert.deepEqual(list.map((n) => n.slug), ["AyED/Clases/4_12.PY", "AyED/Clases/10_01.py", "AyED/datos.txt", "AyED/Índice"]);
  const note = (await req("GET", "/api/note?slug=AyED/Clases/10_01.py")).body;
  assert.deepEqual(
    { title: note.title, code: note.code, content: note.content, links: note.links, embeds: note.embeds },
    { title: "10_01.py", code: "python", content: py, links: {}, embeds: {} },
  );
  // Una nota puede enlazar un archivo de código, pero el código no enlaza a nada.
  assert.deepEqual(note.backlinks.map((b) => b.slug), ["AyED/Índice"]);
  assert.equal(list.find((n) => n.slug === "AyED/Clases/10_01.py").connections, 1);
  assert.equal((await req("GET", "/api/note?slug=AyED/datos.txt")).body.code, "text");
  assert.equal((await req("GET", "/api/note?slug=AyED/script.sh")).status, 404);
  const found = (await req("GET", "/api/search?q=comentario")).body;
  assert.deepEqual(found.map((r) => r.slug), ["AyED/Clases/10_01.py"]);
  assert.match(found[0].snippet, /^# comentario, no título m = \[\[1, 2\]\]/);
});

test("/api/folders da el año de cada materia desde vault/materias.json", async (t) => {
  const { req, write } = await startApp(t);
  assert.deepEqual((await req("GET", "/api/folders")).body, {}); // sin archivo
  await write({ "materias.json": "{ roto" });
  assert.deepEqual((await req("GET", "/api/folders")).body, {});
  await write({ "materias.json": JSON.stringify({ SO: { año: 2026 }, Mal: { año: "2025" }, Raro: 3, AyED: { año: 2024, otro: "<b>" } }) });
  assert.deepEqual((await req("GET", "/api/folders")).body, { SO: { año: 2026 }, AyED: { año: 2024 } });
  assert.deepEqual((await req("GET", "/api/notes")).body, []); // no es una nota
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
