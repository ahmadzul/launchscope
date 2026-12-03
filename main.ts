// LaunchScope: a token launch radar for make.fun's token-radar-01 bounty (Node 22, standard library
// only, no build step: Node runs this TypeScript as it stands).
//
// One run does four things:
//   1. reads the sealed snapshot (the grader mounts it at /input/snapshot.json; --input names a file
//      or a directory holding one, for a local run),
//   2. scores every rankable pre-token protocol with the peer-multiple model in lib/model.ts and
//      refuses to write anything if the board it built would fail the gate's own shape,
//   3. writes the ranked board to board.json and the dashboard's dataset to data.js in the output
//      directory, then copies this repository's dashboard/ and screenshots/ beside them,
//   4. writes dossier.json last, with buildDossier from vendor/makefun-board.ts, the library the
//      scorer rebuilds and compares byte for byte.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));

/** The dossier's text cap, the one number that shapes its bytes. */
const TEXT_MAX_BYTES = 65_536;
/** The gate's screenshot caps, passed so a bad hand-in fails here first, not at the scorer. */
const SHOT_CAPS = { max: 4, max_bytes: 524_288 };
/** The gate's dashboard caps, same reasoning. */
const DASH_CAPS = { max_files: 400, max_bytes: 4_194_304 };
/** A screenshot's name as the gate allows it: letters, digits and . _ -, never a leading dot. */
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of --name on the command line (either spelling), or the fallback when it is absent. */
function flag(name: string, fallback: string): string {
  const pair = `--${name}=`;
  for (let i = 0; i < process.argv.length; i++) {
    const a = process.argv[i]!;
    if (a === `--${name}` && i + 1 < process.argv.length) return process.argv[i + 1]!;
    if (a.startsWith(pair)) return a.slice(pair.length);
  }
  return fallback;
}

function fail(message: string, code: number): never {
  process.stderr.write(`launchscope: ${message}\n`);
  process.exit(code);
}

const inputArg = flag('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model built a board the gate refuses: ${issue}`, 1);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a directory's regular files one level deep into the output, skipping dot names. */
function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

const dashFiles = copyFlat(join(repoDir, 'dashboard'), join(outDir, 'dashboard'));
if (!dashFiles.includes('index.html')) fail('dashboard/ holds no index.html: the page is half the entry', 1);

const shots = copyFlat(join(repoDir, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > SHOT_CAPS.max) {
  fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4 (the board, a detail view, a filtered view)`, 1);
}
for (const name of shots) {
  if (!SHOT_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
}

// The dossier goes last: it is built from the dashboard and screenshots as they now stand in /output.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SHOT_CAPS, dashboard: DASH_CAPS }),
);

process.stdout.write(
  `launchscope: ${snapshot.protocols.length} protocols read, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} pre-token rows ranked (${radar.stats.early} of them beyond the watchlist), ` +
    `${radar.stats.live_total} live-token protocols set aside as peers\n` +
    `launchscope: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images) and dossier.json to ${outDir}\n`,
);
