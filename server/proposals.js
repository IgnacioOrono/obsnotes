// Propuestas de edición estilo Wikipedia: crear -> (revisión IA) -> aprobar / rechazar.
// Cada propuesta guarda el contenido base y su hash; si el artículo cambió antes de
// aprobarla, se marca como "conflict" y no se fusiona.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { normalizeSlug, hashContent } from "./vault.js";

export class ProposalError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createProposals({ dataDir, vault }) {
  const dir = path.join(dataDir, "proposals");
  const file = (id) => {
    if (!/^[\w-]+$/.test(id)) throw new ProposalError("id inválido");
    return path.join(dir, `${id}.json`);
  };

  // Escritura atómica (archivo temporal + rename): una lectura concurrente nunca ve un JSON a medias.
  async function save(p) {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${file(p.id)}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(p, null, 2));
    await fs.rename(tmp, file(p.id));
    return p;
  }

  // Las operaciones de leer-modificar-guardar sobre una misma propuesta van en fila. Si no,
  // la revisión de IA que termina tarde podía pisar un rechazo y dejar la propuesta abierta.
  const queues = new Map();
  function locked(id, fn) {
    const run = (queues.get(id) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => {});
    queues.set(id, tail);
    tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
    return run;
  }

  async function get(id) {
    try {
      return JSON.parse(await fs.readFile(file(id), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  async function list({ status, slug } = {}) {
    let files = [];
    try {
      files = await fs.readdir(dir);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const all = await Promise.all(files.filter((f) => /^[\w-]+\.json$/.test(f)).map((f) => get(f.slice(0, -5))));
    return all
      .filter((p) => p && (!status || p.status === status) && (!slug || p.slug === slug))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function create({ slug, content, author, message }) {
    const s = normalizeSlug(slug);
    if (typeof content !== "string" || !content.trim()) throw new ProposalError("el contenido está vacío");
    const current = await vault.readNote(s);
    if (current && current.content === content) throw new ProposalError("la propuesta no cambia nada");
    const id = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    return save({
      id,
      slug: s,
      isNew: !current,
      baseHash: current?.hash ?? null,
      baseContent: current?.content ?? "",
      content,
      author: (author || "").trim() || "anónimo",
      message: (message || "").trim(),
      status: "open", // open | merged | rejected | conflict
      aiReview: { status: "pending" },
      createdAt: new Date().toISOString(),
    });
  }

  const update = (id, patch) => locked(id, async () => {
    const p = await get(id);
    if (!p) throw new ProposalError("propuesta no encontrada", 404);
    return save({ ...p, ...patch });
  });

  const approve = (id, { reviewer } = {}) => locked(id, async () => {
    const p = await get(id);
    if (!p) throw new ProposalError("propuesta no encontrada", 404);
    if (p.status !== "open") throw new ProposalError(`la propuesta ya está en estado "${p.status}"`, 409);

    const current = await vault.readNote(p.slug);
    const currentHash = current?.hash ?? null;
    if (currentHash !== p.baseHash) {
      await save({ ...p, status: "conflict", resolvedAt: new Date().toISOString() });
      throw new ProposalError("el artículo cambió desde que se creó la propuesta (conflicto)", 409);
    }

    // Si la versión actual nunca se guardó en el historial (p.ej. el .md se copió a mano), la guardamos.
    const [latest] = current ? await vault.listRevisions(p.slug) : [];
    if (current && latest?.hash !== current.hash) {
      await vault.saveRevision(p.slug, current.content, { author: "versión anterior", message: "estado previo" });
    }
    await vault.writeNote(p.slug, p.content);
    await vault.saveRevision(p.slug, p.content, { author: p.author, message: p.message || "(sin descripción)" });
    return save({
      ...p,
      status: "merged",
      reviewer: (reviewer || "").trim() || "revisor",
      resolvedAt: new Date().toISOString(),
    });
  });

  const reject = (id, { reviewer, reason } = {}) => locked(id, async () => {
    const p = await get(id);
    if (!p) throw new ProposalError("propuesta no encontrada", 404);
    if (p.status !== "open") throw new ProposalError(`la propuesta ya está en estado "${p.status}"`, 409);
    return save({
      ...p,
      status: "rejected",
      reviewer: (reviewer || "").trim() || "revisor",
      reason: (reason || "").trim(),
      resolvedAt: new Date().toISOString(),
    });
  });

  return { create, get, list, update, approve, reject, hashContent };
}
