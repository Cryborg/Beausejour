// Client ou employé de l'hôtel devenu monstre : aveugle, il ne réagit qu'au bruit.
//
// États : patrol (erre, fait sa ronde ou monte la garde), investigate (va voir un
// bruit lointain), chase (fonce sur un bruit proche), listen (s'arrête et sonde la pièce).
// Un monstre au repos (dormeur dans son lit, client assis sur son siège) a quatre états de plus
// (AT_REST) : rest (couché ou assis), stir (un bruit l'a tiré de là, il remue), rise (il se
// lève), settle (il regagne sa place et s'y réinstalle).
// Il ne connaît jamais la position du joueur, seulement celle du bruit qu'il suit : le plus fort
// qu'il ait entendu, tant que son souvenir ne s'est pas estompé (MONSTER.noiseFade).
//
// Ce module ne fait que décider (état, ouïe, chemin, repos, démarche) : ni three.js, ni
// canvas, ni son. Il tourne tel quel dans Node (tools/monde.mjs, tests/). Son corps, son
// animation et ses bruits sont à sa vue (monster-view.js), qui lit son état à chaque image.
import { CELL, MONSTER, MONSTER_GAITS, PASSING, PHONE, RESTING, WALKER_RADIUS, WALL_DAMPING } from './config.js';
import { STAIR_CHARS, cellCenter, toCell } from './grid.js';
import { PathWalker } from './walker.js';
import { bedAnchors, restPlace, seatAnchors } from './resting.js';

const rand = (a, b) => a + Math.random() * (b - a);
/** Cases essayées, au plus, pour trouver où battre en retraite (A* à chaque essai). */
const RETREAT_TRIES = 12;
/** Distance (m) au centre d'une porte fermée où un monstre qui va la franchir la défonce. */
const BASH_DISTANCE = 1.5;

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

/**
 * Un monstre qui accourt vers un bruit (`hunting`) et va franchir une porte fermée la défonce.
 * En ronde, il ne touche pas aux portes (Monster.roamable) ; une porte verrouillée, jamais.
 * Ouvre ces portes dans la grille et renvoie leurs cases : au jeu de les faire voler en éclats.
 */
export function bashDoors(monsters, grid) {
  const walkers = monsters.filter((m) => m.hunting).map((m) => m.walker);
  const bashed = [];
  if (walkers.length === 0) return bashed;
  for (const [cx, cz] of grid.doorCells()) {
    if (!grid.isClosedDoor(cx, cz) || grid.isLockedDoor(cx, cz)) continue;
    const heading = (w) => w.path[0]?.[0] === cx && w.path[0][1] === cz;
    const center = cellCenter(cx, cz);
    if (!walkers.some((w) => heading(w) && w.distanceTo(center) < BASH_DISTANCE)) continue;
    grid.setDoorClosed(cx, cz, false);
    bashed.push([cx, cz]);
  }
  return bashed;
}

/**
 * Fait vivre les monstres d'un étage le temps `dt` : ils s'écartent les uns des autres
 * (keepApart), décident et avancent, puis défoncent les portes sur leur chemin (bashDoors).
 * Renvoie les cases des portes défoncées.
 */
export function updateMonsters(monsters, grid, dt) {
  keepApart(monsters, grid);
  for (const monster of monsters) monster.update(dt);
  return bashDoors(monsters, grid);
}

/**
 * Un bruit (`{ x, z, radius, alarming, throughWalls }`, voir Monster.hear) parvient aux
 * monstres d'un étage, et à eux seuls.
 */
export function emitNoise(monsters, noise) {
  for (const monster of monsters) monster.hear(noise);
}

/**
 * Le bruit d'une sonnerie de téléphone posé en `{ x, z }` : seule exception à WALL_DAMPING,
 * elle porte à PHONE.radius m à travers les murs, sur l'étage du téléphone (emitNoise).
 */
export const phoneRing = ({ x, z }) => ({ x, z, radius: PHONE.radius, throughWalls: true });

/**
 * Le monstre qui attrape le joueur, ou undefined : seul le contact tue (MONSTER.catchDistance),
 * à la même hauteur (pas d'un palier à la volée), jamais à travers un mur ni une porte fermée,
 * dont on peut frôler le battant. `position` : celle du joueur, `ground` : la hauteur de son sol.
 * C'est la seule règle qui lise la position du joueur : un monstre ne la connaît jamais.
 */
export function catcherOf(monsters, grid, position, ground) {
  return monsters.find((m) => m.walker.distanceTo(position) < MONSTER.catchDistance
    && Math.abs(grid.heightAt(m.position.x, m.position.z) - ground) < 1
    && grid.wallsBetween(m.position.x, m.position.z, position.x, position.z) === 0);
}

/** La démarche d'un monstre déclaré dans levels.js (`gait`, `walk` par défaut, voir MONSTER_GAITS). */
export function gaitOf({ name, gait = 'walk' }) {
  const found = MONSTER_GAITS[gait];
  if (!found) throw new Error(`${name} : démarche inconnue (${gait})`);
  return found;
}

/** En deçà de cette distance (m), un bruit ne lui paraît pas plus fort. */
const POINT_BLANK = 1;

/** Orientation d'un gardien à son poste (convention de PathWalker : 0 regarde vers +z). */
const GUARD_YAW = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };

const SPEED = {
  patrol: MONSTER.patrolSpeed,
  investigate: MONSTER.investigateSpeed,
  chase: MONSTER.chaseSpeed,
  listen: 0,
};

/** États d'un monstre à sa place de repos, ou qui la quitte ou la regagne : il ne marche pas de case en case. */
const AT_REST = new Set(['rest', 'stir', 'rise', 'settle']);

export class Monster {
  /**
   * `route` : cases entre lesquelles il fait sa ronde. `guard` : direction (N, S, E, W)
   * vers laquelle il monte la garde à sa case de départ. Sans l'un ni l'autre, il erre.
   * `gait` : sa démarche (MONSTER_GAITS). `asleep` : il dort dans le lit voisin de sa case,
   * pris parmi `beds` ; `seated` : il est assis sur le siège voisin de sa case, pris parmi
   * `seats` (lits et sièges : restingPlace de world.js). Au repos (RESTING), il ne fait ni
   * ronde ni garde. `look` (sa silhouette) ne regarde que sa vue.
   */
  constructor({ name, cell, gait, sensitivity = 1, route = null, guard = null, asleep = false, seated = false, beds, seats, grid, passable }) {
    this.name = name;
    this.gait = gaitOf({ name, gait });
    this.grid = grid;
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
    // Cibles de patrouille : tout le sol de l'étage, sauf la cabine d'ascenseur, l'escalier et les portes.
    this.patrolCells = [];
    grid.rows.forEach((row, z) => [...row].forEach((ch, x) => {
      if (ch !== 'E' && !STAIR_CHARS.has(ch) && !grid.isDoor(x, z) && grid.walkable(x, z)) this.patrolCells.push([x, z]);
    }));
    /** Rappel (état, état précédent) pour le scénario. */
    this.onStateChange = null;
    /**
     * Rappel (son, argument) quand il fait du bruit : `screech` (il se lance en chasse),
     * `growl` (volume), `echoClicks` (il sonde la pièce), `monsterStep` (son appui, tiré dans
     * `steps` de sa démarche). Sa vue le fait entendre, de sa tête. Ces bruits ne sont pas
     * ceux du jeu : les autres monstres ne les entendent pas.
     */
    this.onSound = null;
    this.reset();
  }

  get position() { return this.walker.pos; }

  /**
   * Vrai quand il est à sa place de repos, ou la quitte, ou la regagne : sa vue le pose alors
   * dans son lit ou sur son siège (poseAtRest).
   */
  get atRest() { return AT_REST.has(this.state); }

  /** Vrai quand il se cabre sur place avant de foncer (`windup` de sa démarche). */
  get rearing() { return !this.atRest && this.windup > 0; }

  #sound(name, arg) { this.onSound?.(name, arg); }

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
    /** Avancement de sa démarche : il pose un pied (ou une main) chaque fois qu'elle passe un multiple de π. */
    this.phase = 0;
    /** Distance (m) parcourue à la dernière mise à jour. */
    this.moved = 0;
    this.frozen = false;
    this.joltIn = 0;
    /** Secondes qu'il reste sur place à se cabrer avant de foncer (`windup` de sa démarche). */
    this.windup = 0;
    this.growlIn = rand(6, 12);
    this.clickIn = 0;
    /** Force du bruit qu'il suit, telle qu'il l'a entendue, et depuis combien de secondes. */
    this.lure = { loudness: 0, age: 0 };
    /** Au repos : 1 couché ou assis, 0 debout (restStages) ; secondes sans rien entendre ; le bruit qui l'en a tiré. */
    this.rest = 0;
    this.quiet = 0;
    this.wakeNoise = null;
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
      this.#sound('screech');
      this.windup = this.gait.windup ?? 0;
    }
    else if (next === 'investigate') this.#sound('growl', 0.7);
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
    if (this.atRest) {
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
      this.#sound('growl', 0.3);
    } else if (this.state === 'settle') this.#setState('rise');
  }

  /** Force qu'a encore pour lui le bruit qu'il suit : entière pendant MONSTER.noiseFade s, nulle ensuite. */
  get #lureLoudness() { return this.lure.age < MONSTER.noiseFade ? this.lure.loudness : 0; }

  update(dt) {
    this.lure.age += dt;
    if (this.atRest) {
      this.#updateAtRest(dt);
      return;
    }
    if (this.perch) this.quiet += dt;
    // En ronde, une porte qu'on vient de fermer devant lui l'arrête : il repartira ailleurs.
    const next = this.walker.path[0];
    if (!this.hunting && next && this.grid.isClosedDoor(...next)) this.walker.stop();
    // Dans l'embrasure d'une porte fermée, il reste de son côté du battant : en ronde, il repart
    // ailleurs ; s'il accourt, son chemin repasse par la porte, qu'il défoncera (bashDoors).
    if (this.walker.crossesClosedLeaf()) {
      const goal = this.walker.path.at(-1);
      this.walker.stop();
      if (this.hunting) this.walker.goTo(...goal);
    }
    this.#checkProgress(dt);
    if (this.walker.arrived) this.#think(dt);
    if (this.#atPost) this.walker.turnTowards(this.guardYaw, dt);
    const pace = this.state === 'chase' ? this.gait.chaseSpeed : this.gait.speed;
    this.windup = Math.max(0, this.windup - dt);
    const moved = this.windup > 0 ? 0 : this.walker.step(dt, SPEED[this.state] * pace * this.#jolt(dt));
    this.#tread(moved);

    if (this.state === 'patrol') {
      this.growlIn -= dt;
      if (this.growlIn <= 0) {
        this.#sound('growl', 0.45);
        this.growlIn = rand(8, 16);
      }
    }
  }

  /**
   * À sa place de repos (lit ou siège) : il remue (`stir` s), se lève, ou s'y réinstalle. Pour
   * s'y réinstaller, il en gagne d'abord le bord à pied, s'y tourne dos au meuble, puis s'assoit
   * (et s'allonge, dans un lit).
   */
  #updateAtRest(dt) {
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
      // Il ne s'assoit qu'arrivé au bord et tourné dos au meuble ; ensuite, restPlace le mène.
      const seated = this.rest > 0;
      moved = seated ? 0 : this.#approachPerch(dt);
      if (seated || (moved === 0 && Math.cos(this.walker.yaw - this.perch.stand.yaw) > 0.995)) {
        this.rest = Math.min(1, this.rest + dt / this.habit.rise);
      }
      if (this.rest === 1) this.#setState('rest');
    }
    this.#tread(moved);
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
   * Après un déplacement de `moved` m : un appui (pied ou main) chaque fois que la phase de sa
   * démarche passe un multiple de π. À sa place de repos (ou en train de la quitter), il se
   * tient là où le mène son lever (restPlace).
   */
  #tread(moved) {
    this.moved = moved;
    const before = Math.floor(this.phase / Math.PI);
    this.phase += (moved * Math.PI) / this.gait.stride;
    const step = Math.floor(this.phase / Math.PI);
    if (step !== before) this.#sound('monsterStep', this.gait.steps[step % this.gait.steps.length]);
    if (this.rest > 0) {
      const at = restPlace(this.rest, this.perch);
      this.walker.pos.x = at.x;
      this.walker.pos.z = at.z;
      this.walker.yaw = at.yaw;
    }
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
        this.#sound('echoClicks');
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
