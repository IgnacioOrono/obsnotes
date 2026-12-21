import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app.js";

// Levanta la app en un puerto libre con directorios temporales.
export async function startApp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-test-"));
  const app = createApp({ vaultDir: path.join(dir, "vault"), logger: {} });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(async () => {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, url, body) => {
    const isForm = body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  // Escribe archivos en el vault temporal: { "Carpeta/Nota.md": "contenido", "img.png": bytes }.
  const vaultDir = path.join(dir, "vault");
  const write = async (files) => {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(vaultDir, rel);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, content);
    }
  };
  return { app, dir, base, req, write };
}
