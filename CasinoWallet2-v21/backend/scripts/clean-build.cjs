const fs = require("node:fs");
const path = require("node:path");
// Solo elimina el código generado. Nunca toca data, .env ni respaldos.
fs.rmSync(path.resolve(__dirname, "../build"), {
  recursive: true,
  force: true
});
