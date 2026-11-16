// Les monstres au repos (RESTING de config.js, invariants 1 et 6 de CLAUDE.md) : le dormeur dans son
// lit, le client assis sur son siège. Au repos, il n'entend qu'à `hearing` fois sa portée ; un
// bruit qu'il entend le fait remuer `stir` s, se lever en `rise` s, aller voir, puis regagner
// sa place et s'y réinstaller après `calm` s sans rien entendre. Éprouvé sur le vrai : le
// client de la 208 (2e étage), couché, et le client du fauteuil (rez-de-chaussée), assis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MonsterWorld, config, floorWorld, grid, rank, seedRandom } from './arene.mjs';

const { GAIT, NOISE, RESTING } = config;
const DT = 1 / 60;

/**
 * Les deux sortes de repos. `toward` : une direction où, depuis sa place, on reste dans sa
 * pièce sur plusieurs mètres (le lit du dormeur est contre le mur sud de sa chambre ; le
 * fauteuil regarde le hall).
 */
const RESTERS = [
  { kind: 'dormeur', label: '2', name: 'le client de la 208', habit: RESTING.asleep, toward: { x: 0, z: -1 } },
  { kind: 'client assis', label: '0', name: 'le client du fauteuil', habit: RESTING.seated, toward: { x: 0, z: 1 } },
];

/** Son étage, à hasard fixe, et lui, au repos. */
function setUp({ label, name }) {
  seedRandom(11);
  const world = floorWorld(rank(label));
  const monster = world.monsters.find((m) => m.name === name);
  assert.ok(monster.perch, `${name} ne se repose pas`);
  assert.equal(monster.state, 'rest');
  return { world, monster };
}

/** Un bruit à `d` m de sa place, dans sa pièce. */
const near = ({ toward }, monster, d) => ({ x: monster.position.x + toward.x * d, z: monster.position.z + toward.z * d });

/** Fait vivre le monde et relève chaque changement d'état du monstre : [temps, état]. */
function timeline(world, monster, seconds) {
  const changes = [];
  let state = monster.state;
  world.run(seconds, {
    dt: DT,
    each() {
      if (monster.state !== state) changes.push([world.time, (state = monster.state)]);
    },
  });
  return changes;
}

for (const resting of RESTERS) {
  const { kind, habit } = resting;

  test(`${kind} : au repos, il n'entend qu'à ${habit.hearing} fois sa portée`, () => {
    const { world, monster } = setUp(resting);
    const walk = GAIT.walk.noise;
    const reach = walk * habit.hearing;
    const far = near(resting, monster, reach + 0.1);
    assert.equal(world.grid.wallsBetween(monster.position.x, monster.position.z, far.x, far.z), 0);
    assert.equal(monster.hear({ ...far, radius: walk }), false, 'un pas de marche l\'a tiré de son repos de trop loin');
    assert.equal(monster.state, 'rest');
    assert.equal(monster.hear({ ...near(resting, monster, reach - 0.1), radius: walk }), true, 'un pas de marche tout près ne l\'a pas tiré de son repos');
    assert.equal(monster.state, 'stir');
  });

  test(`${kind} : tiré de son repos, il remue ${habit.stir} s, se lève en ${habit.rise} s, va voir, et regagne sa place après ${habit.calm} s sans rien entendre`, () => {
    const { world, monster } = setUp(resting);
    const place = { ...(monster.perch.lying ?? monster.perch.seat) };
    world.noise(near(resting, monster, 1.5), GAIT.walk.noise);
    const changes = timeline(world, monster, habit.stir + habit.rise + habit.calm + 90);
    const at = (state) => changes.find(([, s]) => s === state)?.[0];
    assert.deepEqual(changes.map(([, s]) => s).slice(0, 2), ['rise', 'investigate'], `suite d'états : ${changes.map(([, s]) => s)}`);
    assert.ok(Math.abs(at('rise') - habit.stir) < 2 * DT, `il s'est levé à ${at('rise')} s`);
    const up = at('investigate');
    assert.ok(Math.abs(up - habit.stir - habit.rise) < 2 * DT, `il était debout à ${up} s`);
    const settle = at('settle');
    assert.ok(settle !== undefined, 'il n\'a pas regagné sa place');
    assert.ok(settle - up >= habit.calm - DT, `il a regagné sa place ${(settle - up).toFixed(2)} s après s'être levé`);
    const rest = changes.findLast(([, s]) => s === 'rest')?.[0];
    assert.ok(rest - settle >= habit.rise - DT, 'il s\'est réinstallé trop vite');
    assert.equal(monster.state, 'rest');
    assert.equal(monster.rest, 1);
    assert.ok(Math.hypot(monster.position.x - place.x, monster.position.z - place.z) < 1e-6, 'il ne s\'est pas réinstallé à sa place');
  });

  test(`${kind} : un bruit pendant qu'il regagne sa place le relève`, () => {
    const { world, monster } = setUp(resting);
    world.noise(near(resting, monster, 1.5), GAIT.walk.noise);
    while (monster.state !== 'settle' && world.time < habit.calm + 90) world.step(DT);
    assert.equal(monster.state, 'settle');
    world.run(0.5, { dt: DT });
    world.noise(near(resting, monster, 1.5), GAIT.walk.noise);
    assert.equal(monster.state, 'rise');
  });
}

test('dormeur : des bruits faibles, même répétés, ne le réveillent pas', () => {
  const [sleeper] = RESTERS;
  const { world, monster } = setUp(sleeper);
  for (let t = 0; t < 60; t++) {
    world.noise(near(sleeper, monster, 1.5), GAIT.crouch.noise); // accroupi, tout près
    world.noise(near(sleeper, monster, 3), GAIT.walk.noise); // en marchant, à 3 m
    world.noise(near(sleeper, monster, 1.2), NOISE.flashlight); // la torche qu'on allume
    world.run(1, { dt: DT });
  }
  assert.equal(monster.state, 'rest');
});

test('dormeur : un bruit fort le réveille de loin', () => {
  const [sleeper] = RESTERS;
  const { world, monster } = setUp(sleeper);
  // L'ascenseur qui arrive (NOISE.ding), à 7 m, dans le couloir : 1 mur entre eux.
  const hall = near(sleeper, monster, 7);
  assert.equal(world.grid.char(Math.floor(hall.x / 2), Math.floor(hall.z / 2)), '.');
  assert.equal(world.grid.wallsBetween(monster.position.x, monster.position.z, hall.x, hall.z), 1);
  assert.equal(monster.hear({ ...hall, radius: NOISE.ding }), false, 'l\'ascenseur l\'a réveillé à travers le mur');
  assert.equal(monster.hear({ ...hall, radius: NOISE.power }), true, 'le retour du courant ne l\'a pas réveillé');
});

test('client assis : il ne dort pas, un pas accroupi tout près le fait se lever', () => {
  const [, seated] = RESTERS;
  const { monster } = setUp(seated);
  assert.equal(monster.hear({ ...near(seated, monster, 1.5), radius: GAIT.crouch.noise }), true);
  assert.equal(monster.state, 'stir');
});

// Sur un tabouret, le client est accoudé au comptoir qui lui fait face (invariant 6) : ses
// appuis disent où est ce comptoir, et le jeu refuse un tabouret trop loin du sien.
test('client assis : au rez-de-chaussée, seul le client du bar a un comptoir où s\'accouder, à portée de coude', () => {
  const world = floorWorld(rank('0'));
  const counterOf = (name) => world.monsters.find((m) => m.name === name).perch.counter;
  const { distance } = counterOf('le client du bar');
  assert.ok(distance > 0.4 && distance < 0.5, `le bord du comptoir est à ${distance.toFixed(2)} m du milieu de son tabouret`);
  assert.equal(counterOf('la cliente du salon'), undefined);
  assert.equal(counterOf('le client du fauteuil'), undefined);
});

test('client assis : un tabouret à plus de 60 cm de son comptoir, le jeu refuse de démarrer', () => {
  // Un tabouret au bord de la case du client, qui en descend vers +x ; le comptoir devant lui (+z).
  const stool = { minX: 2.77, maxX: 3.23, minZ: 3.67, maxZ: 4.13, top: 1.13 };
  const seat = { x: 3, z: 3.9, yaw: 0, exit: 'side', topAt: () => 0.78, box: stool };
  const seated = (counterEdge) => {
    const floor = new grid.Grid(['#####', '#...#', '#...#', '#...#', '#####']);
    floor.addObstacle(stool);
    floor.addObstacle({ minX: 2.4, maxX: 3.6, minZ: seat.z + counterEdge, maxZ: seat.z + counterEdge + 0.74, top: 1.05 });
    return new MonsterWorld({ grid: floor, seats: [seat], monsters: [{ name: 'le client', cell: [1, 1], seated: true }] });
  };
  const { counter } = seated(0.45).monsters[0].perch;
  assert.ok(Math.abs(counter.distance - 0.45) < 1e-9, `comptoir trouvé à ${counter.distance} m`);
  assert.equal(counter.y, 1.05);
  assert.throws(() => seated(0.8), /le client : pas de comptoir où s'accouder/);
});

// Le corps d'un monstre ne mord sur rien, à chaque pas (resolveCircle de PathWalker.step,
// invariant 1) ; ça ne doit l'empêcher ni de regagner son siège ni de s'y réinstaller
// (invariant 6), au tabouret contre le comptoir du bar comme au canapé près de la table basse.
test('client assis : tirés de leur siège, les trois clients du rez-de-chaussée s\'y réinstallent exactement', () => {
  seedRandom(5);
  const world = floorWorld(rank('0'));
  const seated = world.monsters.filter((m) => m.perch && !m.perch.lying);
  assert.equal(seated.length, 3);
  const places = seated.map((m) => ({ ...m.perch.seat }));
  for (const m of seated) world.noise(m.perch.stand, GAIT.walk.noise);
  assert.deepEqual(seated.map((m) => m.state), ['stir', 'stir', 'stir']);
  const calm = RESTING.seated.calm;
  let left = false;
  while (seated.some((m) => m.state !== 'rest') && world.time < calm + 180) {
    world.step(DT);
    left ||= seated.every((m) => m.rest === 0);
  }
  assert.ok(left, 'ils ne se sont pas tous levés');
  seated.forEach((m, i) => {
    assert.equal(m.state, 'rest', `${m.name} ne s'est pas réinstallé en ${world.time.toFixed(0)} s`);
    assert.ok(Math.hypot(m.position.x - places[i].x, m.position.z - places[i].z) < 1e-6, `${m.name} ne s'est pas réinstallé à sa place`);
  });
});
