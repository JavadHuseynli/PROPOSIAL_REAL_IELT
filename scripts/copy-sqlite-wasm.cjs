// Copies the SQLite WebAssembly build into public/sqlite so the offline answer worker can load it.
const fs = require("fs");
const path = require("path");

const src = path.join(__dirname, "..", "node_modules", "@sqlite.org", "sqlite-wasm", "dist");
const dest = path.join(__dirname, "..", "public", "sqlite");
fs.mkdirSync(dest, { recursive: true });
for (const file of ["index.mjs", "sqlite3.wasm"]) {
  fs.copyFileSync(path.join(src, file), path.join(dest, file));
}
console.log("sqlite-wasm copied to public/sqlite");
