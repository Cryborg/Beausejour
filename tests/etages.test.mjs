// Longue simulation de chaque étage de LEVELS, à hasard fixe : des bruits tirés au hasard
// (pas, chutes d'objets, sonneries, alarmes), des portes qu'on ouvre et ferme comme le ferait
// un joueur. Rien ne doit casser, et à chaque pas : aucun monstre hors d'une case praticable
// (ni dans un mur, ni dans le rideau baissé, ni dans la cabine fermée de l'ascenseur), aucun
// ne franchit la limite de l'escalier (« L'escalier » dans docs/regles/cartes-et-meubles.md), aucun n'entre dans la
// 508 (invariant 3 : seul le téléphone la joint), et le corps d'aucun ne mord sur un mur, le
// battant d'une porte fermée ou un meuble (invariants 1 et 2 : il ne traverse pas une porte
// fermée, même refermée sur lui, et reste hors du décor).
// `SEED=7 node --test tests/etages.test.mjs` rejoue la simulation sur une autre graine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR_COUNT, config, floorWorld, grid as G, seedRandom, shafts } from './arene.mjs';

const { PHONE, WALKER_RADIUS } = config;
const { inCabin } = shafts;
const { FULL_HEIGHT, isStairPortal, toCell } = G;
/** Ce que le corps d'un monstre peut mordre sur un obstacle (m) : les erreurs d'arrondi. */
const OVERLAP = 0.01;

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

/** Distance (plan xz) du point à la boîte, nulle dedans. */
const toBox = ({ x, z }, box) => Math.hypot(Math.max(box.minX - x, 0, x - box.maxX), Math.max(box.minZ - z, 0, z - box.maxZ));

/**
 * Ce qui ne tient pas pour le monstre `m` au pas courant, ou null. `previous` : le caractère de
 * sa case au pas précédent ; `sealed` : les clés des cases de la 508.
 */
function fault(world, m, previous, sealed) {
  const { grid, cabin } = world;
  const { x, z } = m.position;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return `position ${x}, ${z}`;
  const [cx, cz] = [toCell(x), toCell(z)];
  const ch = grid.char(cx, cz);
  if (FULL_HEIGHT.has(ch)) return `dans un mur, case [${cx}, ${cz}]`;
  if (ch === 'R' && !grid.shutterOpen) return `dans le rideau baissé, case [${cx}, ${cz}]`;
  if (inCabin(cabin, cx, cz)) return `dans la cabine fermée, case [${cx}, ${cz}]`;
  if (sealed.has(grid.key(cx, cz))) return `dans la 508, case [${cx}, ${cz}]`;
  if (previous && isStairPortal(previous, ch)) return `a franchi la limite de l'escalier (${previous} → ${ch})`;
  // À sa place de repos, ou en train de la quitter ou de la regagner, il est sur son lit ou son
  // siège, dont l'empreinte bloque le passage : seul cas permis.
  if (m.atRest) return null;
  const near = [];
  for (let z0 = cz - 1; z0 <= cz + 1; z0++) for (let x0 = cx - 1; x0 <= cx + 1; x0++) near.push(grid.solidBox(x0, z0));
  const bitten = [...near, ...grid.obstacles].find((box) => box && toBox(m.position, box) < WALKER_RADIUS - OVERLAP);
  if (!bitten) return null;
  const what = grid.obstacles.includes(bitten) ? 'un meuble' : grid.isDoor(toCell(bitten.minX + 0.01), toCell(bitten.minZ + 0.01)) ? 'le battant d\'une porte fermée' : 'un mur';
  return `son corps mord de ${(WALKER_RADIUS - toBox(m.position, bitten)).toFixed(2)} m sur ${what} (x ${bitten.minX.toFixed(2)} à ${bitten.maxX.toFixed(2)}, z ${bitten.minZ.toFixed(2)} à ${bitten.maxZ.toFixed(2)})`;
}

/** Simule l'étage de rang `index` et renvoie ce qui n'a pas tenu, sans doublon d'affilée. */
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
  /** Le monstre était-il en faute au pas précédent : une faute qui dure ne compte qu'une fois. */
  const ongoing = world.monsters.map(() => false);
  const faults = [];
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
      if (problem && !ongoing[i]) faults.push(`${t.toFixed(2)} s, ${m.name} (${m.state}) : ${problem}`);
      ongoing[i] = Boolean(problem);
      previous[i] = grid.char(...m.walker.cell);
    });
  }
  return { name: `étage ${world.level.label}`, faults };
}

for (let index = 0; index < FLOOR_COUNT; index++) {
  test(`simulation de ${SECONDS} s de l'étage de rang ${index}, bruits et portes au hasard (graine ${SEED})`, () => {
    const { name, faults } = simulate(index);
    assert.deepEqual(faults, [], `${name} :\n${faults.join('\n')}`);
  });
}
