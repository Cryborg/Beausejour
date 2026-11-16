// Invariant 1 de CLAUDE.md, les corps : deux monstres ne se chevauchent pas (keepApart), se
// croisent dans un couloir d'une case en serrant chacun leur droite, et, si le passage est
// vraiment trop étroit, celui qui piétine le premier fait demi-tour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arena, at, cellOf, config, goalOf, monster as M } from './arene.mjs';

const { WALKER_RADIUS } = config;
const { keepApart } = M;

/** Un couloir d'une case (2 m), de 14 cases de long. */
const CORRIDOR = ['################', '#..............#', '################'];
/** Deux rondiers face à face, chacun à un bout du couloir. */
const FACING = [
  { name: 'ouest', cell: [1, 1], route: [[1, 1], [14, 1]] },
  { name: 'est', cell: [14, 1], route: [[14, 1], [1, 1]] },
];
/**
 * Chevauchement toléré (m) après un pas : keepApart les sépare au début de chaque pas, puis
 * chacun avance d'au plus 1,3 m/s × 1/60 s vers l'autre.
 */
const STEP_OVERLAP = 0.05;

/** Fait vivre `world` et relève ce qu'il faut pour juger des croisements. */
function watch(world, seconds) {
  const [a, b] = world.monsters;
  const seen = { closest: Infinity, crossings: 0, yields: [], turnedBack: [], ends: world.monsters.map(() => []) };
  let side = Math.sign(a.position.x - b.position.x);
  /** Où allait chacun (la dernière case de son chemin), au pas précédent. */
  const goals = world.monsters.map(goalOf);
  world.run(seconds, {
    each() {
      seen.closest = Math.min(seen.closest, Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z));
      const now = Math.sign(a.position.x - b.position.x);
      if (now !== 0 && now !== side) {
        seen.crossings++;
        side = now;
      }
      world.monsters.forEach((m, i) => {
        const goal = goalOf(m);
        if (m.yielded) {
          seen.yields.push(m.name);
          // Il a cédé à ce pas : il repart vers une case de l'autre côté de lui.
          const side = (cell) => Math.sign(at(...cell).x - m.position.x);
          seen.turnedBack.push(Boolean(goals[i] && goal && side(goals[i]) * side(goal) < 0));
        }
        if (goal) goals[i] = goal;
        const [cx] = cellOf(m);
        const end = cx === 1 ? 'ouest' : cx === 14 ? 'est' : null;
        if (end && seen.ends[i].at(-1) !== end) seen.ends[i].push(end);
      });
    },
  });
  return seen;
}

test('invariant 1 : deux monstres au même point se repoussent jusqu\'à ne plus se chevaucher', () => {
  const world = arena(['#######', '#.....#', '#.....#', '#.....#', '#######'], [
    { name: 'un', cell: [3, 2] },
    { name: 'deux', cell: [3, 2] },
  ]);
  const [a, b] = world.monsters;
  assert.equal(a.walker.distanceTo(b.position), 0);
  keepApart(world.monsters, world.grid);
  assert.ok(a.walker.distanceTo(b.position) >= 2 * WALKER_RADIUS - 1e-9);
});

// Écart connu, à trancher : écarté de l'axe (repoussé par un voisin, keepApart), un monstre
// regagne la case suivante en ligne droite ; une fois son écart de voie (`lane`) retombé à 0,
// PathWalker.step ne le tient plus hors du décor, et son corps entre dans un meuble posé près
// de l'axe (à plus de WALKER_RADIUS, ce que le vérificateur accepte). Vu dans la longue
// simulation (etages.test.mjs) : un chevet, une chaise.
test('invariant 1 : un monstre écarté de l\'axe reste hors du décor en le regagnant', {
  todo: 'écart connu : son corps entre dans le meuble (aucun repoussement quand lane vaut 0)',
}, () => {
  const world = arena(['#########', '#.......#', '#########'], [{ name: 'rondier', cell: [4, 1], route: [[6, 1]] }]);
  // Un meuble au sud de l'axe (z = 3), à 0,34 m de lui : le chemin passe.
  const box = { minX: 9, maxX: 10, minZ: 3.34, maxZ: 3.95, top: Infinity };
  world.grid.addObstacle(box);
  const [m] = world.monsters;
  m.walker.placeAt(8, 3.55); // repoussé de 0,55 m vers le sud
  let closest = Infinity;
  world.run(10, {
    each() {
      const { x, z } = m.position;
      closest = Math.min(closest, Math.hypot(Math.max(box.minX - x, 0, x - box.maxX), Math.max(box.minZ - z, 0, z - box.maxZ)));
    },
  });
  assert.ok(m.walker.cell[0] === 6, 'il n\'est pas allé au bout de sa ronde');
  assert.ok(closest >= WALKER_RADIUS - 0.01, `son corps est entré de ${(WALKER_RADIUS - closest).toFixed(2)} m dans le meuble`);
});

test('invariant 1 : deux monstres face à face se croisent dans un couloir d\'une case, sans se chevaucher ni céder', () => {
  for (const seed of [1, 2, 3]) {
    const seen = watch(arena(CORRIDOR, FACING, { seed }), 60);
    assert.ok(seen.crossings >= 2, `graine ${seed} : ils ne se sont croisés que ${seen.crossings} fois`);
    assert.deepEqual(seen.yields, [], `graine ${seed} : ${seen.yields[0]} a cédé dans un couloir assez large`);
    assert.ok(seen.closest >= 2 * WALKER_RADIUS - STEP_OVERLAP, `graine ${seed} : ils se sont chevauchés (${seen.closest.toFixed(3)} m)`);
  }
});

test('invariant 1 : dans un passage trop étroit, celui qui piétine le premier fait demi-tour, et nul ne reste bloqué', () => {
  for (const seed of [1, 2, 3]) {
    const world = arena(CORRIDOR, FACING, { seed });
    // Le milieu du couloir (x de 10 à 20 m) se rétrécit à 0,7 m : un seul corps y passe. L'axe
    // reste libre à WALKER_RADIUS près, le chemin passe toujours.
    world.grid.addObstacle({ minX: 10, maxX: 20, minZ: 2, maxZ: 2.65, top: Infinity });
    world.grid.addObstacle({ minX: 10, maxX: 20, minZ: 3.35, maxZ: 4, top: Infinity });
    const seen = watch(world, 240);
    assert.ok(seen.yields.length >= 1, `graine ${seed} : aucun n'a cédé`);
    assert.ok(seen.turnedBack.every(Boolean), `graine ${seed} : un monstre a cédé sans faire demi-tour`);
    assert.ok(seen.closest >= 2 * WALKER_RADIUS - STEP_OVERLAP, `graine ${seed} : ils se sont chevauchés (${seen.closest.toFixed(3)} m)`);
    // Nul ne reste bloqué : chacun va et vient d'un bout à l'autre de sa ronde.
    seen.ends.forEach((ends, i) => assert.ok(ends.length >= 8, `graine ${seed} : ${world.monsters[i].name} n'a atteint que ${ends.length} fois un bout du couloir`));
  }
});
