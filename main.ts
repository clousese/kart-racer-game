// Turbo Tumble GP — make.fun entry point (Node 22+, standard library only).
//
// The grader runs `node /bot/main.ts` with cwd=/ and /bot read-only, so
// this file finds its own directory from import.meta.url (never cwd),
// clears only the *contents* of the output directory (which is
// pre-created and root-owned — never deleted, renamed or chmod'ed),
// copies game/ and screenshots/ across with normalised permissions, and
// writes dossier.json with the vendored make.fun library.
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play it:    node serve.ts   →   http://localhost:8080

import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

// Copy a tree, forcing directories to 0755 and files to 0644 regardless
// of the (possibly read-only 0444/0555) source modes.
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  const entries = readdirSync(from, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst);
    } else if (entry.isFile()) {
      copyFileSync(src, dst);
      chmodSync(dst, 0o644);
    }
    // Symlinks and special files are skipped: the dossier only accepts
    // plain files, and this repo contains none.
  }
}

// Prepare the output directory: create it if missing (local runs), then
// empty its contents without touching the directory itself.
mkdirSync(outputDir, { recursive: true });
for (const name of readdirSync(outputDir)) {
  rmSync(join(outputDir, name), { recursive: true, force: true });
}

copyTree(join(repoDir, 'game'), join(outputDir, 'game'));
if (existsSync(join(repoDir, 'screenshots'))) {
  copyTree(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'));
} else {
  mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
  chmodSync(join(outputDir, 'screenshots'), 0o755);
}

// Caps mirror the scorer's gate: text budget for the dossier, at most 4
// screenshots of 256 KiB, and sane limits on the game tree.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(outputDir, caps);
  const dossierPath = join(outputDir, 'dossier.json');
  writeFileSync(dossierPath, dossier);
  chmodSync(dossierPath, 0o644);
  const shotCount = readdirSync(join(outputDir, 'screenshots')).length;
  const gameBytes = statSync(join(outputDir, 'game', 'index.html')).size;
  console.log(
    `Turbo Tumble GP: wrote game/ (${gameBytes} byte index), ` +
    `${shotCount} screenshots and dossier.json (${dossier.length} bytes) to ${outputDir}`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: dossier refused: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
