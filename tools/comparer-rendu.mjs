// Compare le rendu de la copie de travail à celui d'une révision git, pixel à pixel : pour
// prouver qu'une optimisation ne change pas l'image, ou mesurer ce qu'un réglage change.
//
// usage : node tools/comparer-rendu.mjs [--ref <révision>] [--tolerance <n>] [--graine <n>] [--sortie <dossier>] [vue...]
//   --ref : la révision de référence (HEAD par défaut), exportée par `git archive` dans un
//   dossier temporaire, servie à côté de la copie de travail.
//   --tolerance : écart (sur 255) qu'un pixel peut avoir sans faire échouer la vue (2 par défaut).
//   --graine : graine de Math.random, la même des deux côtés (1 par défaut).
//   --sortie : où écrire les captures (sinon un dossier temporaire, hors du dépôt).
//   vue : comme pour capturer.mjs ; sans vue, toutes les vues de référence (tools/vues.json).
//
// Les deux versions sont capturées dans le même Chrome sans interface, en WebGL logiciel
// (reproductible), avec le même hasard. Pour chaque vue : écart maximal, écart moyen, part des
// pixels au-delà de la tolérance, et une image des différences. Sortie 1 si une vue dépasse la
// tolérance ou si la console d'une version relève une erreur (la capture n'est alors pas sûre).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Chrome, ROOT, captureView, consoleErrors, openForViews, serve, viewsFrom } from './chrome.mjs';
import { comparePngs, decodePng, encodePng } from './png.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ref: { type: 'string', default: 'HEAD' },
    tolerance: { type: 'string', default: '2' },
    graine: { type: 'string', default: '1' },
    sortie: { type: 'string' },
  },
});
const tolerance = Number(values.tolerance);
if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error(`--tolerance : nombre attendu, pas « ${values.tolerance} »`);
const views = viewsFrom(positionals);

const revision = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', '--quiet', `${values.ref}^{commit}`], { encoding: 'utf8' });
if (revision.status !== 0) throw new Error(`révision git inconnue : ${values.ref}`);
const commit = revision.stdout.trim();

const out = values.sortie ?? mkdtempSync(join(tmpdir(), 'beausejour-comparer-'));
const source = join(out, 'source-ref');
const sides = [
  { name: `ref (${values.ref}, ${commit.slice(0, 7)})`, dir: source, captures: join(out, 'ref') },
  { name: 'copie de travail', dir: ROOT, captures: join(out, 'copie') },
];
for (const dir of [source, ...sides.map((side) => side.captures), join(out, 'ecarts')]) mkdirSync(dir, { recursive: true });
console.log(`Dossier de travail : ${out}`);

/** Exporte la révision dans `dir` : `git archive <commit> | tar -x`. */
async function exportRevision(dir) {
  const archive = spawn('git', ['-C', ROOT, 'archive', commit], { stdio: ['ignore', 'pipe', 'inherit'] });
  const tar = spawn('tar', ['-x', '-C', dir], { stdio: ['pipe', 'inherit', 'inherit'] });
  archive.stdout.pipe(tar.stdin);
  const codes = await Promise.all([archive, tar].map((child) => new Promise((done) => child.on('close', done))));
  if (codes.some((code) => code !== 0)) throw new Error(`export de ${values.ref} impossible (git archive | tar)`);
}

/**
 * Capture toutes les vues d'une version, écrites dans son dossier et gardées dans `side.pngs` ;
 * renvoie les erreurs de sa console.
 */
async function captureSide(chrome, side) {
  const server = await serve(side.dir);
  const errorsBefore = consoleErrors(chrome).length;
  side.pngs = new Map();
  try {
    await openForViews(chrome, server.origin);
    for (const view of views) {
      const png = await captureView(chrome, view);
      writeFileSync(join(side.captures, `${view.name}.png`), png);
      side.pngs.set(view.name, png);
    }
  } finally {
    await server.close();
  }
  return consoleErrors(chrome).slice(errorsBefore);
}

const format = (n, digits) => n.toFixed(digits).replace('.', ',');
let failed = false;
await exportRevision(source);
const chrome = await Chrome.launch({ seed: values.graine });
try {
  for (const side of sides) {
    const errors = await captureSide(chrome, side);
    for (const { text } of errors) console.error(`console (${side.name}) : ${text}`);
    if (errors.length > 0) failed = true;
  }
} finally {
  await chrome.close();
  await rm(source, { recursive: true, force: true });
}

console.log(`\nTolérance : ${tolerance}/255, graine ${values.graine}. Écart d'un pixel : le plus grand en rouge, vert, bleu.`);
console.log('vue          écart max   écart moyen   pixels au-delà');
for (const view of views) {
  const [before, after] = sides.map((side) => decodePng(side.pngs.get(view.name)));
  const { max, mean, over, image } = comparePngs(before, after, tolerance);
  writeFileSync(join(out, 'ecarts', `${view.name}.png`), encodePng(image));
  const bad = max > tolerance;
  failed ||= bad;
  console.log(`${view.name.padEnd(12)} ${`${max}/255`.padStart(9)}   ${format(mean, 3).padStart(11)}   ${`${format(over * 100, 2)} %`.padStart(14)}${bad ? '   ÉCHEC' : ''}`);
}
console.log(`\nCaptures : ${sides.map((side) => side.captures).join(' et ')} ; différences : ${join(out, 'ecarts')}`);
if (failed) {
  console.error('Les rendus diffèrent au-delà de la tolérance, ou une console a relevé une erreur.');
  process.exit(1);
}
console.log('Rendus identiques à la tolérance près.');
