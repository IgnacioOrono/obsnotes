import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startApp, fakeAI } from "./helpers.js";

test("subir .md crea la nota, guarda historial y genera resumen", async (t) => {
  const { req, upload, idle, ai } = await startApp(t);
  const up = await upload({ "Inicio.md": "# Inicio\nVer [[Otra]] y [[Falta]]", "Otra.md": "# Otra" }, "Wiki");
  assert.equal(up.status, 201);
  assert.deepEqual(up.body.saved.map((s) => s.slug), ["Wiki/Inicio", "Wiki/Otra"]);
  await idle();
  assert.equal(ai.calls.filter(([k]) => k === "article").length, 2);

  const note = await req("GET", "/api/note?slug=Wiki/Inicio");
  assert.equal(note.body.meta.status, "ready");
  assert.equal(note.body.meta.summary, "Resumen de Wiki/Inicio");
  assert.deepEqual(note.body.links, { Otra: "Wiki/Otra", Falta: null });

  const otra = await req("GET", "/api/note?slug=Wiki/Otra");
  assert.deepEqual(otra.body.backlinks.map((b) => b.slug), ["Wiki/Inicio"]);

  const hist = await req("GET", "/api/history?slug=Wiki/Inicio");
  assert.equal(hist.body.length, 1);
});

test("subir el mismo contenido no regenera el resumen", async (t) => {
  const { upload, idle, ai } = await startApp(t);
  await upload({ "A.md": "# A" });
  await idle();
  const again = await upload({ "A.md": "# A" });
  await idle();
  assert.equal(again.body.saved[0].unchanged, true);
  assert.equal(ai.calls.length, 1);
});

test("rechaza archivos que no son .md y rutas peligrosas", async (t) => {
  const { req, upload } = await startApp(t);
  assert.equal((await upload({ "x.txt": "hola" })).status, 400);
  assert.equal((await req("GET", "/api/note?slug=../../etc/passwd")).status, 400);
});

test("propuesta de edición: crear, revisión IA y aprobar", async (t) => {
  const { req, upload, idle } = await startApp(t);
  await upload({ "Nota.md": "# Nota\nviejo" });
  await idle();
  const { body: note } = await req("GET", "/api/note?slug=Nota");

  const created = await req("POST", "/api/proposals", {
    slug: "Nota", content: "# Nota\nnuevo", author: "Ana", message: "actualizo", baseHash: note.hash,
  });
  assert.equal(created.status, 201);
  await idle();

  const detail = await req("GET", `/api/proposals/${created.body.id}`);
  assert.equal(detail.body.aiReview.status, "ready");
  assert.equal(detail.body.aiReview.verdict, "approve");
  assert.ok(detail.body.diff.some((d) => d.type === "add" && d.value.includes("nuevo")));
  assert.ok(detail.body.diff.some((d) => d.type === "del" && d.value.includes("viejo")));

  const ok = await req("POST", `/api/proposals/${created.body.id}/approve`, { reviewer: "Beto" });
  assert.equal(ok.body.status, "merged");
  await idle();

  const after = await req("GET", "/api/note?slug=Nota");
  assert.equal(after.body.content, "# Nota\nnuevo");
  assert.equal(after.body.meta.status, "ready"); // resumen regenerado para el nuevo hash
  const hist = await req("GET", "/api/history?slug=Nota");
  assert.deepEqual(hist.body.map((r) => r.author), ["Ana", "subida"]);
});

test("aprobar con el artículo cambiado marca conflicto y no fusiona", async (t) => {
  const { req, upload, idle } = await startApp(t);
  await upload({ "Nota.md": "v1" });
  const { body: note } = await req("GET", "/api/note?slug=Nota");
  const p = await req("POST", "/api/proposals", { slug: "Nota", content: "v2", message: "x", baseHash: note.hash });
  await upload({ "Nota.md": "v1 editado por el dueño" });
  await idle();

  const detail = await req("GET", `/api/proposals/${p.body.id}`);
  assert.equal(detail.body.stale, true);
  const res = await req("POST", `/api/proposals/${p.body.id}/approve`, {});
  assert.equal(res.status, 409);
  assert.equal((await req("GET", `/api/proposals/${p.body.id}`)).body.status, "conflict");
  assert.equal((await req("GET", "/api/note?slug=Nota")).body.content, "v1 editado por el dueño");
});

test("crear propuesta con baseHash viejo devuelve 409", async (t) => {
  const { req, upload } = await startApp(t);
  await upload({ "Nota.md": "v1" });
  const res = await req("POST", "/api/proposals", { slug: "Nota", content: "v2", baseHash: "otrohash" });
  assert.equal(res.status, 409);
});

test("propuesta de artículo nuevo y rechazo", async (t) => {
  const { req } = await startApp(t);
  const p = await req("POST", "/api/proposals", { slug: "Nuevo/Tema", content: "# Tema", message: "nuevo", baseHash: null });
  assert.equal(p.body.isNew, true);
  const r = await req("POST", `/api/proposals/${p.body.id}/reject`, { reason: "duplicado" });
  assert.equal(r.body.status, "rejected");
  assert.equal((await req("POST", `/api/proposals/${p.body.id}/approve`, {})).status, 409);
  assert.equal((await req("GET", "/api/note?slug=Nuevo/Tema")).status, 404);
  assert.equal((await req("GET", "/api/proposals?status=rejected")).body.length, 1);
});

test("si la IA falla, la nota se guarda igual con estado de error", async (t) => {
  const { req, upload, idle } = await startApp(t, { ai: fakeAI({ fail: true }) });
  assert.equal((await upload({ "A.md": "# A" })).status, 201);
  await idle();
  const note = await req("GET", "/api/note?slug=A");
  assert.equal(note.body.meta.status, "error");
  assert.match(note.body.meta.error, /credenciales/);
});

test("un error de IA viejo se reintenta al abrir la nota", async (t) => {
  const ai = fakeAI({ fail: true });
  const { req, upload, idle, dir } = await startApp(t, { ai });
  await upload({ "A.md": "# A" });
  await idle();
  await req("GET", "/api/note?slug=A"); // error reciente: no reintenta
  await idle();
  assert.equal(ai.calls.length, 1);

  const metaFile = path.join(dir, "data", "meta", "A.json");
  const meta = JSON.parse(await fs.readFile(metaFile, "utf8"));
  await fs.writeFile(metaFile, JSON.stringify({ ...meta, failedAt: "2020-01-01T00:00:00Z" }));
  const again = await req("GET", "/api/note?slug=A");
  assert.equal(again.body.meta.status, "pending");
  await idle();
  assert.equal(ai.calls.length, 2);
});

test("subir imágenes: se guardan en adjuntos/, se sirven y se resuelven por nombre", async (t) => {
  const { req, upload, idle, base, ai } = await startApp(t);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const up = await upload({ "Pasted image 1.png": png, "Nota.md": "# Nota\n![[pasted image 1.PNG|200]] ![[falta.png]]" });
  assert.equal(up.status, 201);
  assert.deepEqual(up.body.saved.map((s) => s.kind), ["attachment", "note"]);
  assert.equal(up.body.saved[0].path, "adjuntos/Pasted image 1.png");
  await idle();
  assert.equal(ai.calls.length, 1); // las imágenes no generan resumen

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
