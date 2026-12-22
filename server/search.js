// Búsqueda en los apuntes. Funciones puras: vault.js les pasa las notas ya leídas.

// Minúsculas y sin tildes, conservando el largo (cada carácter se cambia por uno solo), así una
// posición encontrada en el texto "plegado" sirve tal cual en el original para resaltar.
export const fold = (s) =>
  Array.from(s, (ch) => {
    const base = ch.normalize("NFD")[0].toLowerCase();
    return base.length === ch.length ? base : ch;
  }).join("");

// Markdown de Obsidian → texto legible para los fragmentos: sin marcas, con el texto visible
// de los enlaces y las fórmulas tal cual (sin los $).
export function plainText(md) {
  return md
    .replace(/^---\n[\s\S]*?\n---\n/, "") // propiedades (frontmatter)
    .replace(/!\[\[[^\]]*\]\]/g, " ") // imágenes incrustadas
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, "$2") // [[destino|alias]] → alias
    .replace(/\[\[([^\]|#]+)(?:#[^\]]*)?\]\]/g, "$1") // [[destino]] → destino
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [texto](url) → texto
    .replace(/^ {0,3}> ?\[![\w-]+\][+-]?/gm, "") // tipo de callout
    .replace(/^ {0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "") // títulos, citas, listas
    .replace(/```\w*|\$\$|\$|==|\*\*|__|~~|`/g, "") // marcas en línea y bloques
    .replace(/\s+/g, " ")
    .trim();
}

const SNIPPET = 180; // caracteres aproximados de cada fragmento

// Fragmento alrededor de la primera coincidencia, cortado en palabras, con las posiciones de
// todas las coincidencias dentro de él para resaltarlas.
function snippetFor(text, folded, terms) {
  const first = Math.min(...terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0));
  if (!Number.isFinite(first)) { // coincidió solo en el título o la ruta: el comienzo de la nota
    if (text.length <= SNIPPET) return { snippet: text, highlights: [] };
    return { snippet: `${text.slice(0, SNIPPET).replace(/\s\S*$/, "")} …`, highlights: [] };
  }
  let start = Math.max(0, first - 60);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  let end = Math.min(text.length, start + SNIPPET);
  if (end < text.length) end = text.lastIndexOf(" ", end) > first ? text.lastIndexOf(" ", end) : end;
  const prefix = start > 0 ? "… " : "";
  const suffix = end < text.length ? " …" : "";
  const piece = folded.slice(start, end);
  const highlights = [];
  for (const t of terms) {
    for (let i = piece.indexOf(t); i >= 0; i = piece.indexOf(t, i + t.length))
      highlights.push([prefix.length + i, prefix.length + i + t.length]);
  }
  highlights.sort((a, b) => a[0] - b[0]);
  // Si dos coincidencias se pisan, se unen.
  const merged = [];
  for (const h of highlights) {
    const last = merged.at(-1);
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
    else merged.push([...h]);
  }
  return { snippet: prefix + text.slice(start, end) + suffix, highlights: merged };
}

// notes: [{ slug, title, content }]. Una nota coincide si contiene todas las palabras de la
// búsqueda (en el título, la ruta o el texto), sin importar tildes ni mayúsculas. Primero las
// que coinciden en el título, después las que más veces las mencionan.
export function searchNotes(notes, query) {
  const terms = [...new Set(fold(query).split(/\s+/).filter(Boolean))];
  if (!terms.length) return [];
  const out = [];
  for (const n of notes) {
    // El código se busca tal cual (sus "# comentario" no son títulos ni markdown).
    const text = n.code
      ? n.content.replace(/\s+/g, " ").trim()
      : plainText(n.content.replace(/^\s*#\s+[^\n]*\n?/, "")); // el título ya se muestra aparte
    const folded = fold(text);
    const head = fold(`${n.title} ${n.slug}`);
    if (!terms.every((t) => head.includes(t) || folded.includes(t))) continue;
    const inTitle = terms.filter((t) => fold(n.title).includes(t)).length;
    const hits = terms.reduce((sum, t) => sum + folded.split(t).length - 1, 0);
    out.push({ slug: n.slug, title: n.title, score: inTitle * 100 + Math.min(hits, 99), ...snippetFor(text, folded, terms) });
  }
  return out
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "es"))
    .map(({ score, ...r }) => r);
}
