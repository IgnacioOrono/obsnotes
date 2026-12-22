# ObsNotes

Visor web para leer apuntes escritos en [Obsidian](https://obsidian.md). Cada materia es una carpeta de notas: se navegan por carpetas, se siguen los enlaces `[[...]]` entre notas y se busca en todo el contenido. Es de solo lectura: los apuntes se escriben en Obsidian y la app solo los muestra.

![Una nota de ObsNotes, con el árbol de carpetas a la izquierda y el Brain a la derecha](docs/captura.png)

## Qué hace

- **Markdown de Obsidian**: enlaces `[[nota]]` y `[[nota|alias]]`, imágenes `![[imagen.png]]`, callouts `> [!info]`, `==resaltado==` y fórmulas LaTeX con `$…$` y `$$…$$`.
- **Código**: los archivos de Python, Haskell, Prolog, Wollok y texto se muestran como notas, con colores, números de línea y un botón para copiar. Los bloques de código del markdown se resaltan igual.
- **Búsqueda**: sin importar tildes ni mayúsculas, con las coincidencias resaltadas.
- **Brain**: un grafo que se arma a medida que se leen notas. Cada nota abierta es un punto, y dos notas quedan unidas cuando una enlaza a la otra.
- **Conexiones**: al lado de cada nota, cuántas otras notas están unidas a ella por enlaces.
- Modo claro y oscuro, según el sistema.

## Cómo usarlo

Hace falta [Node.js](https://nodejs.org) 20 o más nuevo.

```bash
npm install
npm run dev
```

Queda en http://localhost:3000. Los apuntes van en la carpeta `vault/`, con la misma estructura que en Obsidian:

```
vault/
├── materias.json              (opcional)
├── Sistemas Operativos/
│   ├── Índice.md
│   └── Clases/
│       └── 2026-04-13 - Procesos.md
└── adjuntos/
    └── diagrama.png
```

- Las carpetas de primer nivel son las materias. En `materias.json` se puede anotar el año en que se cursó cada una: `{ "Sistemas Operativos": { "año": 2026 } }`.
- Las imágenes se encuentran por nombre, estén en la carpeta que estén, como en Obsidian.
- Los cambios en los apuntes se ven al recargar la página, sin reiniciar.

| Variable | Para qué |
|---|---|
| `PORT` | Puerto del servidor (por defecto, 3000). |
| `VAULT_DIR` | Otra carpeta de apuntes en lugar de `vault/`. |

## Publicar en GitHub Pages

GitHub Pages solo sirve archivos, así que primero se genera una versión estática que funciona sin servidor:

```bash
npm run build
```

Eso deja el sitio en `dist/`. Solo incluye las imágenes que alguna nota muestra. Para publicarlo:

1. Crear un repositorio en GitHub y subir el contenido de `dist/`.
2. En el repositorio, ir a **Settings → Pages**, elegir **Deploy from a branch** y la rama `main`, carpeta `/ (root)`.
3. A los pocos minutos queda en `https://<usuario>.github.io/<repositorio>/`.

Para actualizarlo, volver a correr `npm run build` y subir de nuevo el contenido de `dist/`. Todo lo que queda en `dist/` es público.

## Desarrollo

```bash
npm test
```

Express y JavaScript sin bundler. El resaltado de código, la búsqueda y el grafo son propios y no tienen dependencias. [marked](https://marked.js.org), [DOMPurify](https://github.com/cure53/DOMPurify) y [KaTeX](https://katex.org) se sirven desde `node_modules`.
