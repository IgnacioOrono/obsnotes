# CLAUDE.md — ObsNotes

Guía para Claude Code (claude.ai/code) al trabajar en este repositorio. Está ordenada de lo general a lo particular: qué es, cómo se corre, dónde está cada cosa y qué reglas no hay que romper.

## Qué es

Proyecto de práctica con agentes de IA: **ObsNotes**, un visor de los apuntes del dueño estilo Obsidian (cada materia es una carpeta de notas). Solo muestra los apuntes: no hay edición, propuestas, historial ni IA. (Las propuestas estilo Wikipedia con revisión de Claude y el resumen de IA existieron y se quitaron; están en la historia de git.)

- La app es de solo lectura: el dueño pone sus apuntes (carpetas de Obsidian con `.md` e imágenes) en `vault/` por fuera de la app, y se ven al recargar, sin reiniciar. No hay ninguna ruta que escriba en disco. (Hubo subida de archivos y carpetas desde la UI; se quitó y está en la historia de git.)
- Un panel lateral, el **Brain**, arma un grafo a medida que el lector abre notas, como la vista de grafo de Obsidian: cada nota abierta se marca como un nodo y, cuando dos notas abiertas se referencian con `[[...]]`, aparece la unión.
- La interfaz y los mensajes de commit están en español rioplatense ("subí", "usá").

## Comandos

```bash
npm install
npm run dev                          # servidor con recarga en http://localhost:3000
npm start                            # igual, sin recarga
npm test                             # todos los tests (node:test, test/*.test.js)
node --test test/vault.test.js       # un solo archivo
node --test --test-name-pattern="carpeta"   # tests que coincidan con un nombre
```

- Variables de entorno: `PORT` y `VAULT_DIR` (otra bóveda). Se leen al arrancar.
- `npm run dev` usa `node --watch`, que a veces no se entera de los cambios: si el navegador muestra algo viejo (rutas que dan 404), reiniciá el servidor.
- No hay build, bundler ni linter: el frontend es JS vanilla (módulos ES) servido tal cual. Una dependencia nueva para el navegador se sirve desde `node_modules` con un `app.use("/vendor/…")` en `server/app.js`, nunca desde un CDN.

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `server/index.js` | Solo lee las variables de entorno y hace `listen`. |
| `server/app.js` | `createApp({ vaultDir, logger })`: todas las rutas HTTP (solo lectura), los estáticos y `/vendor/*`. |
| `server/vault.js` | Notas y adjuntos en disco. Funciones puras de rutas y enlaces: `normalizeSlug`, `normalizeAttachmentPath`, `extractLinks`, `extractEmbeds`, `resolveLink`, `resolveAttachment`, `linkIndex` (los enlaces resueltos de cada nota, calculados una vez), `countConnections`, `noteDetails` (la respuesta de `GET /api/note`: enlaces, imágenes y backlinks), `titleOf`, `codeLanguage` y `naturalCompare`. |
| `server/search.js` | Búsqueda, pura y testeada: `fold` (sin tildes ni mayúsculas, mismo largo), `plainText` (markdown → texto) y `searchNotes` (el código se busca tal cual, sin `plainText`). |
| `public/index.html` | Estructura fija: barra lateral (marca, búsqueda, árbol), `<main>` y el panel Brain. |
| `public/app.js` | SPA: router por hash, vistas, extensiones de `marked` para la sintaxis de Obsidian, árbol de carpetas, búsqueda y Brain. |
| `public/math.js` | Extensiones de `marked` para LaTeX. No usa el DOM, así que se testea en node. |
| `public/highlight.js` | Resaltado de sintaxis de Python, Haskell, Prolog, Wollok y C (`tokenize`, `highlightCode`): una expresión regular por lenguaje (definida en `LANGS`) parte el texto en piezas y cada una va en un `<span class="tok-…">`, todo escapado. Sin DOM ni dependencias, testeado. |
| `public/graph.js` | El Brain: `rememberNote` y `brainGraph` (qué se abrió y qué uniones hay), `createSimulation` (fuerzas), todos sin DOM y testeados, y `mountGraph` (dibujo en `<canvas>` e interacción). |
| `public/styles.css` | Todo el estilo. Colores en variables de `:root`. |
| `test/` | `api.test.js` (HTTP de punta a punta), `vault.test.js`, `search.test.js`, `math.test.js`, `highlight.test.js`, `graph.test.js`; `helpers.js` trae `startApp`. |

## Datos: todo en archivos, sin base de datos

Todo está en `vault/` (en `.gitignore`). `data/` es de versiones anteriores y ya no se lee.

- `vault/**/*.md`: los artículos, markdown plano compatible con Obsidian. El **slug** es la ruta relativa sin `.md` (`Carpeta/Nota`). Las carpetas no se guardan aparte: salen de los slugs.
- `vault/**/*.{py,hs,pl,wlk,wtest,wpgm,txt}`: archivos de código (Python, Haskell, Prolog, Wollok y los datos de texto que usan), que se muestran como notas de solo lectura. El slug **conserva la extensión** (`Clases/4_12.py`) y el título es el nombre del archivo. `codeLanguage` decide cuáles son (`CODE_LANGS` en `vault.js`): para sumar otro lenguaje se agrega ahí y en `CODE_NAMES` de `app.js`. Nunca se analizan sus enlaces (`linksOf`), porque Python como `[[1, 2]]` parecería un `[[enlace]]`; una nota sí puede enlazarlos (`[[4_12.py]]`).
- `vault/materias.json` (opcional, escrito a mano): datos de las carpetas de primer nivel, por ahora el año en que se cursó cada materia: `{ "Sistemas Operativos": { "año": 2026 } }`. `folderInfo` en `vault.js` lo lee en cada pedido y descarta lo que no sea un año entero; si falta o está mal escrito devuelve `{}`. No es una nota.
- Las notas se ordenan con `naturalCompare` (en español y con números por su valor: `4_12` antes que `10_01`).
- `vault/**/*.{png,jpg,gif,webp,avif,bmp}`: imágenes adjuntas. SVG queda afuera a propósito porque puede llevar scripts.

## API

| Ruta | Qué hace |
|---|---|
| `GET /api/notes` | `[{ slug, title, connections }]` de todas las notas. `connections` = cuántas notas distintas están unidas a esta por un `[[enlace]]` en cualquier dirección (`countConnections` en `vault.js`, la misma idea que las uniones del Brain). |
| `GET /api/note?slug=` | La nota (`slug`, `title`, `content` y, si es código, `code`: `"python"`, `"haskell"`, `"prolog"`, `"wollok"` o `"text"`) con `links` (destino → slug o `null`), `embeds` (imagen → ruta o `null`) y `backlinks`. |
| `GET /api/folders` | `{ carpeta: { año } }` desde `vault/materias.json`. |
| `GET /api/search?q=` | `[{ slug, title, snippet, highlights: [[inicio, fin]…] }]`. Todas las palabras tienen que aparecer (título, ruta o texto), sin importar tildes ni mayúsculas; primero las que coinciden en el título. El fragmento es texto plano, sin el título. |
| `GET /files/<ruta>` | Sirve una imagen del vault. |

## Frontend (`public/app.js`)

- **Router por hash** (`route()` → objeto `views`): `#/`, `#/folder/<ruta>`, `#/note/<slug>`, `#/search?q=`. Cada vista reemplaza `main.innerHTML`.
- **Código**: si la nota trae `code`, `views.note` lo muestra en un `<figure class="code-file">` con una barra (lenguaje y cantidad de líneas) y las líneas numeradas por CSS (`.numbered .line::before`). `highlightCode` (`public/highlight.js`) escapa todo el texto y lo resalta con colores según el lenguaje; un `.txt` solo se escapa. Para sumar un lenguaje se agrega su definición en `LANGS` y su alias en `ALIASES`. No pasa por `marked` ni se ejecuta nada. Los bloques de código del markdown (```` ```python ````, `haskell`, `prolog`, `wollok`, `c` y sus alias cortos) usan el mismo resaltador, desde el `renderer.code` de `marked`; los de otros lenguajes quedan sin colores.
- **Copiar código**: todo bloque de código tiene un botón «Copiar» (`COPY_BUTTON`): en la barra de los `.py`/`.txt` y, en los bloques de markdown, arriba a la derecha (`addCopyButtons` los envuelve en `.code-block` después de armar la nota; aparece al pasar el mouse). Un solo listener en `main` copia el `textContent` del `<pre>`, que no lleva los números de línea porque son `::before`. `copyText` usa `navigator.clipboard` y, fuera de un contexto seguro (http desde otra máquina), un `<textarea>` con `execCommand("copy")`.
- **Markdown**: `renderMarkdown(md)` = `marked` + `DOMPurify` + fórmulas. La sintaxis de Obsidian son extensiones de `marked`, así que nunca se procesa dentro de bloques de código:
  - `[[Destino|alias]]` y `[[Destino#sección]]`: se resuelven con el mapa `links` del servidor (`currentLinks`). `resolveLink` hace coincidir la ruta exacta y después el nombre de archivo sin distinguir mayúsculas, como Obsidian. Los inexistentes se ven en rojo y no son enlaces.
  - `![[imagen.png|ancho]]`: se resuelve por nombre de archivo en cualquier carpeta con el mapa `embeds` (`currentEmbeds`); si falta se muestra un aviso. `extractLinks` ignora las imágenes.
  - `==resaltado==` y callouts `> [!tipo]` (plegables con `-`/`+`).
  - Fórmulas (`public/math.js`): `$$…$$` en bloque o dentro de un párrafo y `$…$` en línea. `KATEX_MACROS` agrega comandos que Obsidian (MathJax) acepta y KaTeX no, como `\displaylines`. `$…$` no se activa con espacio tras el primer `$` ni con un dígito tras el último, para que `$5 y $10` siga siendo texto; `\$` es un dólar literal.
- **Brain** (`#brain` en `index.html`, sección «Brain» de `app.js`, `public/graph.js`):
  - No pide nada al servidor: `views.note` llama a `setFocus({ slug, title, links })` con los enlaces ya resueltos que trae `GET /api/note`, y el resto de las vistas a `setFocus(null)`.
  - La memoria (`localStorage` `cerebro-notas`: `{ slug: { title, links } }`) es de cada lector. Nodos = notas abiertas; uniones = pares de notas abiertas en que una enlaza a la otra, sin dirección. Reabrir una nota actualiza sus enlaces. Las notas que ya no están en `notes` no se dibujan.
  - Una nota nueva aparece al lado de una vecina ya marcada o, si no tiene, de la nota anterior, creciendo con una onda; una unión nueva se dibuja creciendo desde la nota recién abierta. Al cargar la página no hay animación.
  - Panel visible por defecto en pantallas anchas; se oculta con la × o la tecla G (queda en `localStorage` `cerebro`; las claves conservan el nombre viejo para no perder lo marcado). ↺ borra la memoria y ⤢ encuadra todo.
  - Dibujo: color por carpeta de primer nivel (gris las sueltas), la nota actual en violeta con halo, y la cámara la sigue hasta que el usuario mueve la vista. Clic abre, arrastre mueve, rueda acerca.
  - La simulación es O(n²) por paso (~2 ms con 300 notas) y se detiene sola.
  - En el canvas los colores se leen de las variables CSS a través de un elemento sonda, porque `light-dark()` no se resuelve con `getPropertyValue`.
- **Búsqueda**: busca mientras se escribe (pausa de 200 ms), Enter al instante, Escape limpia. Solo la primera búsqueda agrega una entrada al historial; las siguientes la reemplazan. `route()` no le saca el foco al campo de búsqueda (antes lo hacía y se perdía lo que se seguía escribiendo). Los resultados resaltan con `<mark>` las posiciones que manda el servidor (`highlight()`).
- **Árbol de la barra lateral** (`buildTree`, `markCurrent`): las carpetas arrancan cerradas y se abre solo la que se toca. Dentro de cada carpeta, las notas sueltas van antes que las subcarpetas (también en la vista de carpeta), para que una nota principal como un «(main)» o un «Índice» quede arriba. Las que abre el lector se recuerdan en `localStorage` (`carpetas-abiertas`, vía el evento `toggle` escuchado en captura). Al abrir una nota o una carpeta se despliega el camino hasta ella con `data-auto`, que no se guarda.
- **Portada y carpetas**: las carpetas de primer nivel se muestran como tarjetas. En la vista de una carpeta van primero las notas y después las subcarpetas; si hay de las dos, cada bloque lleva su subtítulo («Notas», «Carpetas») y la lista tiene margen abajo para no pegarse a las tarjetas. `folderContents(ruta)` calcula subcarpetas y notas a partir de la lista `notes`. El año de cursada (`folderInfo`, de `GET /api/folders`, que `refreshSidebar` pide junto con las notas) se ve tenue debajo del nombre, en la tarjeta de la portada y bajo el título de la carpeta.
- **Conexiones**: `connBadge(n)` muestra el número de conexiones como una pastilla al lado de cada nota en el árbol, las listas y los resultados de búsqueda; las que tienen 0 se ven tenues (notas aisladas).

## Estilo visual

Interfaz suave y redondeada, con el violeta de Obsidian como acento, pocas líneas divisorias y columna estrecha; el texto de las notas se lee como un artículo científico.

- **Colores**: variables CSS en `:root` de `public/styles.css`, con `light-dark()` para el modo oscuro. No uses colores sueltos: agregá una variable.
- **Código**: todo `<pre>` es un panel oscuro tipo editor (`--code-bg`, también en modo claro, para que se distinga del texto), con colores pastel por tipo de pieza (`--tok-keyword`, `--tok-string`…; las clases `.tok-*` salen de `highlight.js`).
- **Tipografía** (variables, servidas desde `node_modules/@fontsource-variable` en `/vendor/fonts/<nombre>`):
  - `--font-text`: STIX Two Text, solo para `.prose` (el cuerpo de las notas), a 18,5 px con guiones automáticos. Es la tipografía de las publicaciones técnicas y combina con las fórmulas de KaTeX.
  - `--font` / `--font-ui`: IBM Plex Sans, para títulos, tablas, títulos de callouts y toda la interfaz. Llega hasta peso 700: no uses 750 u 800.
  - `--mono`: JetBrains Mono, para el código.

## Reglas que no hay que romper

- **Rutas**: todo texto del usuario que se vuelve ruta pasa por `normalizeSlug` (notas) o `normalizeAttachmentPath` (imágenes), que comparten `safeParts`. Nunca armes rutas a mano.
- **HTML**: todo lo generado desde markdown pasa por `DOMPurify`, y todo texto interpolado en plantillas, por `esc()`. La única excepción son las fórmulas: DOMPurify borra el `<semantics>`/`<annotation>` del MathML de KaTeX, así que la extensión deja un marcador `<span data-math="n">` y `renderMarkdown` lo reemplaza después de sanitizar. Es seguro solo porque KaTeX sin `trust` no genera enlaces ni HTML propio: no actives `trust`.
- **Solo lectura**: ninguna ruta escribe en el vault. Si algún día se agrega una, va a necesitar autenticación, porque hoy no hay.

## Tests

- `node:test`, sin dependencias extra. `startApp(t)` (en `test/helpers.js`) levanta la app en un puerto libre con un vault temporal y da `req` y `write` (escribe archivos directo en ese vault).
- El frontend no tiene tests de navegador: la lógica que valga la pena testear va en un módulo sin DOM, como `public/math.js`.

## Convenciones del repo

- Commits pequeños, uno por pieza lógica, con mensajes en español que expliquen qué cambia y por qué.
- Mantené este archivo al día en el mismo commit que cambia la arquitectura.
