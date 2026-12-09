// Rebuilds web/vendor/sparrow/ from this crate. Not run by CI or the tests (they use the committed files).
// Needs Rust, `rustup target add wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.130 --locked`; wasm-opt if present.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = fileURLToPath(new URL('../../web/vendor/sparrow', import.meta.url));
const env = { ...process.env };
const rust = 'E:\\Softwares\\rust'; // the build PC (CLAUDE.md); elsewhere cargo is on PATH
if (existsSync(rust)) {
  env.CARGO_HOME ||= join(rust, 'cargo');
  env.RUSTUP_HOME ||= join(rust, 'rustup');
  const path = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[path] = join(rust, 'cargo', 'bin') + delimiter + env[path];
}
const run = (cmd, args, opts) => execFileSync(cmd, args, { cwd: here, env, stdio: 'inherit', ...opts });

run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown']);
run('wasm-bindgen', ['--target', 'web', '--no-typescript', '--out-dir', out, join('target', 'wasm32-unknown-unknown', 'release', 'sparrow_wasm.wasm')]);
const wasm = join(out, 'sparrow_wasm_bg.wasm');
try {
  run('wasm-opt', ['-O3', wasm, '-o', wasm]);
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  console.log('wasm-opt not found: skipped');
}

// each dependency's own licence file, from the sources cargo built
const { packages } = JSON.parse(run('cargo', ['metadata', '--format-version', '1'], { stdio: 'pipe', encoding: 'utf8', maxBuffer: 1 << 26 }));
for (const name of ['sparrow', 'jagua-rs']) {
  let dir = dirname(packages.find((p) => p.name === name).manifest_path);
  let file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  if (!file) { dir = dirname(dir); file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f)); } // a workspace member: the file is one up
  if (file) copyFileSync(join(dir, file), join(out, `LICENSE-${name}`));
  else console.log(`no licence file in ${name}'s source: LICENSE-${name} left as it is`);
}
console.log(`built ${wasm}: ${statSync(wasm).size} bytes`);
