import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "../scripts/build.js";

test("build deja el frontend y las respuestas de la API en archivos", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "build-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const vaultDir = path.join(dir, "vault");
  const outDir = path.join(dir, "dist");
  const files = {
    "M/Índice.md": "# Índice\n\n[[Otra]] ![[foto.png]]",
    "M/Otra.md": "texto con tildé",
    "M/x.py": "v = [[1]]",
    "adjuntos/foto.png": "png",
    "adjuntos/suelta.png": "png", // ninguna nota la muestra: no se publica
    "materias.json": '{ "M": { "año": 2025 } }',
  };
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(vaultDir, rel)), { recursive: true });
    await fs.writeFile(path.join(vaultDir, rel), content);
  }

  assert.deepEqual(await build({ vaultDir, outDir }), { notes: 3, images: 1 });
  const read = async (rel) => JSON.parse(await fs.readFile(path.join(outDir, rel), "utf8"));

  const notes = await read("data/notes.json");
  assert.deepEqual(notes.map((n) => [n.slug, n.connections, n.file]), [["M/Índice", 1, 0], ["M/Otra", 1, 1], ["M/x.py", 0, 2]]);
  const indice = await read("data/note/0.json");
  assert.deepEqual(indice.links, { Otra: "M/Otra" });
  assert.deepEqual(indice.embeds, { "foto.png": "adjuntos/foto.png" });
  assert.deepEqual((await read("data/note/1.json")).backlinks, [{ slug: "M/Índice", title: "Índice" }]);
  assert.equal((await read("data/note/2.json")).code, "python");
  assert.deepEqual(await read("data/folders.json"), { M: { año: 2025 } });
  assert.equal((await read("data/search.json")).length, 3);

  await fs.access(path.join(outDir, "files/adjuntos/foto.png"));
  await assert.rejects(fs.access(path.join(outDir, "files/adjuntos/suelta.png")));
  assert.match(await fs.readFile(path.join(outDir, "index.html"), "utf8"), /<meta name="obsnotes-static"/);
  for (const rel of ["app.js", "search.js", "vendor/marked/marked.esm.js", "vendor/katex/katex.mjs", "vendor/dompurify/purify.es.mjs", ".nojekyll"])
    await fs.access(path.join(outDir, rel));
  await assert.rejects(fs.access(path.join(outDir, "materias.json"))); // solo los datos que se muestran
});
