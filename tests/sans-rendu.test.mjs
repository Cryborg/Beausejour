// La logique des monstres ne dépend pas du rendu : de src/monster.js et du monde sans rendu
// (tools/monde.mjs), on ne remonte, d'import en import, ni à three.js, ni aux modules qui
// dessinent (canvas, matériaux, personnages), ni au son. Sinon elle ne tournerait plus dans
// Node, et les tests ne prouveraient plus rien du jeu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Modules du jeu qui dessinent ou jouent du son : la logique ne doit en atteindre aucun. */
const RENDERING = [
  'atmosphere', 'audio', 'characters', 'elevator', 'game', 'hud', 'lighting', 'lights', 'materials',
  'models', 'monster-view', 'player', 'postprocess', 'props', 'security-camera', 'stairs', 'textures',
  'trim', 'voice', 'world',
].map((name) => resolve(root, 'src', `${name}.js`));

/** Les fichiers qu'atteint `file`, d'import statique en import statique (lui compris), et les paquets qu'ils citent. */
function closure(file, seen = new Set(), packages = new Set()) {
  if (seen.has(file)) return { seen, packages };
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  for (const [, specifier] of source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)) {
    if (specifier.startsWith('.')) closure(resolve(dirname(file), specifier), seen, packages);
    else packages.add(specifier);
  }
  // Les outils importent les modules du jeu par un chemin calculé : `${root}/src/…`.
  for (const [, path] of source.matchAll(/await import\(`\$\{root\}\/([^`]+)`\)/g)) closure(resolve(root, path), seen, packages);
  return { seen, packages };
}

for (const entry of ['src/monster.js', 'tools/monde.mjs']) {
  test(`${entry} n'atteint ni three.js, ni le canvas, ni le son`, () => {
    const { seen, packages } = closure(resolve(root, entry));
    const reached = [...seen].map((f) => f.slice(root.length));
    assert.ok(![...packages].some((p) => p === 'three' || p.startsWith('three/')), `three.js atteint depuis ${entry} : ${[...packages]}`);
    const drawing = RENDERING.filter((f) => seen.has(f)).map((f) => f.slice(root.length));
    assert.deepEqual(drawing, [], `${entry} atteint ${drawing.join(', ')} (par ${reached.join(', ')})`);
  });
}
