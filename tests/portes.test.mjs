// Invariant 2 de CLAUDE.md, les portes : une porte fermée compte comme un mur, à son seul
// battant ; un monstre qui accourt vers un bruit la défonce, jamais une porte verrouillée ; en
// ronde, il ne passe que par les portes ouvertes ; un contact à travers elle ne tue pas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arena, at, cellOf, monster as M } from './arene.mjs';

const { bashDoors, catcherOf } = M;

/** Deux pièces de 3 × 3 cases, reliées par une porte (`door`) en (4, 2). */
const rooms = (door) => ['#########', '#...#...#', `#...${door}...#`, '#...#...#', '#########'];
/** Le monstre est dans la pièce de l'ouest, en (2, 2) : (5, 5) m. La porte est en (9, 5) m. */
const WEST = [2, 2];
const EAST = at(6, 2); // 8 m à l'est du monstre
const inEast = (m) => cellOf(m)[0] >= 5;

test('invariant 2 : une porte fermée compte comme un mur, une porte ouverte non', () => {
  for (const [door, walls] of [['F', 1], ['D', 0], ['X', 1]]) {
    const world = arena(rooms(door), [{ name: 'oreille', cell: WEST }]);
    const [m] = world.monsters;
    assert.equal(world.grid.wallsBetween(m.position.x, m.position.z, EAST.x, EAST.z), walls, `porte ${door}`);
    // Portée 20 à 8 m : entendu sans mur, pas à travers un (20 / 3 < 8).
    assert.equal(m.hear({ ...EAST, radius: 20 }), walls === 0, `porte ${door}`);
  }
});

test('invariant 2 : une porte fermée ne compte qu\'à son battant, au milieu de l\'embrasure', () => {
  const world = arena(rooms('F'), [{ name: 'oreille', cell: WEST }]);
  const { grid } = world;
  // Battant en x = 9 : de 8,2 à 8,8 on est du côté ouest, dans l'embrasure.
  assert.equal(grid.wallsBetween(5, 5, 8.6, 5), 0, 'l\'embrasure côté ouest compte un mur');
  assert.equal(grid.wallsBetween(5, 5, 9.4, 5), 1, 'franchir le battant ne compte pas de mur');
});

test('invariant 2 : un contact à travers une porte fermée ne tue pas', () => {
  for (const [door, deadly] of [['F', false], ['D', true]]) {
    const world = arena(rooms(door), [{ name: 'griffe', cell: WEST }]);
    const [m] = world.monsters;
    m.walker.placeAt(8.65, 5); // dans l'embrasure, côté ouest
    const player = { x: 9.35, z: 5 }; // 0,7 m plus loin, de l'autre côté du battant
    assert.equal(catcherOf(world.monsters, world.grid, player, 0) === m, deadly, `porte ${door}`);
  }
});

test('invariant 2 : un monstre qui accourt vers un bruit défonce la porte fermée sur son chemin', () => {
  const world = arena(rooms('F'), [{ name: 'chasseur', cell: WEST }]);
  const [m] = world.monsters;
  world.noise(EAST, 60, { alarming: true });
  assert.equal(m.state, 'chase');
  // Chaque pas renvoie les portes défoncées (updateMonsters).
  const bashed = [];
  let wentEast = false;
  for (let i = 0; i < 600; i++) {
    bashed.push(...world.step(1 / 60));
    wentEast ||= inEast(m);
  }
  assert.deepEqual(bashed, [[4, 2]], 'la porte n\'a pas été défoncée une fois, et une seule');
  assert.equal(world.grid.isClosedDoor(4, 2), false);
  assert.ok(wentEast, 'il n\'est pas allé au bruit');
});

test('invariant 2 : jamais un monstre ne défonce une porte verrouillée', () => {
  const world = arena(rooms('X'), [{ name: 'chasseur', cell: WEST }]);
  const [m] = world.monsters;
  let wentEast = false;
  const bashed = [];
  for (let t = 0; t < 120; t += 1) {
    world.noise(EAST, 60, { alarming: true });
    world.run(1, { each: () => { wentEast ||= inEast(m); } });
  }
  assert.ok(world.grid.isClosedDoor(4, 2) && world.grid.isLockedDoor(4, 2), 'la porte verrouillée a cédé');
  assert.equal(wentEast, false, 'il a traversé une porte verrouillée');
  // Ses chemins évitent la porte verrouillée ; même lancé droit dessus, à 1 m, il ne la défonce pas.
  m.walker.placeAt(8, 5);
  world.noise(EAST, 60, { alarming: true });
  m.walker.path = [[4, 2], [5, 2]];
  assert.equal(m.hunting, true);
  bashed.push(...bashDoors(world.monsters, world.grid));
  assert.deepEqual(bashed, [], 'bashDoors a renvoyé la porte verrouillée');
  assert.ok(world.grid.isClosedDoor(4, 2), 'la porte verrouillée a cédé');
});

test('invariant 2 : en ronde, un monstre ne passe que par les portes ouvertes', () => {
  for (const [door, crosses] of [['F', false], ['D', true]]) {
    const world = arena(rooms(door), [{ name: 'errant', cell: WEST }], { seed: 5 });
    const [m] = world.monsters;
    let wentEast = false;
    world.run(300, { each: () => { wentEast ||= inEast(m); } });
    assert.equal(wentEast, crosses, `porte ${door}`);
    assert.equal(world.grid.isClosedDoor(4, 2), door === 'F', `porte ${door}`);
  }
});

/** Un couloir coupé d'une porte (`door`) en (5, 1) : son battant est en x = 11 m. */
const hallway = (door) => ['###########', `#....${door}....#`, '###########'];
const LEAF_X = 11;

// Un monstre peut se trouver dans l'embrasure d'une porte fermée : on l'a refermée sur lui (le
// jeu le permet, Door.obstructs ne protège que le joueur), ou un voisin l'y a poussé
// (keepApart). Il reste de son côté du battant (PathWalker.goTo part de la case de ce côté).
test('invariant 2 : en ronde, un monstre dans l\'embrasure d\'une porte fermée ne la traverse pas', () => {
  // À 10,6 m, il est dans l'embrasure, côté ouest ; à 11 m, sur le plan du battant.
  for (const x of [10.6, LEAF_X]) {
    const world = arena(hallway('F'), [{ name: 'rondier', cell: [4, 1], route: [[8, 1], [2, 1]] }]);
    const [m] = world.monsters;
    m.walker.placeAt(x, 3);
    let crossed = false;
    world.run(30, { each: () => { crossed ||= m.position.x > LEAF_X; } });
    assert.equal(crossed, false, `parti de x = ${x} m, il a traversé la porte fermée`);
    assert.equal(world.grid.isClosedDoor(5, 1), true, `parti de x = ${x} m, il a défoncé la porte en ronde`);
  }
});

test('invariant 2 : une porte refermée sur un monstre en ronde, en plein passage, l\'arrête de son côté', () => {
  // Sa ronde n'a qu'une case, de l'autre côté de la porte : il y retournera sans cesse.
  const world = arena(hallway('D'), [{ name: 'rondier', cell: [1, 1], route: [[9, 1]] }]);
  const [m] = world.monsters;
  while (m.position.x < LEAF_X - 0.04 && world.time < 30) world.step(1 / 60);
  assert.ok(m.position.x < LEAF_X, 'il a dépassé le battant avant qu\'on ferme');
  world.grid.setDoorClosed(5, 1, true); // sur lui : son centre est dans le battant
  let crossed = false;
  world.run(60, { each: () => { crossed ||= m.position.x > LEAF_X; } });
  assert.equal(crossed, false, 'il a traversé la porte refermée sur lui');
  assert.equal(world.grid.isClosedDoor(5, 1), true, 'il a défoncé la porte en ronde');
});

test('invariant 2 : un monstre qui accourt, dans l\'embrasure d\'une porte fermée, la défonce au lieu de la traverser', () => {
  const world = arena(hallway('F'), [{ name: 'chasseur', cell: [4, 1] }]);
  const [m] = world.monsters;
  m.walker.placeAt(10.6, 3);
  world.noise(at(8, 1), 60, { alarming: true });
  assert.equal(m.hunting, true);
  let throughClosed = false;
  let reached = false;
  world.run(10, {
    each(w) {
      throughClosed ||= m.position.x > LEAF_X && w.grid.isClosedDoor(5, 1);
      reached ||= cellOf(m)[0] === 8;
    },
  });
  assert.equal(throughClosed, false, 'il est passé de l\'autre côté du battant fermé');
  assert.equal(world.grid.isClosedDoor(5, 1), false, 'il n\'a pas défoncé la porte');
  assert.ok(reached, 'il n\'est pas allé au bruit');
});

test('invariant 2 : une porte qu\'on ferme devant un monstre en ronde le fait repartir ailleurs', () => {
  const corridor = ['###########', '#....D....#', '###########'];
  const world = arena(corridor, [{ name: 'rondier', cell: [1, 1], route: [[1, 1], [9, 1]] }]);
  const [m] = world.monsters;
  // On ferme la porte, en (11, 3) m, quand il est à mi-chemin.
  while (m.position.x < 7 && world.time < 30) world.step(1 / 60);
  assert.ok(m.position.x >= 7 && m.position.x < 10, `il devait être en route vers la porte (x = ${m.position.x.toFixed(2)})`);
  world.grid.setDoorClosed(5, 1, true);
  let crossed = false;
  world.run(120, { each: () => { crossed ||= cellOf(m)[0] > 5; } });
  assert.equal(crossed, false, 'il a franchi la porte fermée');
  assert.equal(world.grid.isClosedDoor(5, 1), true, 'il a défoncé la porte en ronde');
  assert.equal(m.state, 'patrol');
});
