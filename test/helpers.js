import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app.js";

// IA falsa: registra las llamadas y devuelve respuestas fijas (o falla si fail=true).
export function fakeAI({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    async reviewArticle(args) {
      calls.push(["article", args.slug]);
      if (fail) throw new Error("sin credenciales");
      return { summary: `Resumen de ${args.slug}`, review: { quality: "buena", issues: [] }, model: "fake" };
    },
    async reviewProposal(args) {
      calls.push(["proposal", args.slug]);
      if (fail) throw new Error("sin credenciales");
      return { verdict: "approve", summary_of_change: "cambio menor", notes: [], model: "fake" };
    },
  };
}

// Levanta la app en un puerto libre con directorios temporales.
export async function startApp(t, opts = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-test-"));
  const ai = opts.ai ?? fakeAI();
  const app = createApp({ vaultDir: path.join(dir, "vault"), dataDir: path.join(dir, "data"), ai, logger: {} });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(async () => {
    await app.locals.idle();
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
  const upload = (files, folder) => {
    const form = new FormData();
    for (const [name, content] of Object.entries(files)) form.append("files", new Blob([content]), name);
    if (folder) form.append("folder", folder);
    return req("POST", "/api/upload", form);
  };
  return { app, ai, dir, base, req, upload, idle: () => app.locals.idle() };
}
