// Versión estática de ObsNotes para GitHub Pages (o cualquier hosting de archivos): copia el
// frontend y deja en data/ las mismas respuestas que daría la API, una vez por nota.
//   node scripts/build.js [carpeta de salida]      (por defecto dist/; VAULT_DIR elige otra bóveda)
// Solo se copian las imágenes que alguna nota muestra: las sueltas del vault no se publican.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VENDOR } from "../server/app.js";
import { createVault, linkIndex, countConnections, noteDetails } from "../server/vault.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function build({ vaultDir = path.join(root, "vault"), outDir = path.join(root, "dist") } = {}) {
  const vault = createVault({ vaultDir });
  const notes = await vault.readAll();
  const attachments = await vault.listAttachments();
  const index = linkIndex(notes);
  const connections = countConnections(notes, index);

  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outDir, "data/note"), { recursive: true });
  const writeJSON = (rel, data) => fs.writeFile(path.join(outDir, rel), JSON.stringify(data));

  // Frontend, con la marca que le dice a app.js que lea data/ en vez de la API.
  await fs.cp(path.join(root, "public"), outDir, { recursive: true });
  const html = await fs.readFile(path.join(root, "public/index.html"), "utf8");
  await fs.writeFile(path.join(outDir, "index.html"),
    html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta name="obsnotes-static" content="">'));
  await fs.copyFile(path.join(root, "server/search.js"), path.join(outDir, "search.js"));
  for (const [name, dir] of Object.entries(VENDOR))
    await fs.cp(path.join(root, dir), path.join(outDir, "vendor", name), { recursive: true });
  await fs.writeFile(path.join(outDir, ".nojekyll"), ""); // que Pages sirva todo tal cual

  // Datos: lo mismo que GET /api/notes (más el archivo de cada nota), /api/note y /api/folders.
  await writeJSON("data/notes.json",
    notes.map(({ slug, title }, i) => ({ slug, title, connections: connections.get(slug), file: i })));
  await writeJSON("data/folders.json", await vault.folderInfo());
  const images = new Set();
  await Promise.all(notes.map((n, i) => {
    const details = noteDetails(n, notes, attachments, index);
    for (const rel of Object.values(details.embeds)) if (rel) images.add(rel);
    return writeJSON(`data/note/${i}.json`, details);
  }));
  await writeJSON("data/search.json", notes.map(({ slug, title, content, code }) => ({ slug, title, content, code })));

  for (const rel of images) {
    await fs.mkdir(path.dirname(path.join(outDir, "files", rel)), { recursive: true });
    await fs.copyFile(path.join(vaultDir, rel), path.join(outDir, "files", rel));
  }
  return { notes: notes.length, images: images.size };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = path.resolve(process.argv[2] ?? path.join(root, "dist"));
  const { notes, images } = await build({ vaultDir: process.env.VAULT_DIR && path.resolve(process.env.VAULT_DIR), outDir });
  console.log(`Listo: ${notes} notas y ${images} imágenes en ${outDir}`);
}
