// Invariants 1 et 2 de CLAUDE.md : un monstre est aveugle et ne suit que des bruits ; chaque
// mur divise un bruit par 3 sans jamais l'arrêter, sauf la sonnerie d'un téléphone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR_COUNT, arena, at, config, floorWorld, goalOf, monster as M, seedRandom } from './arene.mjs';

const { MONSTER, NOISE, PHONE, WALL_DAMPING } = config;
const { catcherOf, emitNoise, phoneRing } = M;

/** Pièce de 12 × 12 cases, sans rien dedans. */
const ROOM = ['#'.repeat(14), ...Array.from({ length: 12 }, () => `#${'.'.repeat(12)}#`), '#'.repeat(14)];

/** Rejoue `seconds` s d'un monde et relève la position de chaque monstre à chaque pas. */
function trace(world, seconds, each = () => {}) {
  const positions = [];
  world.run(seconds, {
    each(w) {
      each(w);
      positions.push(w.monsters.map((m) => [m.position.x, m.position.z, m.state]));
    },
  });
  return positions;
}

// Le monde sans rendu n'a pas de joueur : un monstre n'a aucun moyen d'apprendre sa position,
// par construction. Ces deux tests en gardent la preuve : la seule règle qui lise cette
// position (le contact, catcherOf) ne change rien au monde, et sans bruit un monstre fait sa ronde.
test('invariant 1 : sans bruit, un monstre fait sa ronde, et la règle du contact (seule à lire la position du joueur) n\'y change rien', () => {
  const corridor = ['#'.repeat(22), ...Array.from({ length: 3 }, () => `#${'.'.repeat(20)}#`), '#'.repeat(22)];
  const route = [[2, 2], [18, 2]];
  const make = () => arena(corridor, [{ name: 'rondier', cell: [9, 2], route }], { seed: 7 });
  const alone = trace(make(), 120);
  // Le joueur se tient à 1 m de lui, puis au contact (0,5 m) : la seule règle qui lise sa
  // position est celle du contact (catcherOf). Le monstre n'en reçoit rien.
  for (const gap of [1, 0.5]) {
    let caught = 0;
    const beside = trace(make(), 120, (w) => {
      const [m] = w.monsters;
      const player = { x: m.position.x, z: m.position.z + gap };
      if (catcherOf(w.monsters, w.grid, player, 0)) caught++;
    });
    assert.deepEqual(beside, alone, `un joueur à ${gap} m a changé la trajectoire`);
    assert.equal(caught > 0, gap < MONSTER.catchDistance, 'le contact tue, et lui seul');
  }
  // Toujours en ronde, il va et vient entre les deux cases de sa ronde.
  assert.ok(alone.every(([[, , state]]) => state === 'patrol'));
  const reached = [];
  for (const [[x, z]] of alone) {
    const hit = route.findIndex(([cx, cz]) => Math.hypot(at(cx, cz).x - x, at(cx, cz).z - z) < 1e-6);
    if (hit >= 0 && reached.at(-1) !== hit) reached.push(hit);
  }
  assert.ok(reached.length >= 4, `il n'a atteint que ${reached.length} fois une case de sa ronde`);
  reached.forEach((hit, i) => assert.equal(hit, i % 2, 'il a sauté une case de sa ronde'));
});

test('invariant 1 : sur chaque étage, la règle du contact, joueur collé aux monstres, ne change rien à leurs trajectoires', () => {
  for (let index = 0; index < FLOOR_COUNT; index++) {
    seedRandom(3);
    const alone = trace(floorWorld(index), 60);
    seedRandom(3);
    const beside = trace(floorWorld(index), 60, (w) => {
      const m = w.monsters[Math.floor(w.time) % w.monsters.length];
      catcherOf(w.monsters, w.grid, { x: m.position.x + 0.4, z: m.position.z }, 0);
    });
    assert.deepEqual(beside, alone, `étage de rang ${index}`);
  }
});

test('invariant 1 : de deux bruits, il suit le plus fort pour lui (portée sur distance)', () => {
  const world = arena(ROOM, [{ name: 'chasseur', cell: [6, 6] }]);
  const [m] = world.monsters;
  // Il est en (13, 13). A : 6 m, portée 30, force 5. B : 6 m, portée 18, force 3. C : force 6.
  world.noise(at(6, 9), 30);
  assert.deepEqual(goalOf(m), [6, 9]);
  world.noise(at(3, 6), 18);
  assert.deepEqual(goalOf(m), [6, 9], 'un bruit plus faible l\'a détourné');
  world.noise(at(3, 6), 36);
  assert.deepEqual(goalOf(m), [3, 6], 'un bruit plus fort ne l\'a pas détourné');
});

test('invariant 1 : la force d\'un bruit se compte murs compris', () => {
  // Un mur coupe l'arène de x = 6 à x = 8 (m), sauf tout au sud, par où l'on fait le tour.
  const rows = ROOM.map((row, z) => (z === 0 || z >= 11 ? row : `${row.slice(0, 3)}#${row.slice(4)}`));
  const world = arena(rows, [{ name: 'chasseur', cell: [6, 6] }]);
  const [m] = world.monsters;
  // Derrière le mur, à 10 m : portée 60, réduite à 20, force 2. Du même côté, à 10 m : portée 30, force 3.
  world.noise({ x: 3, z: 13 }, 60);
  assert.equal(world.grid.wallsBetween(13, 13, 3, 13), 1);
  assert.deepEqual(goalOf(m), [1, 6]);
  world.noise({ x: 13, z: 23 }, 30);
  assert.deepEqual(goalOf(m), [6, 11], 'le bruit derrière le mur aurait dû compter pour 20, pas 60');
});

test(`invariant 1 : le souvenir d'un bruit s'estompe en MONSTER.noiseFade (${MONSTER.noiseFade} s)`, () => {
  const world = arena(ROOM, [{ name: 'chasseur', cell: [6, 6] }]);
  const [m] = world.monsters;
  world.noise(at(6, 9), 30); // force 5
  assert.equal(m.lure.loudness, 5);
  world.run(MONSTER.noiseFade / 2);
  // À mi-chemin, il en reste la moitié : 2,5. Un bruit de force 2,3 ne l'emporte pas, 2,7 si.
  const near = (force) => {
    const d = 5;
    world.noise({ x: m.position.x, z: m.position.z - d }, force * d);
  };
  near(2.3);
  assert.equal(m.lure.loudness, 5, 'un bruit plus faible que ce qu\'il reste du premier l\'a emporté');
  near(2.7);
  assert.ok(Math.abs(m.lure.loudness - 2.7) < 1e-9, 'un bruit plus fort que ce qu\'il reste du premier ne l\'a pas emporté');
  // Estompé tout à fait, n'importe quel bruit entendu l'emporte, même le plus faible (force 1 :
  // entendu tout juste, sa portée égale sa distance).
  world.run(MONSTER.noiseFade);
  near(1);
  assert.ok(Math.abs(m.lure.loudness - 1) < 1e-9);
});

/**
 * Un téléphone sonne à `phoneDistance` m d'un monstre (à 20 m à la ronde, toutes les
 * PHONE.interval s) ; à chaque image, on referme une porte à 1,5 m de lui. Elle ne doit jamais
 * l'emporter sur la sonnerie, et il doit finir au téléphone.
 */
function phoneCoversDoor(phoneDistance) {
  const world = arena(ROOM, [{ name: 'chasseur', cell: [6, 6] }]);
  const [m] = world.monsters;
  const phone = { x: m.position.x, z: m.position.z + phoneDistance };
  let next = 0;
  for (let t = 0; t < 20; t += 1 / 60) {
    if (t >= next) {
      emitNoise(world.monsters, phoneRing(phone));
      next += PHONE.interval;
    }
    // À chaque image, on referme une porte à 1,5 m de lui : il l'entend, mais elle ne l'emporte pas.
    const followed = { ...m.lure };
    const goal = goalOf(m);
    assert.equal(m.hear({ x: m.position.x - 1.5, z: m.position.z, radius: NOISE.door }), true, 'il n\'entend pas la porte');
    assert.deepEqual(m.lure, followed, `à ${t.toFixed(2)} s, la porte l'a emporté sur la sonnerie`);
    assert.deepEqual(goalOf(m), goal, `à ${t.toFixed(2)} s, la porte l'a détourné`);
    world.step(1 / 60);
  }
  assert.ok(Math.hypot(m.position.x - phone.x, m.position.z - phone.z) < 1, 'il n\'est pas allé au téléphone');
}

test('invariant 1 : un téléphone qui sonne près d\'un monstre (2 m) couvre la porte qu\'on referme sur lui', () => {
  phoneCoversDoor(2);
});

// Écart connu, à trancher : MONSTER.noiseFade promet qu'« un téléphone qui sonne le garde »
// d'une sonnerie à l'autre. Mais le souvenir décroît en ligne droite : au coup suivant
// (PHONE.interval = 2,6 s), il n'en reste que 35 %. Une sonnerie entendue à 4 m (force 5)
// tombe sous une porte refermée à 1,5 m (force 2,7) 1,9 s après avoir sonné.
test('invariant 1 : une sonnerie garde le monstre d\'un coup à l\'autre, même à 4 m, contre une porte refermée à 1,5 m', {
  todo: 'écart connu : la porte l\'emporte 1,9 s après chaque sonnerie (souvenir linéaire, 35 % au coup suivant)',
}, () => {
  phoneCoversDoor(4);
});

/** Un couloir d'une case coupé de murs tous les trois cases : x = 6, 12, 18… (m). */
const WALLED = ['################', '#..#..#..#..#..#', '################'];

test(`invariant 2 : chaque mur divise un bruit par 3 (WALL_DAMPING = ${WALL_DAMPING.toFixed(3)})`, () => {
  const world = arena(WALLED, [{ name: 'oreille', cell: [1, 1] }]);
  const [m] = world.monsters;
  // De (3, 3) à 6 m derrière 1 mur, 12 m derrière 2, 18 m derrière 3.
  for (const [walls, cell] of [[1, 4], [2, 7], [3, 10]]) {
    const { x, z } = at(cell, 1);
    const distance = x - m.position.x;
    assert.equal(world.grid.wallsBetween(m.position.x, m.position.z, x, z), walls);
    const limit = distance * 3 ** walls;
    assert.equal(m.hear({ x, z, radius: limit * 1.01 }), true, `${walls} mur(s) : un bruit de portée ${limit * 1.01} devait s'entendre à ${distance} m`);
    assert.equal(m.hear({ x, z, radius: limit * 0.99 }), false, `${walls} mur(s) : un bruit de portée ${limit * 0.99} ne devait pas s'entendre à ${distance} m`);
  }
});

test('invariant 2 : un mur n\'arrête jamais un bruit', () => {
  const world = arena(WALLED, [{ name: 'oreille', cell: [1, 1] }]);
  const [m] = world.monsters;
  const { x, z } = at(14, 1);
  assert.equal(world.grid.wallsBetween(m.position.x, m.position.z, x, z), 4);
  assert.equal(m.hear({ x, z, radius: 1e5 }), true);
});

test(`invariant 2 : la sonnerie d'un téléphone porte à PHONE.radius (${PHONE.radius} m) à travers les murs`, () => {
  const world = arena(WALLED, [{ name: 'oreille', cell: [1, 1] }]);
  const [m] = world.monsters;
  const behind = at(10, 1); // 18 m, 3 murs
  assert.equal(m.hear(phoneRing(behind)), true, 'la sonnerie ne traverse pas les murs');
  assert.equal(m.hear({ ...behind, radius: PHONE.radius }), false, 'un bruit ordinaire de même portée traverse les murs');
  assert.equal(m.hear(phoneRing(at(13, 1))), false, 'la sonnerie porte au-delà de PHONE.radius'); // 24 m
});
