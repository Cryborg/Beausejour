// Client ou employé de l'hôtel devenu monstre : aveugle, il ne réagit qu'au bruit.
//
// États : patrol (erre, fait sa ronde ou monte la garde), investigate (va voir un
// bruit lointain), chase (fonce sur un bruit proche), listen (s'arrête et sonde la pièce).
// Un monstre au repos (dormeur dans son lit, client assis sur son siège) a quatre états de plus
// (AT_REST) : rest (couché ou assis), stir (un bruit l'a tiré de là, il remue), rise (il se
// lève), settle (il regagne sa place et s'y réinstalle).
// Il ne connaît jamais la position du joueur, seulement celle du bruit qu'il suit : le plus fort
// qu'il ait entendu, tant que son souvenir ne s'est pas estompé (MONSTER.noiseFade).
import { CELL, MONSTER, MONSTER_GAITS, PASSING, RESTING, WALKER_RADIUS, WALL_DAMPING } from './config.js';
import { STAIR_CHARS, cellCenter, toCell } from './grid.js';
import { PathWalker } from './walker.js';
import { buildCharacter, animateCharacter, headHeight, poseAtRest } from './characters.js';

const rand = (a, b) => a + Math.random() * (b - a);
/** Cases essayées, au plus, pour trouver où battre en retraite (A* à chaque essai). */
const RETREAT_TRIES = 12;

/**
 * `walker` va droit sur `other`, qui vient en face ou ne bouge pas : il doit serrer sa droite
 * pour le croiser. Le couloir est mesuré assez large pour tenir compte de l'écart déjà pris par
 * les deux, sinon ils regagneraient l'axe avant de s'être croisés.
 */
function mustPass(walker, other) {
  const heading = walker.heading;
  if (!heading) return false;
  const facing = other.heading;
  if (facing && facing.x * heading.x + facing.z * heading.z > 0.5) return false;
  const dx = other.pos.x - walker.pos.x;
  const dz = other.pos.z - walker.pos.z;
  const ahead = dx * heading.x + dz * heading.z;
  const aside = Math.abs(dx * heading.z - dz * heading.x);
  return ahead > 0 && ahead < PASSING.lookahead && aside < 2 * (WALKER_RADIUS + PASSING.offset);
}

/**
 * Les monstres d'un étage ont un corps : deux qui se chevauchent se repoussent à parts égales,
 * puis chacun est remis hors des murs et du décor. Leur rayon est celui de leurs chemins
 * (WALKER_RADIUS), qui les tiennent déjà à cette distance du décor. Leurs chemins suivent
 * l'axe des couloirs : deux qui se font face serrent chacun leur droite (`mustPass`), sans
 * quoi ils se repousseraient dans l'axe sans jamais se croiser. Quand l'un fait demi-tour
 * parce que le passage est trop étroit (`yielded`), ses voisins repartent de zéro pour juger
 * s'ils avancent : ils profitent du passage libéré au lieu de céder à leur tour.
 */
export function keepApart(monsters, grid) {
  for (const monster of monsters.filter((m) => m.yielded)) {
    monster.yielded = false;
    for (const other of monsters) if (other !== monster && other.walker.distanceTo(monster.position) < PASSING.lookahead) other.resetProgress();
  }
  for (const { walker } of monsters) walker.passing = monsters.some((m) => m.walker !== walker && mustPass(walker, m.walker));
  const pushed = new Set();
  for (let i = 0; i < monsters.length; i++) {
    for (let j = i + 1; j < monsters.length; j++) {
      const a = monsters[i].walker.pos;
      const b = monsters[j].walker.pos;
      const distance = Math.hypot(b.x - a.x, b.z - a.z);
      if (distance >= 2 * WALKER_RADIUS) continue;
      // Exactement au même point : on les sépare dans une direction quelconque.
      const angle = distance < 1e-4 ? Math.random() * Math.PI * 2 : Math.atan2(b.z - a.z, b.x - a.x);
      const push = (2 * WALKER_RADIUS - distance) / 2;
      a.x -= Math.cos(angle) * push;
      a.z -= Math.sin(angle) * push;
      b.x += Math.cos(angle) * push;
      b.z += Math.sin(angle) * push;
      pushed.add(monsters[i]).add(monsters[j]);
    }
  }
  for (const monster of pushed) {
    grid.resolveCircle(monster.walker.pos, WALKER_RADIUS);
    // Repoussé tout près de sa dernière case (un autre l'occupe) : il est arrivé, il écoute
    // de là, au lieu de piétiner contre l'autre.
    const { walker } = monster;
    if (walker.path.length === 1 && walker.distanceTo(cellCenter(...walker.path[0])) < 3 * WALKER_RADIUS) walker.stop();
  }
}

/** En deçà de cette distance (m), un bruit ne lui paraît pas plus fort. */
const POINT_BLANK = 1;

/** Assis au bord du lit, son bassin est à tant de mètres à l'intérieur du bord. */
const SEAT_DEPTH = 0.12;
/**
 * Assis dans un canapé ou un fauteuil, son bassin est à tant de mètres du bord avant (au
 * plus : le milieu du siège) : sur l'assise, en avant du dossier et de ses coussins.
 */
const CUSHION_DEPTH = 0.2;
/** Le matelas se mesure à tant de mètres du milieu du lit, vers le pied (loin de l'oreiller). */
const MATTRESS_PROBE = 0.4;
/** Debout à côté du lit ou du siège, il s'en tient à tant de mètres de plus que son rayon. */
const BEDSIDE_GAP = 0.05;

/**
 * Le meuble de `places` (lits ou sièges de world.js) le plus proche de la case `cell` : c'est là
 * que le monstre `name` se repose. `what` nomme ce meuble dans l'erreur s'il n'y en a pas.
 */
function nearestPlace(places, cell, name, what) {
  const c = cellCenter(...cell);
  const distance = (place) => Math.hypot(place.x - c.x, place.z - c.z);
  const place = places.reduce((best, p) => (!best || distance(p) < distance(best) ? p : best), null);
  if (!place || distance(place) > 1.5 * CELL) throw new Error(`${name} : aucun ${what} à côté de sa case [${cell}]`);
  return place;
}

/** Distance (m) du milieu du meuble `place` au bord de son empreinte au sol, dans la direction `out` (unitaire). */
function edgeDistance(place, out) {
  const exit = (v, min, max, from) => (v > 1e-6 ? (max - from) / v : v < -1e-6 ? (min - from) / v : Infinity);
  return Math.min(exit(out.x, place.box.minX, place.box.maxX, place.x), exit(out.z, place.box.minZ, place.box.maxZ, place.z));
}

/**
 * Appuis d'un monstre sur le meuble `place`, de dessus à la hauteur `top`, qu'il quitte du côté
 * `out` : `at(d, yaw)`, sur le meuble, à `d` m de son milieu vers `out` ; `stand`, debout à
 * côté, à `edge` m du milieu plus son rayon, dos au meuble. C'est de là qu'il part et là qu'il
 * revient : ce point doit tomber dans sa case, `cell`.
 */
function anchorsOn(place, top, out, edge, cell, name, grid) {
  const at = (d, yaw) => ({ x: place.x + out.x * d, y: top, z: place.z + out.z * d, yaw });
  const stand = at(edge + WALKER_RADIUS + BEDSIDE_GAP, Math.atan2(out.x, out.z));
  stand.y = grid.heightAt(stand.x, stand.z);
  if (toCell(stand.x) !== cell[0] || toCell(stand.z) !== cell[1]) {
    throw new Error(`${name} : il se lèverait hors de sa case [${cell}], qui doit border là où il se repose`);
  }
  return { at, stand };
}

/**
 * Où dort un dormeur : le lit le plus proche de sa case (`floor.beds` de world.js), du côté de
 * cette case. Renvoie les appuis de ses pieds (`{ x, y, z, yaw }`, voir poseAtRest) : couché au
 * milieu du lit, pieds vers le pied du lit ; assis au bord ; debout à côté, tourné vers sa case.
 */
function bedAnchors(beds, cell, name, grid) {
  const bed = nearestPlace(beds, cell, name, 'lit');
  const c = cellCenter(...cell);
  // En travers du lit (son +x), du côté de sa case.
  const across = { x: Math.cos(bed.yaw), z: -Math.sin(bed.yaw) };
  const sign = Math.sign((c.x - bed.x) * across.x + (c.z - bed.z) * across.z) || 1;
  const side = { x: across.x * sign, z: across.z * sign };
  const edge = edgeDistance(bed, side);
  const top = bed.topAt(bed.x + Math.sin(bed.yaw) * MATTRESS_PROBE, bed.z + Math.cos(bed.yaw) * MATTRESS_PROBE);
  const { at, stand } = anchorsOn(bed, top, side, edge, cell, name, grid);
  return { lying: at(0, bed.yaw), seat: at(edge - SEAT_DEPTH, stand.yaw), stand };
}

/**
 * Où s'assoit un client assis : le siège le plus proche de sa case (`floor.seats` de world.js),
 * tourné vers l'avant du siège. Il le quitte par devant, ou sur le côté (`exit` du siège : un
 * tabouret devant son comptoir). Renvoie ses appuis (voir poseAtRest) : assis, et debout à côté.
 */
function seatAnchors(seats, cell, name, grid) {
  const seat = nearestPlace(seats, cell, name, 'siège');
  const sideways = seat.exit === 'side';
  const out = sideways ? { x: Math.cos(seat.yaw), z: -Math.sin(seat.yaw) } : { x: Math.sin(seat.yaw), z: Math.cos(seat.yaw) };
  const edge = edgeDistance(seat, out);
  // Sur l'assise d'un canapé, à CUSHION_DEPTH du bord avant ; au milieu d'un tabouret.
  const inward = sideways ? 0 : Math.max(0, edge - CUSHION_DEPTH);
  const top = seat.topAt(seat.x + out.x * inward, seat.z + out.z * inward);
  const { at, stand } = anchorsOn(seat, top, out, edge, cell, name, grid);
  return { seat: at(inward, seat.yaw), stand };
}

/** Ce qu'un monstre d'un autre étage fait entendre au joueur : rien. */
const SILENT = { monsterStep() {}, growl() {}, echoClicks() {}, screech() {} };

/** Orientation d'un gardien à son poste (convention de PathWalker : 0 regarde vers +z). */
const GUARD_YAW = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };

const SPEED = {
  patrol: MONSTER.patrolSpeed,
  investigate: MONSTER.investigateSpeed,
  chase: MONSTER.chaseSpeed,
  listen: 0,
};

/** Rythme (Hz) et volume de la respiration selon l'état. */
const BREATH = {
  patrol: [0.3, 0.05],
  investigate: [0.5, 0.08],
  chase: [1.3, 0.14],
  listen: [0.18, 0.03],
  rest: [0.2, 0.05],
  stir: [0.32, 0.07],
  rise: [0.35, 0.07],
  settle: [0.3, 0.06],
};

/** États d'un monstre à sa place de repos, ou qui la quitte ou la regagne : il ne marche pas de case en case. */
const AT_REST = new Set(['rest', 'stir', 'rise', 'settle']);

/** Ouverture de la mâchoire selon l'état : il hurle en chassant, halète en écoutant. */
const MOUTH = { patrol: 0, investigate: 0.15, chase: 1, listen: 0.35, rest: 0.12, stir: 0.25, rise: 0.15, settle: 0 };

export class Monster {
  /**
   * `route` : cases entre lesquelles il fait sa ronde. `guard` : direction (N, S, E, W)
   * vers laquelle il monte la garde à sa case de départ. Sans l'un ni l'autre, il erre.
   * `gait` : sa démarche (MONSTER_GAITS). `asleep` : il dort dans le lit voisin de sa case,
   * pris parmi `beds` ; `seated` : il est assis sur le siège voisin de sa case, pris parmi
   * `seats`. Au repos (RESTING), il ne fait ni ronde ni garde.
   */
  constructor({ look, name, cell, gait = 'walk', sensitivity = 1, route = null, guard = null, asleep = false, seated = false, beds, seats, grid, passable, audio, group }) {
    this.name = name;
    this.gait = MONSTER_GAITS[gait];
    if (!this.gait) throw new Error(`${name} : démarche inconnue (${gait})`);
    this.grid = grid;
    this.audio = audio;
    this.sensitivity = sensitivity;
    this.spawnCell = cell;
    this.route = route;
    this.guardYaw = guard ? GUARD_YAW[guard] : null;
    if (asleep && seated) throw new Error(`${name} : il dort ou il est assis, pas les deux`);
    if ((asleep || seated) && (route || guard)) throw new Error(`${name} : un monstre au repos (dormeur, client assis) ne fait ni ronde ni garde`);
    /**
     * Où il se repose : ses appuis dans son lit (bedAnchors) ou sur son siège (seatAnchors),
     * et les réglages de ce repos (RESTING). Null pour les autres.
     */
    this.perch = asleep ? bedAnchors(beds, cell, name, grid) : seated ? seatAnchors(seats, cell, name, grid) : null;
    this.habit = asleep ? RESTING.asleep : seated ? RESTING.seated : null;
    this.walker = new PathWalker(grid, passable);
    /** En ronde, il ne passe que par les portes ouvertes : il ne défonce que pour rejoindre un bruit. */
    this.roamable = (x, z) => passable(x, z) && !grid.isClosedDoor(x, z);
    this.body = buildCharacter(look, this.gait);
    group.add(this.body.root);
    // Cibles de patrouille : tout le sol de l'étage, sauf la cabine d'ascenseur, l'escalier et les portes.
    this.patrolCells = [];
    grid.rows.forEach((row, z) => [...row].forEach((ch, x) => {
      if (ch !== 'E' && !STAIR_CHARS.has(ch) && !grid.isDoor(x, z) && grid.walkable(x, z)) this.patrolCells.push([x, z]);
    }));
    this.breath = null;
    /** Faux quand son étage n'est pas celui du joueur : il vit, mais ne s'entend pas. */
    this.audible = true;
    /** Rappel (état, état précédent) pour le scénario. */
    this.onStateChange = null;
    this.reset();
  }

  get position() { return this.walker.pos; }

  get soundPosition() { return { x: this.position.x, y: this.#ground + headHeight(this.body), z: this.position.z }; }

  get #ground() { return this.grid.heightAt(this.position.x, this.position.z); }

  get #sfx() { return this.audible ? this.audio : SILENT; }

  reset() {
    const spawn = cellCenter(...this.spawnCell);
    this.walker.placeAt(spawn.x, spawn.z);
    this.walker.yaw = this.guardYaw ?? 0;
    this.routeIndex = 0;
    this.routeStep = 1;
    this.resetProgress();
    this.yielded = false;
    this.state = 'patrol';
    this.timer = rand(1, 3);
    this.phase = 0;
    this.frozen = false;
    this.joltIn = 0;
    /** Secondes qu'il reste sur place à se cabrer avant de foncer (`windup` de sa démarche). */
    this.windup = 0;
    this.stride = 0;
    this.mouth = 0;
    this.growlIn = rand(6, 12);
    this.clickIn = 0;
    /** Force du bruit qu'il suit, telle qu'il l'a entendue, et depuis combien de secondes. */
    this.lure = { loudness: 0, age: 0 };
    /** Au repos : 1 couché ou assis, 0 debout (poseAtRest) ; secondes sans rien entendre ; le bruit qui l'en a tiré. */
    this.rest = 0;
    this.quiet = 0;
    this.wakeNoise = null;
    this.stirring = 0;
    if (this.perch) {
      const place = this.perch.lying ?? this.perch.seat;
      this.walker.placeAt(place.x, place.z);
      this.walker.yaw = place.yaw;
      this.state = 'rest';
      this.rest = 1;
    }
  }

  #setState(next) {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    if (next === 'chase') {
      this.#sfx.screech(this.soundPosition);
      this.windup = this.gait.windup ?? 0;
    }
    else if (next === 'investigate') this.#sfx.growl(this.soundPosition, 0.7);
    this.onStateChange?.(next, previous);
  }

  /**
   * Reçoit un bruit `{ x, z, radius, alarming }`. Renvoie vrai s'il l'a entendu.
   * Un bruit alarmant le fait foncer, d'aussi loin qu'il l'entende. Couvert par un bruit plus
   * fort qu'il suit encore (MONSTER.noiseFade), il ne s'en détourne pas : un téléphone qui
   * sonne près de lui l'emporte sur la porte qu'on referme.
   */
  hear({ x, z, radius, alarming = false, throughWalls = false }) {
    const distance = this.walker.distanceTo({ x, z });
    const walls = throughWalls ? 0 : this.grid.wallsBetween(this.position.x, this.position.z, x, z);
    const drowsy = this.state === 'rest' ? this.habit.hearing : 1;
    const reach = radius * this.sensitivity * drowsy * WALL_DAMPING ** walls;
    if (distance > reach) return false;
    this.quiet = 0;
    const loudness = reach / Math.max(distance, POINT_BLANK);
    if (loudness < this.#lureLoudness) return true;
    this.lure = { loudness, age: 0 };
    if (AT_REST.has(this.state)) {
      this.#wake({ x, z });
      return true;
    }
    const chasing = alarming || this.state === 'chase' || distance < MONSTER.chaseTriggerDistance;
    this.#setState(chasing ? 'chase' : 'investigate');
    this.walker.goTo(toCell(x), toCell(z));
    return true;
  }

  /**
   * Un bruit parvient au monstre à sa place de repos : couché ou assis, il se met à remuer ;
   * en train de s'y réinstaller, il se relève. Il retient le bruit qu'il suit (hear), qu'il ira
   * voir une fois debout.
   */
  #wake(noise) {
    this.wakeNoise = noise;
    if (this.state === 'rest') {
      this.#setState('stir');
      this.timer = this.habit.stir;
      this.#sfx.growl(this.soundPosition, 0.3);
    } else if (this.state === 'settle') this.#setState('rise');
  }

  /** Force qu'a encore pour lui le bruit qu'il suit : elle s'estompe en MONSTER.noiseFade s. */
  get #lureLoudness() { return this.lure.loudness * Math.max(0, 1 - this.lure.age / MONSTER.noiseFade); }

  update(dt, time) {
    this.lure.age += dt;
    if (AT_REST.has(this.state)) {
      this.#updateAtRest(dt, time);
      return;
    }
    if (this.perch) this.quiet += dt;
    // En ronde, une porte qu'on vient de fermer devant lui l'arrête : il repartira ailleurs.
    const next = this.walker.path[0];
    if (!this.hunting && next && this.grid.isClosedDoor(...next)) this.walker.stop();
    this.#checkProgress(dt);
    if (this.walker.arrived) this.#think(dt);
    if (this.#atPost) this.walker.turnTowards(this.guardYaw, dt);
    const pace = this.state === 'chase' ? this.gait.chaseSpeed : this.gait.speed;
    this.windup = Math.max(0, this.windup - dt);
    const rearing = this.windup > 0;
    const moved = rearing ? 0 : this.walker.step(dt, SPEED[this.state] * pace * this.#jolt(dt));
    this.#animate(dt, time, moved, rearing);

    if (this.state === 'patrol') {
      this.growlIn -= dt;
      if (this.growlIn <= 0) {
        this.#sfx.growl(this.soundPosition, 0.45);
        this.growlIn = rand(8, 16);
      }
    }
  }

  /**
   * À sa place de repos (lit ou siège) : il remue (`stir` s), se lève, ou s'y réinstalle. Pour
   * s'y réinstaller, il en gagne d'abord le bord à pied, s'y tourne dos au meuble, puis s'assoit
   * (et s'allonge, dans un lit).
   */
  #updateAtRest(dt, time) {
    let moved = 0;
    if (this.state === 'stir') {
      this.timer -= dt;
      if (this.timer <= 0) this.#setState('rise');
    } else if (this.state === 'rise') {
      this.rest = Math.max(0, this.rest - dt / this.habit.rise);
      if (this.rest === 0) {
        this.#getUp();
        return;
      }
    } else if (this.state === 'settle') {
      // Il ne s'assoit qu'arrivé au bord et tourné dos au meuble ; ensuite, poseAtRest le mène.
      const seated = this.rest > 0;
      moved = seated ? 0 : this.#approachPerch(dt);
      if (seated || (moved === 0 && Math.cos(this.walker.yaw - this.perch.stand.yaw) > 0.995)) {
        this.rest = Math.min(1, this.rest + dt / this.habit.rise);
      }
      if (this.rest === 1) this.#setState('rest');
    }
    this.stirring += (Number(this.state === 'stir') - this.stirring) * (1 - Math.exp(-3 * dt));
    this.#animate(dt, time, moved, false);
  }

  /** Debout : il va voir le bruit qui l'a tiré de son repos, sans se presser, et vit comme les autres. */
  #getUp() {
    this.resetProgress();
    const noise = this.wakeNoise;
    this.wakeNoise = null;
    if (noise && this.walker.goTo(toCell(noise.x), toCell(noise.z))) this.#setState('investigate');
    else {
      this.#setState('patrol');
      this.timer = rand(0.5, 2);
    }
  }

  /** Marche droit jusqu'au bord du lit ou du siège, puis se tourne dos au meuble. Renvoie la distance parcourue. */
  #approachPerch(dt) {
    const { stand } = this.perch;
    const pos = this.walker.pos;
    const distance = this.walker.distanceTo(stand);
    if (distance < 0.01) {
      this.walker.turnTowards(stand.yaw, dt);
      return 0;
    }
    this.walker.turnTowards(Math.atan2(stand.x - pos.x, stand.z - pos.z), dt);
    const step = Math.min(distance, MONSTER.patrolSpeed * this.gait.speed * dt);
    pos.x += ((stand.x - pos.x) / distance) * step;
    pos.z += ((stand.z - pos.z) / distance) * step;
    return step;
  }

  /** Vrai quand un dormeur ou un client assis n'a rien entendu depuis `calm` s (RESTING) : il regagne sa place. */
  get #weary() { return this.perch !== null && this.quiet >= this.habit.calm; }

  /**
   * Anime le corps (pas, bouche, respiration) après un déplacement de `moved` m. À sa place de
   * repos (ou en train de la quitter), poseAtRest place le corps et le monstre se tient où il
   * le pose.
   */
  #animate(dt, time, moved, rearing) {
    // Un appui (pied ou main) à chaque fois que la phase passe un multiple de π.
    const before = Math.floor(this.phase / Math.PI);
    this.phase += (moved * Math.PI) / this.gait.stride;
    const step = Math.floor(this.phase / Math.PI);
    if (step !== before) this.#sfx.monsterStep(this.soundPosition, this.gait.steps[step % this.gait.steps.length]);
    // Figé par un à-coup, il garde la pose au milieu de son pas.
    if (!this.frozen) this.stride += (Number(moved > 0) - this.stride) * (1 - Math.exp(-8 * dt));

    const listening = this.state === 'listen';
    this.mouth += (MOUTH[this.state] - this.mouth) * (1 - Math.exp(-6 * dt));
    animateCharacter(this.body, {
      phase: this.phase,
      stride: this.stride,
      time,
      lean: this.state === 'chase' ? 0.2 : 0,
      twitch: listening || this.frozen || rearing ? Math.sin(time * 11) * Math.sin(time * 2.3) * 0.5 : 0,
      mouth: this.mouth,
    });
    if (this.rest > 0) {
      const at = poseAtRest(this.body, this.rest, this.perch, { stir: this.stirring, time });
      this.walker.pos.x = at.x;
      this.walker.pos.z = at.z;
      this.walker.yaw = at.yaw;
    } else {
      this.body.root.position.set(this.position.x, this.#ground, this.position.z);
      this.body.root.rotation.y = this.walker.yaw;
    }

    this.breath ??= this.audio.createBreath();
    const [rate, level] = BREATH[this.state];
    this.breath.update(this.soundPosition, rate, this.audible ? level : 0);
  }

  /**
   * Facteur de vitesse d'une démarche par à-coups (`jolt`) : 0 tant qu'il est figé, puis
   * `jolt.speed` le temps d'un bond. Sans à-coups, 1.
   */
  #jolt(dt) {
    const { jolt } = this.gait;
    if (!jolt) return 1;
    this.joltIn -= dt;
    if (this.joltIn <= 0) {
      this.frozen = !this.frozen && !this.walker.arrived;
      this.joltIn = rand(...(this.frozen ? jolt.freeze : jolt.lurch));
    }
    return this.frozen ? 0 : jolt.speed;
  }

  /** Décide de la suite quand le chemin courant est terminé. */
  #think(dt) {
    if (this.state === 'investigate' || this.state === 'chase') {
      this.#setState('listen');
      this.timer = MONSTER.listenTime;
      this.clickIn = 0.3;
      return;
    }
    this.timer -= dt;
    if (this.state === 'listen') {
      this.clickIn -= dt;
      if (this.clickIn <= 0) {
        this.#sfx.echoClicks(this.soundPosition);
        this.clickIn = rand(0.8, 1.4);
      }
      if (this.timer <= 0) {
        this.#setState('patrol');
        this.timer = rand(0.5, 2);
      }
      return;
    }
    if (this.#weary && this.#inSpawnCell) {
      this.#setState('settle');
      return;
    }
    if (this.timer <= 0 && !this.#atPost) {
      // Une case qu'une porte fermée isole est simplement abandonnée : il en visera une autre.
      // Un dormeur que la porte de sa chambre empêche de regagner son lit erre en attendant.
      const reached = this.walker.goTo(...this.#nextPatrolCell(), this.roamable);
      if (!reached && this.#weary) this.walker.goTo(...this.#randomCell(), this.roamable);
      this.timer = rand(1, 4);
    }
  }

  /** Repart de zéro pour juger s'il avance (MONSTER.stuck). */
  resetProgress() {
    const { after, spread } = MONSTER.stuck;
    this.progress = { x: this.position.x, z: this.position.z, timer: rand(after - spread, after + spread) };
  }

  /**
   * Un chemin devant lui, mais il piétine (un autre monstre en face dans un passage trop
   * étroit, un meuble) : il fait demi-tour. Celui qui cède le premier libère l'autre, qui
   * repart de zéro pour juger s'il avance (keepApart) : sans quoi, bloqué depuis aussi
   * longtemps, il ferait demi-tour lui aussi.
   */
  #checkProgress(dt) {
    // Cabré avant de bondir, il ne piétine pas : il attend exprès.
    if (this.walker.arrived || this.windup > 0) {
      this.resetProgress();
      return;
    }
    this.progress.timer -= dt;
    if (this.progress.timer > 0) return;
    const moved = this.walker.distanceTo(this.progress);
    this.resetProgress();
    if (moved < MONSTER.stuck.distance) this.#turnBack();
  }

  /**
   * Demi-tour : sur une ronde, il la reprend en sens inverse ; sinon (il errait, ou accourait
   * vers un bruit, qu'il abandonne), il part vers une case derrière lui. Il doit vraiment
   * s'éloigner : resté planté dans le passage, il bloquerait l'autre, qui céderait à son
   * tour. Un gardien attend avant de regagner son poste.
   */
  #turnBack() {
    const heading = this.walker.heading;
    this.walker.stop();
    this.yielded = true;
    this.#setState('patrol');
    this.timer = rand(1, 3);
    if (this.guardYaw !== null || !heading) return;
    if (this.route) {
      // La case visée était route[index - pas] : on repart vers celle d'avant, à rebours.
      const n = this.route.length;
      this.routeIndex = (((this.routeIndex - 2 * this.routeStep) % n) + n) % n;
      this.routeStep = -this.routeStep;
      if (this.walker.goTo(...this.#nextPatrolCell(), this.roamable)) return;
    }
    // Les cases derrière lui, dans le désordre : la première qu'il peut atteindre (beaucoup
    // sont dans des chambres fermées).
    const behind = this.patrolCells.filter(([x, z]) => {
      const c = cellCenter(x, z);
      return (c.x - this.position.x) * heading.x + (c.z - this.position.z) * heading.z < -CELL;
    });
    for (let tries = 0; tries < RETREAT_TRIES && behind.length; tries++) {
      const [cell] = behind.splice(Math.floor(Math.random() * behind.length), 1);
      if (this.walker.goTo(...cell, this.roamable)) return;
    }
  }

  /** Vrai quand il accourt vers un bruit : seul cas où il défonce une porte fermée sur son chemin. */
  get hunting() { return this.state === 'investigate' || this.state === 'chase'; }

  /** Vrai quand un gardien est revenu à son poste et n'a rien entendu depuis. */
  get #atPost() {
    return this.guardYaw !== null && this.state === 'patrol' && this.walker.arrived && this.#inSpawnCell;
  }

  get #inSpawnCell() {
    const [x, z] = this.walker.cell;
    return x === this.spawnCell[0] && z === this.spawnCell[1];
  }

  #randomCell() { return this.patrolCells[Math.floor(Math.random() * this.patrolCells.length)]; }

  #nextPatrolCell() {
    if (this.guardYaw !== null || this.#weary) return this.spawnCell;
    if (this.route) {
      const n = this.route.length;
      const cell = this.route[this.routeIndex];
      this.routeIndex = (this.routeIndex + this.routeStep + n) % n;
      return cell;
    }
    return this.#randomCell();
  }
}
