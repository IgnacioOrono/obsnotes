# ObsNotes

Visor de apuntes estilo Obsidian, de solo lectura. Cada materia es una carpeta de notas en `vault/`: se leen, se buscan y se navegan por sus enlaces `[[...]]`, pero no se editan desde la app.

La interfaz, los comentarios y los mensajes de commit van en español rioplatense.

## Uso

```bash
npm install
npm run dev        # servidor con recarga (PORT, por defecto 3000)
npm start          # igual, sin recarga
npm test           # todos los tests
npm run build      # sitio estático en dist/, para GitHub Pages
```

- `PORT` y `VAULT_DIR` (otra carpeta de apuntes) se leen al arrancar.
- Un solo archivo de tests: `node --test test/vault.test.js`; por nombre: `node --test --test-name-pattern="carpeta"`.
- Si `npm run dev` muestra algo viejo, reiniciarlo: `node --watch` a veces no detecta los cambios.

### Publicar en GitHub Pages

`npm run build` genera `dist/` y su contenido se sube al repo del sitio (aparte de este). El vault no está en git, así que el build se hace local y no en GitHub Actions. Todo lo que queda en `dist/` es público: revisar los apuntes nuevos antes de publicar.

## Estructura

| Archivo | Qué hace |
|---|---|
| `server/index.js` | Lee las variables de entorno y levanta el servidor. |
| `server/app.js` | Rutas HTTP (todas de lectura), archivos estáticos y dependencias del navegador (`VENDOR`). |
| `server/vault.js` | Lectura del vault y funciones puras de rutas y enlaces (`normalizeSlug`, `resolveLink`, `linkIndex`, `noteDetails`, `countConnections`…). |
| `server/search.js` | Búsqueda sin tildes ni mayúsculas. La usan el servidor y el sitio estático. |
| `scripts/build.js` | Genera el sitio estático. |
| `public/app.js` | La página: router por hash, vistas, markdown, árbol de carpetas, búsqueda y Brain. |
| `public/math.js` | Fórmulas LaTeX con KaTeX. |
| `public/highlight.js` | Resaltado de Python, Haskell, Prolog, Wollok y C. |
| `public/graph.js` | El Brain: grafo de las notas que abrió el lector. |
| `public/styles.css` | Estilos. |

## Apuntes (`vault/`)

- `*.md`: notas en markdown de Obsidian. El slug es la ruta sin `.md` (`Materia/Carpeta/Nota`).
- `*.py`, `*.hs`, `*.pl`, `*.wlk`, `*.wtest`, `*.wpgm`, `*.txt`: código que se muestra resaltado y nunca se ejecuta. El slug conserva la extensión. No se buscan enlaces dentro del código (`[[1, 2]]` en Python no es un enlace). Para sumar un lenguaje: `CODE_LANGS` en `vault.js`, `CODE_NAMES` en `app.js` y `LANGS` en `highlight.js`.
- Imágenes: png, jpg, gif, webp, avif y bmp. SVG no, porque puede llevar scripts.
- `materias.json` (opcional): año de cursada de cada materia, `{ "Sistemas Operativos": { "año": 2026 } }`.
- Las notas se ordenan en orden natural: `4_12` va antes que `10_01`.

## API

| Ruta | Devuelve |
|---|---|
| `GET /api/notes` | Todas las notas con su cantidad de conexiones. |
| `GET /api/note?slug=` | Una nota con sus enlaces e imágenes resueltos y las notas que la enlazan. |
| `GET /api/folders` | Los años de `materias.json`. |
| `GET /api/search?q=` | Notas que contienen todas las palabras, con un fragmento resaltado. |
| `GET /files/<ruta>` | Una imagen del vault. |

El sitio estático tiene las mismas respuestas en archivos JSON (`data/`). Las genera `build.js` con las mismas funciones que la API, y `api()` en `app.js` elige de dónde leer. Por eso las rutas del frontend son relativas (sin `/` al principio): Pages sirve el sitio en `/<repo>/`.

## Reglas

- **Rutas**: todo texto que se convierte en ruta pasa por `normalizeSlug` o `normalizeAttachmentPath`. No armar rutas a mano.
- **HTML**: el markdown pasa por DOMPurify y el texto interpolado por `esc()`. Las fórmulas se insertan después de sanitizar (DOMPurify rompe el MathML de KaTeX), lo cual es seguro solo con KaTeX sin `trust`.
- **Solo lectura**: ninguna ruta escribe en disco. Si alguna vez se agrega una, necesita autenticación.
- **Dependencias del navegador**: desde `node_modules`, agregándolas a `VENDOR`. Nunca desde un CDN.
- **Estilo**: colores en variables de `:root` (con `light-dark()` para el modo oscuro), nunca sueltos. Tipografías: STIX Two Text para el texto de las notas, IBM Plex Sans (hasta peso 700) para la interfaz y JetBrains Mono para el código.

## Tests

- `node:test`, sin dependencias extra. `startApp(t)` (`test/helpers.js`) levanta la app con un vault temporal.
- El frontend no tiene tests de navegador: la lógica que vale la pena testear va en módulos sin DOM (`math.js`, `highlight.js`, `graph.js`).

## Commits

- Chicos, uno por cambio, con un mensaje que explique qué cambia y por qué.
- Si un cambio modifica algo de lo que describe este archivo, actualizarlo en el mismo commit.
