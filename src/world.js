// Construit la géométrie 3D d'un étage à partir de sa carte, de ses chambres et de ses
// accessoires (levels.js).
import * as THREE from 'three';
import { CELL, DOOR_HEIGHT, PLAYER, THROW, WALL_HEIGHT, WINDOW } from './config.js';
import { ALARM_TIME } from './puzzle.js';
import { FURNITURE, ROOM_LAYOUTS } from './levels.js';
import { DOOR_CHARS, NEIGHBORS, STAIR_CHARS, WALL_LIKE, cellCenter, toCell, wallFace } from './grid.js';
import { FlickerLight } from './lights.js';
import { flat, material } from './materials.js';
import { instantiate } from './models.js';
import { buildStairTower } from './stairs.js';
import { buildTrim } from './trim.js';
import { findRooms, region } from './rooms.js';
import { SEAT_EXITS } from './resting.js';
import { t } from './i18n.js';
import * as P from './props.js';
import * as T from './textures.js';

const rand = (a, b) => a + Math.random() * (b - a);
const deg = THREE.MathUtils.degToRad;
const WALL_VARIANTS = 3;
const TRIM = flat(0x2e2016, 'varnished');
const HANDLE = flat(0xc9a64a, 'brass');
/** Teinte moyenne du papier peint de chaque étage de chambres, par numéro d'étage, et du hall. */
const WALLPAPERS = ['#4a1f1e', '#293b30', '#342b43', '#473721', '#253344'];
const LOBBY_WALLPAPER = '#4a371f';
/** Largeur (m) de la frise de la moquette des couloirs, le long des murs. */
const CARPET_BORDER = 0.3;
/** Répétitions de la frise par case de long : sa texture, trois fois plus longue que large, garde ses proportions. */
const CARPET_BORDER_REPEAT = Math.round(CELL / (CARPET_BORDER * 3));

/**
 * Angle (rad) d'une porte grande ouverte, un peu moins qu'un angle droit : au-delà, le
 * battant s'enfoncerait dans le mur de l'embrasure. Vitesses : fraction d'ouverture par seconde.
 */
const DOOR_SWING = 1.52;
const DOOR_SPEED = { push: 2.2, bash: 7 };
/** Largeur (m) d'un battant de porte : la case moins le chambranle. */
const DOOR_LEAF = CELL - 0.2;
/** Saillie (m) du chambranle hors du mur, de chaque côté. */
const CASING = 0.06;

/** Direction (plan xz) du battant pour une rotation `yaw` de son pivot : son +x local. */
const leafDirection = (yaw) => ({ x: Math.cos(yaw), z: -Math.sin(yaw) });

/**
 * Porte battante. La grille tient son état (ouverte, fermée, verrouillée), qui décide du
 * passage, du son et de la vue ; la porte n'en garde que l'animation. `object` regroupe
 * chambranle, battant et embrasure : on la vise par n'importe lequel des trois.
 * `room` : la chambre qu'elle ferme, s'il y en a une. `swing` (+1 ou -1) : le côté du battant
 * (son +z ou son -z) vers lequel elle s'ouvre.
 */
class Door {
  constructor(grid, cell, object, pivot, swing) {
    this.grid = grid;
    this.cell = cell;
    this.object = object;
    this.pivot = pivot;
    this.room = null;
    this.swing = swing;
    this.baseYaw = pivot.rotation.y;
    this.openness = this.isOpen ? 1 : 0;
    this.target = this.openness;
    this.speed = DOOR_SPEED.push;
    const c = cellCenter(...cell);
    this.position = { x: c.x, y: 1.2, z: c.z };
    this.hinge = { x: pivot.position.x, z: pivot.position.z };
    this.closedDirection = leafDirection(this.baseYaw);
    this.openDirection = leafDirection(this.baseYaw - swing * DOOR_SWING);
    this.update(0);
  }

  get isOpen() { return !this.grid.isClosedDoor(...this.cell); }

  get locked() { return this.grid.isLockedDoor(...this.cell); }

  unlock() { this.grid.unlock(...this.cell); }

  /** Ouvre la porte (sans effet si elle est verrouillée). */
  open() { this.#swing(false, DOOR_SPEED.push); }

  /** Une porte qu'on défonce s'ouvre d'un coup. */
  bash() { this.#swing(false, DOOR_SPEED.bash); }

  close() { this.#swing(true, DOOR_SPEED.push); }

  #swing(closed, speed) {
    this.grid.setDoorClosed(...this.cell, closed);
    this.target = this.isOpen ? 1 : 0;
    this.speed = speed;
  }

  /** Rétablit un état sauvegardé, sans animation. */
  restore({ closed, locked }) {
    if (!locked) this.unlock();
    this.grid.setDoorClosed(...this.cell, closed);
    this.openness = this.target = this.isOpen ? 1 : 0;
    this.update(0);
  }

  /**
   * Vrai si le joueur, à ce point, est sur le passage du battant qui se referme (le quart de
   * cercle entre la porte ouverte et la porte fermée) : elle ne se ferme pas sur lui. Partout
   * ailleurs, embrasure comprise, on peut la fermer.
   */
  obstructs({ x, z }) {
    const dx = x - this.hinge.x;
    const dz = z - this.hinge.z;
    const r = PLAYER.radius;
    const alongClosed = dx * this.closedDirection.x + dz * this.closedDirection.z;
    const alongOpen = dx * this.openDirection.x + dz * this.openDirection.z;
    return alongClosed > -r && alongOpen > -r && Math.hypot(dx, dz) < DOOR_LEAF + r;
  }

  update(dt) {
    const delta = this.target - this.openness;
    this.openness += Math.sign(delta) * Math.min(Math.abs(delta), dt * this.speed);
    this.pivot.rotation.y = this.baseYaw - this.swing * this.openness * DOOR_SWING;
  }
}

/** Radio-réveils : ceux de l'hôtel clignotent à 00:00 depuis la coupure, celui de la 208 tient sur piles. */
const clockDials = {
  blink: T.clockCanvas(),
  alarm: T.clockCanvas(),
};
const dialMaterials = {
  blink: new THREE.MeshBasicMaterial({ map: clockDials.blink.texture }),
  alarm: new THREE.MeshBasicMaterial({ map: clockDials.alarm.texture }),
};
let blinkOn = null;

/** Fait clignoter les réveils arrêtés (une fois par image, pour tous les étages). */
export function updateClocks(time) {
  const on = Math.floor(time * 1.6) % 2 === 0;
  if (on === blinkOn) return;
  blinkOn = on;
  clockDials.blink.draw(on ? '00:00' : '');
}

/** Affiche sur le réveil de la 208 l'heure tirée pour la partie : à appeler après chaque `drawPuzzle`. */
export function drawAlarmDial() {
  clockDials.alarm.draw(ALARM_TIME);
}

/**
 * Groupe qui, caché, ne tient pas les matrices de ses objets : three.js recompose sinon à
 * chaque rendu celles de tous les objets de la scène, cachés ou non (8 600 objets pour les
 * sept étages, un quart du temps du fil principal). À son réveil, il refait tout son
 * sous-arbre, qui a pu bouger pendant qu'il dormait. Qui lit `matrixWorld` d'un de ses objets
 * sans passer par `getWorldPosition` ou `updateWorldMatrix` (qui remontent les parents
 * eux-mêmes) lit donc la matrice de son dernier rendu visible : `Game.#warmUp` les calcule
 * toutes une fois avant la partie.
 */
class SleepingGroup extends THREE.Group {
  #asleep = false;

  updateMatrixWorld(force) {
    if (!this.visible) {
      this.#asleep = true;
      return;
    }
    super.updateMatrixWorld(force || this.#asleep);
    this.#asleep = false;
  }
}

/** Pluie qui ruisselle derrière les fenêtres : texture partagée, défilement commun. */
const rainTexture = T.rainTexture();

/**
 * Renvoie tout ce dont le jeu a besoin pour un étage : la grille, le groupe 3D, les objets
 * qui masquent la visée (`occluders`), les accessoires nommés (`props`), les portes, les
 * chambres, les téléphones, les prises de courant, les objets à lancer, les lits et les
 * sièges, les lumières, le rideau du parking.
 * `models` : modèles 3D chargés par models.js ; `grids`, `labels`, `index` : tous les
 * étages et le rang de celui-ci (la cage d'escalier les dessine).
 */
export function buildFloor(level, models, { grids, labels, index }) {
  const grid = grids[index];
  const floor = {
    grid,
    level,
    group: new SleepingGroup(),
    occluders: [],
    props: new Map(),
    doors: [],
    rooms: [],
    phones: [],
    throwables: [],
    /** Lits où un dormeur peut se coucher (bedOf), sièges où un client peut s'asseoir (seatOf). */
    beds: [],
    seats: [],
    /** Prises de courant (leur objet, posé en coordonnées du monde), où recharger la lampe. */
    sockets: [],
    outOfOrder: [],
    shutter: null,
    models,
  };
  floor.rooms = findRooms(grid, level.rooms).map((room) => ({ ...room, layoutDef: ROOM_LAYOUTS[room.layout] }));
  const styleOf = floorStyles(grid, level, floor.rooms);
  addShell(floor, styleOf);
  addWalls(floor, index);
  floor.group.add(buildTrim(grid, level));
  addWindows(floor);
  addDoors(floor);
  addShutter(floor);
  floor.rooms.forEach((room) => enclose(floor, room));
  floor.rooms.forEach((room) => furnishRoom(floor, room));
  level.props.forEach((def) => addProp(floor, def));
  floor.throwables = level.throwables.map((def) => placeThrowable(floor, def));
  floor.lights = level.lights.map((def) => new FlickerLight(def, floor.group, level.style));
  const tower = buildStairTower(grids, labels, index);
  if (tower) floor.group.add(tower);
  floor.spawnCell = grid.cellsOf('S')[0] ?? null;
  return floor;
}

// --- Pièces ------------------------------------------------------------------------------

/**
 * Groupe de la pièce `room`, enfant de celui de l'étage, où se range son mobilier : on ne le
 * dessine que si l'œil peut voir dans la pièce (`cullRooms`). Sa transformation reste
 * l'identité : le mobilier s'y pose en coordonnées du monde (placeModel, bedOf).
 * `room.doors` : les portes qui touchent ses cases (celle d'une suite, entre salon et
 * chambre, compte pour les deux) ; `room.sight` : les cases d'où l'œil la voit portes
 * fermées, les siennes et les seuils de ces portes.
 */
function enclose(floor, room) {
  const { grid } = floor;
  room.group = new SleepingGroup();
  room.group.name = `pièce ${room.number ?? room.name ?? room.layout}`;
  floor.group.add(room.group);
  const touches = (door) => room.cells.some(([x, z]) => Math.abs(x - door.cell[0]) + Math.abs(z - door.cell[1]) === 1);
  room.doors = floor.doors.filter(touches);
  room.sight = new Set([...room.cells, ...room.doors.map((door) => door.cell)].map(([x, z]) => grid.key(x, z)));
}

/** Une porte entrebâillée laisse voir la pièce. */
const isAjar = (door) => door.openness > 0;

/**
 * Ne laisse dessiner que les pièces où l'œil (`eye`, en mètres) peut voir : celle où il se
 * trouve (ou sur le seuil d'une de ses portes), et celles dont une porte n'est pas tout à fait
 * fermée. À rappeler pour l'œil de chaque vue (joueur, caméra de surveillance). Renvoie vrai
 * si une pièce vient d'apparaître ou de disparaître (ses ombres sont à refaire).
 */
export function cullRooms(floor, eye) {
  const here = floor.grid.key(toCell(eye.x), toCell(eye.z));
  let changed = false;
  for (const room of floor.rooms) {
    const visible = room.sight.has(here) || room.doors.some(isAjar);
    if (room.group.visible === visible) continue;
    room.group.visible = visible;
    changed = true;
  }
  return changed;
}

/** Revêtement de sol de chaque case (null : pas de sol, mur ou trémie de l'escalier). */
function floorStyles(grid, level, rooms) {
  const styles = new Map();
  for (const room of rooms) {
    const style = room.layoutDef.service ? 'tile' : 'room';
    for (const [x, z] of room.cells) styles.set(grid.key(x, z), style);
  }
  for (const area of level.flooring ?? []) {
    for (let z = area.z[0]; z <= area.z[1]; z++) for (let x = area.x[0]; x <= area.x[1]; x++) styles.set(grid.key(x, z), area.style);
  }
  const fallback = { hotel: 'corridor', lobby: 'marble', parking: 'concrete' }[level.style];
  return (x, z) => {
    const ch = grid.char(x, z);
    if (ch === '#' || ch === 'W') return null;
    if (STAIR_CHARS.has(ch)) return ch === 'L' ? 'concrete' : null;
    if (DOOR_CHARS.has(ch) || ch === 'R') return level.style === 'parking' ? 'concrete' : 'corridor';
    return styles.get(grid.key(x, z)) ?? fallback;
  };
}

// --- Coque : sol, plafond, murs, fenêtres, portes ----------------------------------------

/** Sol et plafond case par case ; percés au-dessus de la cage d'escalier. */
function addShell({ grid, group, level }, styleOf) {
  const parking = level.style === 'parking';
  const ceilingStyle = (x, z) => {
    const ch = grid.char(x, z);
    if (STAIR_CHARS.has(ch) || ch === '#' || ch === 'W') return null;
    if (level.outdoor?.some((r) => x >= r.x[0] && x <= r.x[1] && z >= r.z[0] && z <= r.z[1])) return null;
    return parking ? 'concrete' : 'plaster';
  };
  const tint = cornerTints(grid);
  for (const mesh of tiledSurface(grid, styleOf, 0, 1, T.floorTexture, tint)) {
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.add(...tiledSurface(grid, ceilingStyle, WALL_HEIGHT, -1, T.ceilingTexture, tint));
  group.add(carpetBorders(grid, styleOf));
}

/**
 * Teinte (0,82 à 1) tirée au hasard pour chaque coin de case, interpolée sur la case : de
 * grandes marbrures douces qui passent d'une case à l'autre. `(x, z)` : un coin, en mètres.
 */
function cornerTints(grid) {
  const tints = Array.from({ length: (grid.w + 1) * (grid.h + 1) }, () => rand(0.82, 1));
  return (x, z) => tints[(z / CELL) * (grid.w + 1) + x / CELL];
}

/** Matériau de sol ou de plafond, un par texture, partagé par tous les étages. */
const surfaceMaterials = new Map();
function surfaceMaterial(map) {
  if (!surfaceMaterials.has(map)) surfaceMaterials.set(map, material({ map, vertexColors: true }));
  return surfaceMaterials.get(map);
}

/**
 * Sol ou plafond (`y`, tourné vers le haut si `facing` > 0) : chaque case a le revêtement
 * `styleOf(x, z)` et en tire une des T.SURFACE_VARIANTS textures (`textureOf(style, variant)`).
 * Une maille par texture.
 */
function tiledSurface(grid, styleOf, y, facing, textureOf, tint) {
  const cells = new Map();
  for (let z = 0; z < grid.h; z++) {
    for (let x = 0; x < grid.w; x++) {
      const style = styleOf(x, z);
      if (!style) continue;
      const map = textureOf(style, Math.floor(Math.random() * T.SURFACE_VARIANTS));
      if (!cells.has(map)) cells.set(map, []);
      cells.get(map).push([x, z]);
    }
  }
  return [...cells].map(([map, list]) => new THREE.Mesh(cellQuads(list, y, facing, tint), surfaceMaterial(map)));
}

/** Un carré par case de `cells`, la texture entière sur chacun, teinté aux coins par `tint`. */
function cellQuads(cells, y, facing, tint) {
  const positions = [];
  const uvs = [];
  const colors = [];
  for (const [x, z] of cells) {
    const x0 = x * CELL;
    const x1 = x0 + CELL;
    const z0 = z * CELL;
    const z1 = z0 + CELL;
    const corners = facing > 0 ? [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]] : [[x0, z0], [x1, z1], [x0, z1], [x0, z0], [x1, z0], [x1, z1]];
    for (const [cx, cz] of corners) {
      positions.push(cx, y, cz);
      uvs.push((cx - x0) / CELL, 1 - (cz - z0) / CELL);
      const shade = tint(cx, cz);
      colors.push(shade, shade, shade);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Frise de la moquette des couloirs, posée dessus le long de tout ce qui n'est pas couloir
 * (murs, seuils), une texture par case de long. Les frises le long de x passent 2 mm plus haut
 * que celles le long de z : elles se croisent aux coins sans scintiller.
 */
function carpetBorders(grid, styleOf) {
  const positions = [];
  const uvs = [];
  for (let z = 0; z < grid.h; z++) {
    for (let x = 0; x < grid.w; x++) {
      if (styleOf(x, z) !== 'corridor') continue;
      const [x0, z0] = [x * CELL, z * CELL];
      for (const [dx, dz] of NEIGHBORS.slice(0, 4)) {
        if (styleOf(x + dx, z + dz) === 'corridor') continue;
        // Point de la frise : `along` (0 à 1) le long du mur, `across` (0 à 1) du couloir vers le mur.
        const point = (along, across) => {
          const inset = (1 - across) * CARPET_BORDER;
          if (dz !== 0) return [x0 + along * CELL, dz < 0 ? z0 + inset : z0 + CELL - inset];
          return [dx < 0 ? x0 + inset : x0 + CELL - inset, z0 + along * CELL];
        };
        const y = dz !== 0 ? 0.012 : 0.01;
        let quad = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
        // Les deux triangles doivent regarder vers le haut, quel que soit le côté de la case.
        const [[ax, az], [bx, bz], [cx, cz]] = quad.slice(0, 3).map(([u, v]) => point(u, v));
        if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) quad = [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]];
        for (const [u, v] of quad) {
          const [px, pz] = point(u, v);
          positions.push(px, y, pz);
          uvs.push(u * CARPET_BORDER_REPEAT, v);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const borders = new THREE.Mesh(geometry, material({ map: T.carpetBorderTexture() }));
  borders.receiveShadow = true;
  return borders;
}

/**
 * Matériaux d'ombre des murs, à eux seuls, réglés comme ceux que three.js partage entre tous
 * les objets (profondeur pour la torche, distance pour les lampes). Les murs sont les seuls
 * maillages instanciés : dessinés avec le matériau partagé, ils lui feraient changer de
 * programme deux fois par passe d'ombre (de l'objet ordinaire au mur, puis retour), avec à
 * chaque fois le calcul de sa clé, et une compilation en pleine partie quand le programme
 * quitté n'était plus tenu par aucun matériau (three.js le détruit).
 */
const WALL_SHADOW = {
  depth: new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
  distance: new THREE.MeshDistanceMaterial(),
};

function addWalls(floor, index) {
  const { grid, group, occluders, level } = floor;
  const make = level.style === 'parking'
    ? () => T.concreteWallTexture()
    : () => T.wallpaperTexture(level.style === 'lobby' ? LOBBY_WALLPAPER : WALLPAPERS[index % WALLPAPERS.length]);
  floor.wallMaterials = Array.from({ length: WALL_VARIANTS }, () => material({ map: make() }));
  floor.wallMaterial = floor.wallMaterials[0];
  // Seuls les murs qui bordent un espace ouvert sont visibles.
  const cells = grid.cellsOf('#').filter(([x, z]) => NEIGHBORS.some(([dx, dz]) => !WALL_LIKE.has(grid.char(x + dx, z + dz))));
  const geometry = new THREE.BoxGeometry(CELL, WALL_HEIGHT, CELL);
  const matrix = new THREE.Matrix4();
  const tint = new THREE.Color();
  const variants = floor.wallMaterials.map(() => []);
  cells.forEach((cell) => variants[Math.floor(Math.random() * variants.length)].push(cell));
  variants.forEach((variantCells, v) => {
    const walls = new THREE.InstancedMesh(geometry, floor.wallMaterials[v], variantCells.length);
    variantCells.forEach(([x, z], i) => {
      const c = cellCenter(x, z);
      walls.setMatrixAt(i, matrix.makeTranslation(c.x, WALL_HEIGHT / 2, c.z));
      walls.setColorAt(i, tint.setHSL(0.08, 0.05, rand(0.8, 0.95)));
    });
    walls.castShadow = true;
    walls.receiveShadow = true;
    walls.customDepthMaterial = WALL_SHADOW.depth;
    walls.customDistanceMaterial = WALL_SHADOW.distance;
    group.add(walls);
    occluders.push(walls);
  });
}

/**
 * Pièce d'une porte qui n'en déclare pas (cage d'escalier, bureau, réserve) : jamais le
 * couloir, qui se reconnaît à ce qu'il dessert plus de portes que la pièce. À égalité, le
 * plus petit des deux espaces.
 */
function innerSide(grid, x, z, alongX) {
  const [dx, dz] = alongX ? [0, 1] : [1, 0];
  const sides = [region(grid, x - dx, z - dz), region(grid, x + dx, z + dz)].map((cells) => {
    if (!cells) throw new Error(`Porte (${x}, ${z}) : un mur d'un côté`);
    const doors = new Set();
    for (const [cx, cz] of cells) {
      for (const [ox, oz] of NEIGHBORS.slice(0, 4)) {
        if (DOOR_CHARS.has(grid.char(cx + ox, cz + oz))) doors.add(grid.key(cx + ox, cz + oz));
      }
    }
    return { cells, doors: doors.size };
  });
  sides.sort((a, b) => a.doors - b.doors || a.cells.length - b.cells.length);
  return sides[0].cells;
}

/** Fenêtres sur la rue : allège, imposte, châssis, vitre ; dehors, la ville sous la pluie. */
function addWindows(floor) {
  const { grid, group, occluders, wallMaterial } = floor;
  const glassMaterial = flat(0x88aabb, 'polished', { transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false });
  const { sill, lintel } = WINDOW;
  const glassHeight = WALL_HEIGHT - sill - lintel;
  const sides = new Set();
  for (const [x, z] of grid.cellsOf('W')) {
    const c = cellCenter(x, z);
    const alongX = grid.runsAlongX(x, z);
    group.add(P.block(CELL, sill, CELL, wallMaterial, c.x, sill / 2, c.z));
    group.add(P.block(CELL, lintel, CELL, wallMaterial, c.x, WALL_HEIGHT - lintel / 2, c.z));
    const frame = new THREE.Group();
    frame.position.set(c.x, 0, c.z);
    frame.rotation.y = alongX ? 0 : Math.PI / 2;
    frame.add(P.block(CELL + 0.1, 0.06, CELL + 0.2, TRIM, 0, sill + 0.03, 0));
    frame.add(P.block(CELL, 0.06, 0.1, TRIM, 0, WALL_HEIGHT - lintel, 0));
    for (const fx of [-CELL / 2 + 0.03, 0, CELL / 2 - 0.03]) {
      frame.add(P.block(0.06, glassHeight, 0.08, TRIM, fx, sill + glassHeight / 2, 0));
    }
    frame.add(P.block(CELL, 0.05, 0.08, TRIM, 0, sill + glassHeight * 0.62, 0));
    group.add(frame);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(CELL, glassHeight), glassMaterial);
    glass.position.set(c.x, sill + glassHeight / 2, c.z);
    glass.rotation.y = alongX ? 0 : Math.PI / 2;
    group.add(glass);
    occluders.push(glass);
    if (z === 0) sides.add('N');
    if (z === grid.h - 1) sides.add('S');
  }
  // Une zone à ciel ouvert qui touche le bord de la carte (la rampe du parking) donne sur la rue.
  for (const area of floor.level.outdoor ?? []) {
    if (area.z[0] === 0) sides.add('N');
    if (area.z[1] === grid.h - 1) sides.add('S');
  }
  // La ville d'en face, hors du brouillard, et la pluie qui ruisselle devant.
  for (const side of sides) addBackdrop(floor, side);
}

function addBackdrop({ grid, group }, side) {
  const width = grid.w * CELL + 40;
  const z = side === 'N' ? -9 : grid.h * CELL + 9;
  const city = new THREE.Mesh(new THREE.PlaneGeometry(width, 26), new THREE.MeshBasicMaterial({ map: T.cityTexture(), fog: false }));
  city.position.set(grid.w * CELL / 2, -4, z);
  city.rotation.y = side === 'N' ? 0 : Math.PI;
  const rain = new THREE.Mesh(
    new THREE.PlaneGeometry(width, 8),
    new THREE.MeshBasicMaterial({ map: rainTexture, transparent: true, opacity: 0.18, depthWrite: false, fog: false }),
  );
  rain.position.set(grid.w * CELL / 2, 1.5, side === 'N' ? -1.2 : grid.h * CELL + 1.2);
  rain.rotation.y = city.rotation.y;
  group.add(city, rain);
}

/** Fait ruisseler la pluie (texture commune à tous les étages). */
export function updateRain(dt) {
  rainTexture.offset.y += dt * 0.6;
}

/** Matériau du battant d'une porte de type `kind`, partagé par toutes les portes de ce type. */
const doorMaterials = new Map();
function doorMaterial(kind) {
  if (!doorMaterials.has(kind)) doorMaterials.set(kind, material({ map: T.doorTexture(kind) }));
  return doorMaterials.get(kind);
}

/** Portes : chambranle, battant à poignée, numéro de laiton côté couloir pour les chambres. */
function addDoors(floor) {
  const { grid, group, occluders } = floor;
  const roomOfDoor = new Map(floor.rooms.map((room) => [grid.key(...room.door), room]));
  for (const [x, z] of grid.doorCells()) {
    const c = cellCenter(x, z);
    const room = roomOfDoor.get(grid.key(x, z));
    const nearStairs = NEIGHBORS.slice(0, 4).some(([dx, dz]) => grid.char(x + dx, z + dz) === 'L');
    const kind = nearStairs ? 'fire' : room && !room.layoutDef.service ? 'room' : 'service';
    const lintelHeight = WALL_HEIGHT - DOOR_HEIGHT;
    group.add(P.block(CELL, lintelHeight, CELL, floor.wallMaterial, c.x, DOOR_HEIGHT + lintelHeight / 2, c.z));
    const alongX = grid.runsAlongX(x, z);
    const frame = new THREE.Group();
    frame.position.set(c.x, 0, c.z);
    frame.rotation.y = alongX ? 0 : Math.PI / 2;
    // Le chambranle dépasse du mur plus que les boiseries (trim.js), qui viennent buter dessus.
    for (const side of [-1, 1]) {
      frame.add(P.block(0.1, DOOR_HEIGHT + 0.08, CELL + CASING * 2, TRIM, side * (CELL / 2 - 0.05), DOOR_HEIGHT / 2 + 0.04, 0));
    }
    frame.add(P.block(CELL, 0.1, CELL + CASING * 2, TRIM, 0, DOOR_HEIGHT + 0.03, 0));
    // Embrasure invisible : une porte ouverte se referme en visant le passage, pas son battant.
    P.addHitbox(frame, CELL - 0.16, DOOR_HEIGHT, 0.1, DOOR_HEIGHT / 2);
    const pivot = new THREE.Group();
    pivot.position.set(alongX ? x * CELL + 0.1 : c.x, 0, alongX ? c.z : z * CELL + 0.1);
    pivot.rotation.y = alongX ? 0 : -Math.PI / 2;
    const width = DOOR_LEAF;
    const panel = P.block(width, DOOR_HEIGHT - 0.02, 0.06, doorMaterial(kind), width / 2, DOOR_HEIGHT / 2, 0);
    pivot.add(panel);
    for (const side of [-1, 1]) {
      pivot.add(P.block(0.05, 0.05, 0.05, TRIM, width - 0.12, 1.05, side * 0.05));
      pivot.add(P.block(0.15, 0.03, 0.03, HANDLE, width - 0.17, 1.05, side * 0.08));
    }
    // Le couloir est du côté opposé à la pièce : dans le repère du battant, son +z (`outside`
    // à +1) suit le +z du monde, ou son -x pour une porte dans un mur nord-sud.
    const roomCells = room?.cells ?? innerSide(grid, x, z, alongX);
    const roomSide = roomCells.some(([rx, rz]) => (alongX ? rz < z : rx < x)) ? -1 : 1;
    const outside = alongX ? -roomSide : roomSide;
    if (room?.number) {
      const plate = P.plaque(T.brassNumberTexture(room.number), 0.22, 0.11);
      plate.position.set(width / 2, 1.62, outside * 0.032);
      plate.rotation.y = outside > 0 ? 0 : Math.PI;
      pivot.add(plate);
    }
    const door = new THREE.Group().add(frame, pivot);
    group.add(door);
    occluders.push(panel);
    // Toute porte s'ouvre vers l'intérieur de sa pièce, comme dans un vrai hôtel.
    const entry = new Door(grid, [x, z], door, pivot, -outside);
    entry.room = room ?? null;
    floor.doors.push(entry);
  }
}

/** Rideau métallique du parking (cases R) : il monte dans son coffre quand on l'ouvre. */
function addShutter(floor) {
  const cells = floor.grid.cellsOf('R');
  if (cells.length === 0) return;
  const xs = cells.map(([x]) => x);
  const z = cells[0][1];
  const width = (Math.max(...xs) - Math.min(...xs) + 1) * CELL;
  const shutter = P.buildShutter(width, WALL_HEIGHT - 0.1);
  shutter.position.set(Math.min(...xs) * CELL + width / 2, 0, z * CELL + CELL / 2);
  floor.group.add(shutter);
  floor.occluders.push(shutter.userData.curtain);
  floor.shutter = { object: shutter, curtain: shutter.userData.curtain, openness: 0, height: WALL_HEIGHT - 0.1 };
}

// --- Mobilier ----------------------------------------------------------------------------

/**
 * Meuble (entrée de FURNITURE ou modèle nommé) posé au point donné, tourné de `yaw` (rad),
 * dans `parent` : le groupe de l'étage, ou celui d'une pièce, tous deux sans transformation.
 * Le centre de son empreinte tombe sur le point et sa base à la hauteur voulue, où que soit
 * l'origine du fichier : beaucoup de modèles l'ont décalée (une télé, un lit, un sac).
 */
function placeModel(floor, def, { x, z, y = null, yaw = 0 }, parent = floor.group) {
  const preset = def.f ? FURNITURE[def.f] : { model: def.model, scale: 1, turn: 0 };
  if (!preset) throw new Error(`Meuble inconnu : ${def.f}`);
  const source = floor.models.get(preset.model);
  if (!source) throw new Error(`Modèle 3D « ${preset.model} » non chargé (models.js ne l'a pas trouvé cité par les étages)`);
  const object = instantiate(source, def.tint ?? preset.tint);
  object.scale.setScalar((def.scale ?? 1) * preset.scale);
  object.rotation.y = yaw + deg(preset.turn);
  object.position.set(x, y ?? floor.grid.heightAt(x, z), z);
  parent.add(object);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.x += x - center.x;
  object.position.z += z - center.z;
  // Posé sur sa base, où que soit l'origine du fichier (au milieu pour un sac, sous le sol pour une voiture).
  object.position.y += object.position.y - box.min.y;
  if (preset.solid !== false && def.solid !== false) block(floor, object);
  if (preset.bed) floor.beds.push(restingPlace(object, x, z, yaw, def));
  if (preset.seat) floor.seats.push({ ...restingPlace(object, x, z, yaw, def), exit: seatExit(preset.seat, def) });
  return object;
}

const DOWN = new THREE.Vector3(0, -1, 0);
const RAY = new THREE.Raycaster();

/**
 * Meuble où un monstre se repose (Monster) : un lit où se coucher, un siège où s'asseoir. Son
 * milieu, son orientation (sa face avant, le pied d'un lit, vers le +z de `yaw`), son
 * empreinte au sol, et `topAt(x, z)` : la hauteur de son dessus (matelas, assise) à la
 * verticale d'un point, mesurée sur le modèle, là où le monstre se pose.
 */
function restingPlace(object, x, z, yaw, def) {
  const { min, max } = new THREE.Box3().setFromObject(object);
  const topAt = (px, pz) => {
    RAY.set(new THREE.Vector3(px, max.y + 1, pz), DOWN);
    const [hit] = RAY.intersectObject(object, true);
    if (!hit) throw new Error(`Meuble « ${def.f} » : rien à la verticale de (${px.toFixed(2)}, ${pz.toFixed(2)}), où l'on devait s'y reposer`);
    return hit.point.y;
  };
  return { x, z, yaw, topAt, box: { minX: min.x, maxX: max.x, minZ: min.z, maxZ: max.z } };
}

function seatExit(exit, def) {
  if (!SEAT_EXITS.has(exit)) throw new Error(`Siège « ${def.f} » : côté inconnu (${exit})`);
  return exit;
}

/** L'objet bloque désormais le passage par son empreinte au sol (boîte englobante). */
function block(floor, object) {
  object.updateMatrixWorld(true);
  const { min, max } = new THREE.Box3().setFromObject(object);
  floor.grid.addObstacle({ minX: min.x, maxX: max.x, minZ: min.z, maxZ: max.z, top: max.y });
}

/** Aménage une chambre selon son gabarit, dans son repère (voir ROOM_LAYOUTS) et dans son groupe. */
function furnishRoom(floor, room) {
  const layout = room.layoutDef;
  if (!layout) throw new Error(`Aménagement inconnu : ${room.layout}`);
  for (const item of layout.items) {
    const { x, z } = room.toWorld(item.u, item.v);
    const yaw = room.yaw + deg(item.angle ?? 0);
    if (item.f) {
      placeModel(floor, item, { x, z, y: item.y ?? null, yaw }, room.group);
      continue;
    }
    const object = makeRoomItem(floor, room, item);
    if (!object) continue;
    // La hauteur propre de l'objet (une décalcomanie décollée du sol) s'ajoute à celle de sa pose.
    object.position.set(x, (item.y ?? 0) + object.position.y, z);
    object.rotation.y = yaw;
    room.group.add(object);
  }
}

/** Compteurs qui font varier tableaux et miroirs d'une chambre à l'autre. */
let paintingIndex = 0;
let mirrorIndex = 0;

function makeRoomItem(floor, room, item) {
  switch (item.type) {
    case 'phone': {
      if (layoutHasNoPhone(room)) return null;
      const phone = P.buildPhone();
      floor.phones.push({ number: room.number, object: phone, room });
      return phone;
    }
    case 'clock': {
      if (!room.alarmClock) return P.buildAlarmClock(dialMaterials.blink);
      const clock = P.buildAlarmClock(dialMaterials.alarm);
      floor.props.set('alarmClock', clock);
      return clock;
    }
    case 'painting': return P.buildPainting(paintingIndex++);
    case 'mirrorFrame': return P.buildMirror(mirrorIndex++);
    case 'socket': return addSocket(floor);
    case 'stain': return P.decal(T.stainTexture(), item.size, item.size);
    case 'scratches': return P.plaque(T.scratchesTexture(), 0.7, 0.7, { transparent: true });
    default: throw new Error(`Objet de chambre inconnu : ${item.type}`);
  }
}

const layoutHasNoPhone = (room) => room.layoutDef.phone === false || !room.number;

/** Prise de courant de l'étage : l'appelant la pose sur son mur. */
function addSocket(floor) {
  const socket = P.buildSocket();
  floor.sockets.push(socket);
  return socket;
}

// --- Accessoires de l'étage ----------------------------------------------------------------

/** Position d'un accessoire posé : sa case, décalée de `offset`, à la hauteur `y` ou au sol. */
function posed(floor, def) {
  const c = cellCenter(...def.cell);
  const [dx, dz] = def.offset ?? [0, 0];
  const x = c.x + dx;
  const z = c.z + dz;
  return { x, z, y: def.y ?? floor.grid.heightAt(x, z) };
}

/** Objets plaqués sur une face murale (`face`, `y`, `along`). */
function makeWallProp(floor, def) {
  switch (def.type) {
    case 'socket': return addSocket(floor);
    case 'exit': return P.buildExitSign();
    case 'sign':
    case 'roomRange': return P.plaque(T.signTexture(def.text ?? t(`sign.${def.sign}`)), 0.9, 0.22);
    case 'hotelSign': return P.plaque(T.hotelSignTexture(), 2.4, 0.6);
    case 'liftSign': return P.plaque(T.liftSignTexture(), 0.6, 0.3);
    case 'keyBoard': return P.buildKeyBoard(['307']);
    case 'painting': return P.buildPainting(paintingIndex++);
    case 'hingedPainting': return P.buildHingedPainting(paintingIndex++);
    case 'wallSafe': return P.buildWallSafe();
    case 'postit': return P.addHitbox(P.plaque(T.postitTexture(t('note.postit.body').split('\n')), 0.14, 0.14), 0.35, 0.35, 0.1);
    case 'shutterBox': return P.buildWallBox('shutter');
    case 'keypadBox': return P.buildWallBox('code');
    default: return null;
  }
}

/** Objets posés (au sol, sur un meuble). */
function makePosedProp(def) {
  switch (def.type) {
    case 'ledger': return P.buildLedger();
    case 'note': return P.buildNote();
    case 'bell': return P.buildBell();
    case 'phone': return P.buildPhone();
    case 'pillar': return P.buildPillar();
    case 'flashlight': return P.buildFlashlight();
    case 'fuse': return P.buildFuse();
    case 'remote': return P.buildRemote();
    case 'key': return P.buildKey(def.number);
    case 'liftKey': return P.buildLiftKey();
    case 'stain': return P.decal(T.stainTexture(), def.size, def.size);
    case 'column': return P.buildColumn();
    case 'carpetRunner': return P.buildRunner(...def.size);
    case 'roofGate': return P.buildRoofGate();
    default: return null;
  }
}

/** Objets posés qui bloquent le passage par leur empreinte. */
const SOLID_PROPS = new Set(['pillar', 'column', 'roofGate']);

function addProp(floor, def) {
  const { group, props } = floor;
  if (def.f || def.type === 'model') {
    const { x, z, y } = posed(floor, def);
    const object = placeModel(floor, def, { x, z, y: def.y ?? (def.f ? null : y), yaw: deg(def.angle ?? 0) });
    if (def.id) props.set(def.id, object);
    return;
  }
  let object = null;
  switch (def.type) {
    case 'monitor': object = addMonitor(floor, def); break;
    case 'panel': object = addPanel(floor, def); break;
    case 'storefront': addStorefront(floor, def); return;
    case 'tape': object = P.buildTape(CELL); break;
    case 'parkingMarks': addParkingMarks(floor); return;
    default: break;
  }
  if (!object && def.face) {
    object = makeWallProp(floor, def);
    if (!object) throw new Error(`Accessoire mural inconnu : ${def.type}`);
    const f = wallFace(...def.cell, def.face, def.along ?? 0);
    object.position.set(f.x, def.y, f.z);
    object.rotation.y = f.rotY;
    if (def.type === 'liftSign') addOutOfOrder(floor, object);
    group.add(object);
  } else if (!object) {
    object = makePosedProp(def);
    if (!object) throw new Error(`Accessoire inconnu : ${def.type}`);
    const { x, z, y } = posed(floor, def);
    // La hauteur propre de l'objet (tapis, décalcomanie décollés du sol) s'ajoute à celle de sa pose.
    object.position.set(x, y + object.position.y, z);
    if (def.angle !== undefined) object.rotation.y = deg(def.angle);
    group.add(object);
    if (SOLID_PROPS.has(def.type)) block(floor, object);
    if (def.type === 'phone') floor.phones.push({ number: def.number, object, room: null });
  } else if (!object.parent) {
    const { x, z, y } = posed(floor, def);
    object.position.set(x, y, z);
    object.rotation.y = deg(def.angle ?? 90);
    group.add(object);
  }
  if (def.id) props.set(def.id, object);
}

/** Feuille « HORS SERVICE » scotchée sur le panneau de l'ascenseur, retirée au retour du courant. */
function addOutOfOrder(floor, sign) {
  const paper = P.plaque(T.outOfOrderTexture(), 0.34, 0.26);
  paper.position.set(0.05, -0.08, 0.01);
  paper.rotation.z = rand(-0.12, 0.12);
  sign.add(paper);
  floor.outOfOrder.push(paper);
}

/** Console de surveillance, écran tourné vers `facing` ; l'écran reçoit l'image des caméras (game.js). */
function addMonitor(floor, def) {
  const { desk, crt } = P.buildSecurityDesk(new THREE.MeshBasicMaterial({ color: 0x050805 }));
  const { x, z } = posed(floor, def);
  desk.position.set(x, 0, z);
  desk.rotation.y = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 }[def.facing];
  floor.group.add(desk);
  block(floor, desk);
  return P.addHitbox(crt, 0.7, 0.7, 0.6, 0.25);
}

/** Armoire électrique adossée au mur de la face donnée. */
function addPanel(floor, def) {
  const panel = P.buildElectricPanel();
  const f = wallFace(...def.cell, def.face);
  panel.position.set(f.x, def.y ?? 0, f.z);
  panel.rotation.y = f.rotY;
  panel.translateZ(0.18);
  floor.group.add(panel);
  block(floor, panel);
  return panel;
}

/** Rideau de fer baissé derrière la vitrine du hall (la rangée de fenêtres de la case donnée). */
function addStorefront(floor, def) {
  const { grid } = floor;
  const [cx, z] = def.cell;
  let x0 = cx;
  let x1 = cx;
  while (grid.char(x0 - 1, z) === 'W') x0--;
  while (grid.char(x1 + 1, z) === 'W') x1++;
  const width = (x1 - x0 + 1) * CELL;
  const shutter = P.buildShutter(width, WALL_HEIGHT - 0.4);
  const outside = z === grid.h - 1 ? 1 : -1;
  shutter.position.set(x0 * CELL + width / 2, 0, (z + 0.5) * CELL + outside * 1.3);
  floor.group.add(shutter);
}

/** Marquage des places, peint sur tout le sol du parking. */
function addParkingMarks(floor) {
  const marks = P.plaque(T.parkingMarksTexture(), 36, 18, { transparent: true });
  marks.rotation.x = -Math.PI / 2;
  marks.position.set(30, 0.011, 11);
  marks.receiveShadow = true;
  floor.group.add(marks);
}

/**
 * Objet à lancer posé dans sa case : au sol, un peu n'importe où ; sur un meuble (`y`) ou à
 * un endroit précis (`offset`), exactement là où levels.js le dit, qui le vérifie posé.
 */
function placeThrowable(floor, def) {
  const kind = P.THROWABLES[def.type];
  if (!kind) throw new Error(`Objet à lancer inconnu : ${def.type}`);
  const object = P.addHitbox(kind.build(), 0.35, 0.35, 0.35, 0.12);
  const { x, z, y } = posed(floor, def);
  const scatter = def.offset || def.y !== undefined ? 0 : THROW.scatter;
  object.position.set(x + rand(-scatter, scatter), y + 0.005, z + rand(-scatter, scatter));
  object.rotation.y = rand(0, Math.PI * 2);
  floor.group.add(object);
  return { object, kind: def.type };
}
