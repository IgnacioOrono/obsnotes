# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es

Proyecto de práctica con agentes de IA: una wiki estilo Obsidian. El dueño sube notas `.md`, cualquiera propone ediciones al estilo Wikipedia (propuesta → revisión → aprobar/rechazar) y Claude revisa cada artículo y genera un resumen que se muestra al principio. La interfaz está en español. El estilo visual es suave y redondeado, con el violeta de Obsidian como acento: tipografía Nunito (variable, servida desde `node_modules` en `/vendor/nunito`), esquinas redondeadas, pocas líneas divisorias y columna estrecha. Los colores son variables CSS en `:root` de `public/styles.css`, con `light-dark()` para el modo oscuro.

## Comandos

```bash
npm install
npm run dev                          # servidor con recarga en http://localhost:3000 (PORT, VAULT_DIR y DATA_DIR para cambiarlo)
npm start                            # igual, sin recarga
npm test                             # todos los tests (node:test, test/*.test.js)
node --test test/proposals.test.js   # un solo archivo
node --test --test-name-pattern="conflicto"   # tests que coincidan con un nombre
```

No hay paso de build, ni bundler, ni linter configurado: el frontend es JS vanilla servido tal cual.

## Credenciales de Claude

`server/ai.js` usa `new Anthropic()` sin argumentos: toma `ANTHROPIC_API_KEY` o una sesión de `ant auth login`. Sin credenciales la app funciona igual: los resúmenes y las revisiones quedan en estado `error` con el motivo y pueden regenerarse desde la UI. Un resumen en `error` también se reintenta solo al abrir la nota si falló hace más de un minuto (`failedAt` en la meta). La variable de entorno se lee al arrancar: después de definirla hay que reiniciar el servidor. `WIKI_MODEL` cambia el modelo (por defecto `claude-opus-5-5`).

## Arquitectura

Un solo proceso Express (`server/app.js`, que exporta `createApp`; `server/index.js` solo hace `listen`) sirve la API JSON en `/api/*` y los estáticos de `public/`. `marked`, `dompurify`, `katex` y la fuente Nunito se sirven desde `node_modules` en `/vendor/*`, sin CDN.

**Todo se guarda en archivos, sin base de datos** (`vault/` y `data/` están en `.gitignore`):
- `vault/**/*.md`: los artículos, en markdown plano compatible con Obsidian. El *slug* es la ruta relativa sin `.md` (`Carpeta/Nota`). `normalizeSlug` en `server/vault.js` es el único punto que convierte texto del usuario en ruta de nota, y `normalizeAttachmentPath` hace lo mismo para imágenes (comparten `safeParts`): usalos siempre y no armes rutas a mano.
- `vault/**/*.{png,jpg,gif,webp,avif,bmp}`: imágenes adjuntas. Se suben por el mismo `POST /api/upload` (a `adjuntos/` si no se indica carpeta), se sirven en `GET /files/<ruta>` y no tienen historial ni resumen. SVG queda afuera a propósito porque puede llevar scripts. `![[imagen.png]]` se resuelve por nombre de archivo en cualquier carpeta, como Obsidian (`resolveAttachment`), así que no importa de qué carpeta de Obsidian vengan, incluida `.trash`.
- `data/meta/<slug>.json`: el resumen y la revisión de IA, con el `hash` del contenido para el que se generaron. Si el hash no coincide con la nota actual, `GET /api/note` encola uno nuevo.
- `data/proposals/<id>.json`: las propuestas. Cada una guarda `baseHash` y `baseContent` (la versión sobre la que se editó).
- `data/history/<slug>/<id>.json`: las revisiones (contenido completo, autor y mensaje).

**Flujo de propuestas** (`server/proposals.js`), estados `open → merged | rejected | conflict`:
- `POST /api/proposals` exige que el `baseHash` enviado por el editor coincida con la nota actual (409 si no).
- `approve` vuelve a comparar hashes: si el artículo cambió mientras tanto, la propuesta pasa a `conflict` y no se fusiona. No hay merge de tres vías.
- Al fusionar se escribe la nota, se guarda la revisión y se vuelve a generar el resumen.
- Toda operación que lee, modifica y guarda una propuesta (`update`, `approve`, `reject`) pasa por `locked(id, …)` y se ejecuta en fila, y `save` escribe de forma atómica (temporal + `rename`). Si no, la revisión de IA que termina tarde puede pisar un rechazo, o una lectura puede ver un JSON a medias. Usá el mismo patrón si agregás operaciones.
- Las subidas directas (`POST /api/upload`) no pasan por propuestas: escriben la nota y guardan una revisión. Para subir carpetas, el campo `paths` (JSON, en el mismo orden que los archivos) trae la ruta relativa de cada uno. El frontend sube en tandas de 40 y, antes de subir, pide el nombre con el que se guarda la carpeta (por defecto, el suyo). Ignora `.obsidian`, y de otras carpetas ocultas como `.trash` solo rescata las imágenes, que van a `<carpeta>/adjuntos/`.

**IA** (`server/ai.js`) es el único módulo que habla con Claude:
- Expone `reviewArticle` (resumen + calidad + observaciones) y `reviewProposal` (veredicto approve/request_changes + notas).
- Usa salida estructurada (`output_config.format` con `json_schema`), `effort: "medium"` y el fallback del lado del servidor (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`).
- Revisa `stop_reason` antes de leer la respuesta.
- Sus textos (resumen, observaciones, notas de propuestas) se muestran con `aiText`, que es markdown en línea con fórmulas; por eso el system prompt le pide escribir las fórmulas en `$…$`.
- El contenido del usuario va entre etiquetas XML y el system prompt indica tratarlo como dato, no como instrucciones.
- Las llamadas corren en segundo plano (`queueSummary` / `queueProposalReview` en `app.js`): la API responde enseguida y el frontend consulta cada 2 s mientras el estado sea `pending`.

**Frontend** (`public/app.js`):
- Es una SPA con router por hash (`#/folder/<ruta>`, `#/note/<slug>`, `#/edit/<slug>`, `#/new`, `#/proposals`, `#/proposal/<id>`, `#/history/<slug>`, `#/revision/<slug>/<id>`).
- La sintaxis de Obsidian son extensiones de `marked`, así que no se procesa dentro del código: `[[wikilinks]]`, `![[imagen.png|ancho]]`, `==resaltado==` y callouts `> [!tipo]` (plegables con `-`/`+`). Las imágenes se resuelven con el mapa `embeds` que devuelve `GET /api/note`, y las que faltan se muestran como aviso. `extractLinks` ignora las imágenes, así que no aparecen como artículos inexistentes. Los wikilinks se resuelven con el mapa `links` que devuelve el servidor: `resolveLink` hace coincidir la ruta exacta y después el nombre de archivo sin distinguir mayúsculas, como Obsidian. Los enlaces inexistentes se muestran en rojo y llevan a proponer el artículo.
- Las carpetas no se guardan aparte: salen de los slugs. La portada muestra las carpetas de primer nivel como tarjetas (cada materia, por ejemplo) y `#/folder/<ruta>` muestra sus subcarpetas y notas (`folderContents`).
- Las fórmulas LaTeX (`$$…$$` en bloque o dentro de un párrafo, `$…$` en línea) son extensiones de `marked` en `public/math.js`, que no depende del navegador y se testea con KaTeX real (`test/math.test.js`). `$…$` no se activa con espacio tras el primer `$` ni dígito tras el último, para que los montos (`$5 y $10`) no cuenten como fórmula; `\$` es un dólar literal.
- Todo HTML generado desde markdown pasa por `DOMPurify`, y el texto interpolado, por `esc()`. La excepción son las fórmulas: DOMPurify borra el `<semantics>`/`<annotation>` del MathML de KaTeX, así que la extensión deja un marcador `<span data-math="n">` y `renderMarkdown` lo reemplaza después de sanitizar. Es seguro porque KaTeX sin `trust` no genera enlaces ni HTML propio; no actives `trust`.

## Tests

`test/` usa `node:test`. `createApp({ vaultDir, dataDir, ai })` acepta directorios temporales y una IA falsa, así que los tests no llaman a la API. Después de una acción que encola trabajo de IA, esperá a `app.locals.idle()` antes de afirmar algo sobre el estado.

## Convenciones del repo

- Commits pequeños y separados por pieza lógica, con mensajes en español que expliquen qué cambia y por qué. Mantené este archivo al día cuando cambie la arquitectura.
- Sin autenticación por ahora: cualquiera puede aprobar propuestas. Si se agrega, el punto de entrada son las rutas `approve`/`reject`/`upload` en `app.js`.
