// Copies browser libraries that bundlers can't process into public/vendor, so
// the app can load them at runtime as plain static files.
//
// - libraw-wasm (camera RAW decoding) spawns pthread workers that import their
//   own module; Turbopack follows that cycle forever.
// - @ffmpeg/ffmpeg builds its worker URL from a runtime value, which Turbopack
//   rejects at build time.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "public", "vendor");
rmSync(vendor, { recursive: true, force: true });

function copy(fromDir, toName, files) {
  const to = join(vendor, toName);
  mkdirSync(to, { recursive: true });
  for (const file of files) cpSync(join(root, "node_modules", fromDir, file), join(to, file));
}

copy("libraw-wasm/dist", "libraw", ["index.js", "worker.js", "libraw.js", "libraw.wasm"]);
const ffmpegDir = "@ffmpeg/ffmpeg/dist/esm";
copy(ffmpegDir, "ffmpeg", readdirSync(join(root, "node_modules", ffmpegDir)).filter((f) => f.endsWith(".js")));
