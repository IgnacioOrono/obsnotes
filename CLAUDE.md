# ObsNotes

Visor de apuntes estilo Obsidian, de solo lectura. Qué hace y cómo se usa está en el [README](README.md); acá va lo necesario para trabajar en el código.

## Comandos

```bash
npm install
npm run dev        # servidor con recarga (PORT, por defecto 3000)
npm start          # igual, sin recarga
npm test           # todos los tests
npm run build      # sitio estático en dist/, para GitHub Pages
```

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
- Imágenes: png, jpg, gif, webp, avif y bmp.
- `materias.json` (opcional): año de cursada de cada materia, `{ "Sistemas Operativos": { "año": 2026 } }`.

## API

| Ruta | Devuelve |
|---|---|
| `GET /api/notes` | Todas las notas con su cantidad de conexiones. |
| `GET /api/note?slug=` | Una nota con sus enlaces e imágenes resueltos y las notas que la enlazan. |
| `GET /api/folders` | Los años de `materias.json`. |
| `GET /api/search?q=` | Notas que contienen todas las palabras, con un fragmento resaltado. |
| `GET /files/<ruta>` | Una imagen del vault. |

El sitio estático tiene las mismas respuestas en archivos JSON (`data/`). Las genera `build.js` con las mismas funciones que la API, y `api()` en `app.js` elige de dónde leer.

## Reglas

- **Rutas**: todo texto que se convierte en ruta pasa por `normalizeSlug` o `normalizeAttachmentPath`. No armar rutas a mano.
- **HTML**: el markdown pasa por DOMPurify y el texto interpolado por `esc()`. Las fórmulas se insertan después de sanitizar (DOMPurify rompe el MathML de KaTeX), lo cual es seguro solo con KaTeX sin `trust`.
- **Solo lectura**: ninguna ruta escribe en disco. Si alguna vez se agrega una, necesita autenticación.
- **Dependencias del navegador**: desde `node_modules`, agregándolas a `VENDOR`. Nunca desde un CDN.
- **Estilo**: colores en variables de `:root` (con `light-dark()` para el modo oscuro), nunca sueltos. Tipografías: STIX Two Text para el texto de las notas, IBM Plex Sans (hasta peso 700) para la interfaz y JetBrains Mono para el código.

