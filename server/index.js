import { createApp } from "./app.js";

const port = Number(process.env.PORT) || 3000;
// VAULT_DIR / DATA_DIR permiten apuntar a otra bóveda (por defecto ./vault y ./data).
const app = createApp({
  ...(process.env.VAULT_DIR && { vaultDir: process.env.VAULT_DIR }),
  ...(process.env.DATA_DIR && { dataDir: process.env.DATA_DIR }),
});
app.listen(port, () => console.log(`Wiki en http://localhost:${port}`));
