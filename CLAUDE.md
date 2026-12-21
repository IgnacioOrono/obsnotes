# CLAUDE.md

Guía para Claude Code (claude.ai/code) al trabajar en este repositorio. Está ordenada de lo general a lo particular: qué es, cómo se corre, dónde está cada cosa y qué reglas no hay que romper.

## Qué es

Proyecto de práctica con agentes de IA: una wiki de apuntes estilo Obsidian (cada materia es una carpeta de notas).

- El dueño sube notas `.md`, imágenes o carpetas enteras de Obsidian.
- Cualquiera propone ediciones al estilo Wikipedia: propuesta → revisión → aprobar o rechazar.
- Un panel lateral, el **cerebro**, muestra las notas como grafo (como la vista de grafo de Obsidian) y dibuja encima el **viaje**: en qué orden fue abriendo las notas el lector.
- Claude revisa cada propuesta y recomienda aprobarla o pedir cambios. Es el único uso de IA. (Hubo un resumen de IA por artículo; se quitó porque por ahora no se usa, y está en la historia de git.)
- La interfaz y los mensajes de commit están en español rioplatense ("subí", "usá").

## Comandos

```bash
npm install
npm run dev                          # servidor con recarga en http://localhost:3000
npm start                            # igual, sin recarga
npm test                             # todos los tests (node:test, test/*.test.js)
node --test test/proposals.test.js   # un solo archivo
node --test --test-name-pattern="conflicto"   # tests que coincidan con un nombre
```

- Variables de entorno: `PORT`, `VAULT_DIR` y `DATA_DIR` (otra bóveda), `ANTHROPIC_API_KEY` y `WIKI_MODEL` (por defecto `claude-opus-5-5`). Se leen al arrancar: hay que reiniciar después de cambiarlas.
- No hay build, bundler ni linter: el frontend es JS vanilla (módulos ES) servido tal cual. Una dependencia nueva para el navegador se sirve desde `node_modules` con un `app.use("/vendor/…")` en `server/app.js`, nunca desde un CDN.

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `server/index.js` | Solo lee las variables de entorno y hace `listen`. |
| `server/app.js` | `createApp({ vaultDir, dataDir, ai, logger })`: todas las rutas HTTP, la subida (multer), los estáticos y `/vendor/*`. Encola la revisión de IA en segundo plano. |
| `server/vault.js` | Notas, adjuntos e historial en disco. Funciones puras de rutas y enlaces: `normalizeSlug`, `normalizeAttachmentPath`, `extractLinks`, `extractEmbeds`, `resolveLink`, `resolveAttachment`, `titleOf`. |
| `server/proposals.js` | Propuestas y su máquina de estados, con escritura atómica y operaciones en fila. |
| `server/ai.js` | El único módulo que habla con Claude: `reviewProposal`. |
| `public/index.html` | Estructura fija: barra lateral, `<main>`, diálogo de carpeta y toast. |
| `public/app.js` | SPA: router por hash, vistas, extensiones de `marked` para la sintaxis de Obsidian, subida de archivos y carpetas. |
| `public/math.js` | Extensiones de `marked` para LaTeX. No usa el DOM, así que se testea en node. |
| `public/graph.js` | El cerebro: `addStep` (viaje), `createSimulation` (fuerzas), `localSubgraph` (sin DOM, testeados) y `mountGraph` (dibujo en `<canvas>` e interacción). |
| `public/styles.css` | Todo el estilo. Colores en variables de `:root`. |
| `test/` | `api.test.js` (HTTP de punta a punta), `proposals.test.js`, `vault.test.js`, `math.test.js`, `graph.test.js`; `helpers.js` trae `startApp` y `fakeAI`. |

## Datos: todo en archivos, sin base de datos

`vault/` y `data/` están en `.gitignore`.

- `vault/**/*.md`: los artículos, markdown plano compatible con Obsidian. El **slug** es la ruta relativa sin `.md` (`Carpeta/Nota`). Las carpetas no se guardan aparte: salen de los slugs.
- `vault/**/*.{png,jpg,gif,webp,avif,bmp}`: imágenes adjuntas, sin historial. SVG queda afuera a propósito porque puede llevar scripts.
- `data/proposals/<id>.json`: una propuesta. Guarda `baseHash` y `baseContent` (la versión sobre la que se editó) y `aiReview`.
- `data/history/<slug>/<id>.json`: una revisión (contenido completo, autor, mensaje, fecha).

## API

| Ruta | Qué hace |
|---|---|
| `GET /api/notes` | `[{ slug, title }]` de todas las notas. |
| `GET /api/note?slug=` | La nota con `hash`, `links` (destino → slug o `null`), `embeds` (imagen → ruta o `null`), `backlinks` y `openProposals`. |
| `GET /api/graph` | `{ nodes: [{ slug, title }], links: [{ source, target }] }`: una arista por par de notas enlazadas, sin dirección ni repetidos; los enlaces rotos no aparecen. |
| `GET /api/search?q=` | Búsqueda por texto y por slug, con fragmento. |
| `POST /api/upload` | Multipart `files` + `paths` (JSON con la ruta relativa de cada archivo, en el mismo orden) + `folder` opcional. Escribe directo, sin propuesta, y guarda una revisión. Una imagen sin carpeta va a `adjuntos/`. |
| `GET /files/<ruta>` | Sirve una imagen del vault. |
| `GET/POST /api/proposals`, `GET /api/proposals/:id` | Listar (filtros `status`, `slug`), crear y ver una propuesta con su `diff` y `stale`. |
| `POST /api/proposals/:id/approve` · `/reject` | Resolver una propuesta. |
| `GET /api/history?slug=`, `GET /api/history/revision?slug=&id=` | Revisiones de una nota y una revisión con su diff contra la versión actual. |

## Flujos

**Propuestas** (`server/proposals.js`), estados `open → merged | rejected | conflict`:
1. `POST /api/proposals` exige que el `baseHash` del editor coincida con la nota actual (409 si no) y encola `queueProposalReview`.
2. `approve` vuelve a comparar hashes: si el artículo cambió mientras tanto, la propuesta pasa a `conflict` y no se fusiona. No hay merge de tres vías.
3. Al fusionar se escribe la nota y se guarda la revisión.

**Subida de carpetas** (frontend): pide el nombre con el que se guarda la carpeta (por defecto, el suyo) y sube en tandas de 40. Ignora `.obsidian`, y de otras carpetas ocultas como `.trash` solo rescata las imágenes, que van a `<carpeta>/adjuntos/`.

**IA** (`server/ai.js`):
- Salida estructurada (`output_config.format` con `json_schema`), `effort: "medium"` y fallback del lado del servidor (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`).
- Revisa `stop_reason` antes de leer la respuesta.
- `new Anthropic()` sin argumentos: toma `ANTHROPIC_API_KEY` o una sesión de `ant auth login`. Sin credenciales todo funciona igual y la revisión queda en `error` con el motivo.
- El contenido del usuario va entre etiquetas XML y el system prompt indica tratarlo como dato, no como instrucciones.
- Corre en segundo plano: la API responde enseguida y el frontend consulta cada 2 s (`poll`) mientras el estado sea `pending`.
- Sus textos se muestran con `aiText` (markdown en línea con fórmulas); por eso el system prompt le pide escribir las fórmulas en `$…$`.

## Frontend (`public/app.js`)

- **Router por hash** (`route()` → objeto `views`): `#/`, `#/folder/<ruta>`, `#/note/<slug>`, `#/edit/<slug>`, `#/new?slug=`, `#/search?q=`, `#/proposals`, `#/proposal/<id>`, `#/history/<slug>`, `#/revision/<slug>/<id>`. Cada vista reemplaza `main.innerHTML`.
- **Markdown**: `renderMarkdown(md)` = `marked` + `DOMPurify` + fórmulas. La sintaxis de Obsidian son extensiones de `marked`, así que nunca se procesa dentro de bloques de código:
  - `[[Destino|alias]]` y `[[Destino#sección]]`: se resuelven con el mapa `links` del servidor (`currentLinks`). `resolveLink` hace coincidir la ruta exacta y después el nombre de archivo sin distinguir mayúsculas, como Obsidian. Los inexistentes se ven en rojo y llevan a proponer el artículo.
  - `![[imagen.png|ancho]]`: se resuelve por nombre de archivo en cualquier carpeta con el mapa `embeds` (`currentEmbeds`); si falta se muestra un aviso. `extractLinks` ignora las imágenes.
  - `==resaltado==` y callouts `> [!tipo]` (plegables con `-`/`+`).
  - Fórmulas (`public/math.js`): `$$…$$` en bloque o dentro de un párrafo y `$…$` en línea. `$…$` no se activa con espacio tras el primer `$` ni con un dígito tras el último, para que `$5 y $10` siga siendo texto; `\$` es un dólar literal.
- **Cerebro** (`#brain` en `index.html`, sección «Cerebro y viaje» de `app.js`, `public/graph.js`):
  - Se muestra u oculta con el botón «Cerebro», la × del panel o la tecla G; el estado y el modo (Global / Local) quedan en `localStorage` (`cerebro`, `cerebro-modo`).
  - El grafo sale de `GET /api/graph`; se pide al abrir el panel y se vuelve a pedir en cada `refreshSidebar()` (subidas, fusiones). Si el panel está cerrado no se pide ni se anima.
  - El viaje es una lista de slugs en `localStorage` (`viaje`, máximo 60, sin repetir la nota actual): es de cada lector, no se guarda en el servidor. `views.note` llama a `setFocus(slug)` y el resto de las vistas a `setFocus(null)`.
  - Dibujo: color por carpeta de primer nivel (gris las sueltas), la nota actual en violeta con halo, las visitadas con anillo y número del último paso, y el viaje como flechas curvas, más opacas cuanto más recientes. Local = nota actual, vecinas y notas del viaje.
  - Las posiciones iniciales salen de un hash del slug, así el grafo no cambia de forma en cada recarga. La simulación es O(n²) por paso (~2 ms con 300 notas) y se detiene sola; si el vault crece mucho, ese es el lugar para optimizar.
  - En el canvas los colores se leen de las variables CSS a través de un elemento sonda, porque `light-dark()` no se resuelve con `getPropertyValue`.
- **Portada y carpetas**: las carpetas de primer nivel se muestran como tarjetas; `folderContents(ruta)` calcula subcarpetas y notas a partir de la lista `notes`.

## Estilo visual

Interfaz suave y redondeada, con el violeta de Obsidian como acento, pocas líneas divisorias y columna estrecha; el texto de las notas se lee como un artículo científico.

- **Colores**: variables CSS en `:root` de `public/styles.css`, con `light-dark()` para el modo oscuro. No uses colores sueltos: agregá una variable.
- **Tipografía** (variables, servidas desde `node_modules/@fontsource-variable` en `/vendor/fonts/<nombre>`):
  - `--font-text`: STIX Two Text, solo para `.prose` (el cuerpo de las notas), a 18,5 px con guiones automáticos. Es la tipografía de las publicaciones técnicas y combina con las fórmulas de KaTeX.
  - `--font` / `--font-ui`: IBM Plex Sans, para títulos, tablas, títulos de callouts y toda la interfaz. Llega hasta peso 700: no uses 750 u 800.
  - `--mono`: JetBrains Mono, para código, el editor y los diffs.

## Reglas que no hay que romper

- **Rutas**: todo texto del usuario que se vuelve ruta pasa por `normalizeSlug` (notas) o `normalizeAttachmentPath` (imágenes), que comparten `safeParts`. Nunca armes rutas a mano.
- **HTML**: todo lo generado desde markdown pasa por `DOMPurify`, y todo texto interpolado en plantillas, por `esc()`. La única excepción son las fórmulas: DOMPurify borra el `<semantics>`/`<annotation>` del MathML de KaTeX, así que la extensión deja un marcador `<span data-math="n">` y `renderMarkdown` lo reemplaza después de sanitizar. Es seguro solo porque KaTeX sin `trust` no genera enlaces ni HTML propio: no actives `trust`.
- **Propuestas concurrentes**: toda operación que lee, modifica y guarda una propuesta (`update`, `approve`, `reject`) pasa por `locked(id, …)`, y `save` escribe de forma atómica (temporal + `rename`). Si no, la revisión de IA que termina tarde pisa un rechazo, o una lectura ve un JSON a medias. Usá el mismo patrón si agregás operaciones.
- **IA**: solo `server/ai.js` habla con Claude. Los tests nunca llaman a la API.
- **Autenticación**: no hay; cualquiera puede aprobar. Si se agrega, el punto de entrada son las rutas `approve`/`reject`/`upload` de `app.js`.

## Tests

- `node:test`, sin dependencias extra. `startApp(t)` (en `test/helpers.js`) levanta la app en un puerto libre con directorios temporales y `fakeAI()`, que registra las llamadas en `ai.calls` y puede fallar con `fakeAI({ fail: true })`.
- Después de una acción que encola trabajo de IA, esperá a `idle()` (`app.locals.idle()`) antes de afirmar algo.
- El frontend no tiene tests de navegador: la lógica que valga la pena testear va en un módulo sin DOM, como `public/math.js`.

## Convenciones del repo

- Commits pequeños, uno por pieza lógica, con mensajes en español que expliquen qué cambia y por qué.
- Mantené este archivo al día en el mismo commit que cambia la arquitectura.
