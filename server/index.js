import { createApp } from "./app.js";

const port = Number(process.env.PORT) || 3000;
// VAULT_DIR permite apuntar a otra bóveda (por defecto ./vault).
const app = createApp(process.env.VAULT_DIR ? { vaultDir: process.env.VAULT_DIR } : {});
app.listen(port, () => console.log(`Wiki en http://localhost:${port}`));
