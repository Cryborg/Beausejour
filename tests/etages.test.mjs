// Longue simulation de chaque étage de LEVELS, à hasard fixe : des bruits tirés au hasard
// (pas, chutes d'objets, sonneries, alarmes), des portes qu'on ouvre et ferme comme le ferait
// un joueur. Rien ne doit casser, et à chaque pas : aucun monstre hors d'une case praticable
// (ni dans un mur, ni dans le rideau baissé, ni dans la cabine fermée de l'ascenseur), aucun
// ne franchit la limite de l'escalier (« L'escalier » dans CLAUDE.md), aucun n'entre dans la
// 508 (invariant 3 : seul le téléphone la joint).
//
// Deux écarts connus sont relevés à part, sans faire échouer le test (voir portes.test.mjs et
// croisements.test.mjs, qui les reproduisent) : un monstre dans le battant d'une porte fermée
// (il la traverse), un monstre dont le centre entre dans l'empreinte d'un meuble.
// `SEED=7 node --test tests/etages.test.mjs` rejoue la simulation sur une autre graine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR_COUNT, config, floorWorld, grid as G, seedRandom } from './arene.mjs';

const { PHONE } = config;
const { FULL_HEIGHT, isStairPortal, toCell } = G;

/** Durée simulée par étage (s) et pas de temps (une image à 60 Hz). */
const SECONDS = 600;
const DT = 1 / 60;
const SEED = Number(process.env.SEED ?? 100);

/** Tirage à part pour les bruits et les portes (les monstres tirent dans Math.random). */
function dice(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Ce qui ne tient pas pour le monstre `m` au pas courant : `{ kind, text }`, ou null. `kind` :
 * `rule` (une règle enfreinte), `door` ou `furniture` (un écart connu). `previous` : le
 * caractère de sa case au pas précédent ; `sealed` : les clés des cases de la 508.
 */
function fault(world, m, previous, sealed) {
  const { grid, cabin } = world;
  const { x, z } = m.position;
  const rule = (text) => ({ kind: 'rule', text });
  if (!Number.isFinite(x) || !Number.isFinite(z)) return rule(`position ${x}, ${z}`);
  const [cx, cz] = [toCell(x), toCell(z)];
  const ch = grid.char(cx, cz);
  if (FULL_HEIGHT.has(ch)) return rule(`dans un mur, case [${cx}, ${cz}]`);
  if (ch === 'R' && !grid.shutterOpen) return rule(`dans le rideau baissé, case [${cx}, ${cz}]`);
  if (cz === cabin.cellZ && cx >= cabin.cellMinX && cx <= cabin.cellMaxX) return rule(`dans la cabine fermée, case [${cx}, ${cz}]`);
  if (sealed.has(grid.key(cx, cz))) return rule(`dans la 508, case [${cx}, ${cz}]`);
  if (previous && isStairPortal(previous, ch)) return rule(`a franchi la limite de l'escalier (${previous} → ${ch})`);
  if (m.rest > 0) return null; // couché sur son lit, dont l'empreinte bloque le passage
  if (grid.solidBox(cx, cz) && grid.boxAt({ x, y: 0, z })) return { kind: 'door', text: `dans le battant de la porte fermée [${cx}, ${cz}]` };
  const box = grid.boxAt({ x, y: 0, z });
  if (box) return { kind: 'furniture', text: `dans un meuble (x ${box.minX.toFixed(2)} à ${box.maxX.toFixed(2)}, z ${box.minZ.toFixed(2)} à ${box.maxZ.toFixed(2)})` };
  return null;
}

/** Simule l'étage de rang `index` et renvoie ce qui n'a pas tenu, par sorte, sans doublon d'affilée. */
function simulate(index) {
  seedRandom(SEED + index);
  const roll = dice(SEED + 100 + index);
  const world = floorWorld(index);
  const { grid } = world;
  const sealed = new Set(world.rooms.filter((r) => r.number === '508').flatMap((r) => r.cells).map(([x, z]) => grid.key(x, z)));
  const floorCells = [];
  grid.rows.forEach((row, z) => [...row].forEach((ch, x) => { if (!grid.isBlocked(x, z) && !FULL_HEIGHT.has(ch)) floorCells.push([x, z]); }));
  const doors = grid.doorCells().filter(([x, z]) => !grid.isLockedDoor(x, z));
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const previous = world.monsters.map(() => null);
  /** Dernière sorte de faute de chaque monstre : une faute qui dure ne compte qu'une fois. */
  const ongoing = world.monsters.map(() => null);
  const found = { rule: [], door: [], furniture: [] };
  let nextNoise = 0;
  let nextDoor = 0;
  for (let step = 0; step * DT < SECONDS; step++) {
    const t = step * DT;
    if (t >= nextNoise) {
      const [cx, cz] = pick(floorCells);
      const pos = { x: cx * 2 + 0.2 + roll() * 1.6, z: cz * 2 + 0.2 + roll() * 1.6 };
      const kind = roll();
      if (kind < 0.1) world.noise(pos, PHONE.radius, { throughWalls: true });
      else world.noise(pos, 2 + roll() * 58, { alarming: kind > 0.85 });
      nextNoise = t + 0.5 + roll() * 3;
    }
    if (doors.length && t >= nextDoor) {
      const [x, z] = pick(doors);
      grid.setDoorClosed(x, z, !grid.isClosedDoor(x, z));
      nextDoor = t + 1 + roll() * 6;
    }
    world.step(DT);
    world.monsters.forEach((m, i) => {
      const problem = fault(world, m, previous[i], sealed);
      if (problem && problem.kind !== ongoing[i]) found[problem.kind].push(`${t.toFixed(2)} s, ${m.name} (${m.state}) : ${problem.text}`);
      ongoing[i] = problem?.kind ?? null;
      previous[i] = grid.char(...m.walker.cell);
    });
  }
  return { name: world.level.name, ...found };
}

for (let index = 0; index < FLOOR_COUNT; index++) {
  test(`simulation de ${SECONDS} s de l'étage de rang ${index}, bruits et portes au hasard (graine ${SEED})`, (t) => {
    const { name, rule, door, furniture } = simulate(index);
    for (const [label, list] of [['battant d\'une porte fermée', door], ['meuble', furniture]]) {
      if (list.length) t.diagnostic(`écart connu (${label}) : ${list.length} fois, dont ${list[0]}`);
    }
    assert.deepEqual(rule, [], `${name} :\n${rule.join('\n')}`);
  });
}
