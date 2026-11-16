// Menuiseries et moulures posées le long des murs : plinthe, lambris à panneaux, cimaise et
// corniche dans l'hôtel, chemin de câbles dans le parking. Ce sont de vrais volumes, pas un
// dessin sur le mur : ils accrochent la torche, se creusent d'ombre et ont leur propre matière
// (bois verni contre papier mat). Tout se déduit de la carte : chaque face de mur qui regarde
// une case ouverte reçoit le profil du style de l'étage.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, DOOR_HEIGHT, WALL_HEIGHT, WINDOW } from './config.js';
import { DOOR_CHARS, STAIR_CHARS, WALL_LIKE } from './grid.js';
import { flat, material } from './materials.js';
import * as T from './textures.js';

/** Dessus du lambris et de sa cimaise (m) : sous les miroirs, les panneaux et les coffres fixés aux murs. */
const DADO = 0.92;
const RAIL_TOP = 0.985;
/** Dessus de la plinthe (m). */
const SKIRTING = 0.12;
/** Saillie du cadre des panneaux, et largeur de ses montants et traverses (m). */
const FRAME = { depth: 0.03, width: 0.08 };
/** Un montant tous les tant de mètres : quatre panneaux par case. */
const PANEL_SPACING = CELL / 4;
/** Retrait (m) du champ en relief d'un panneau par rapport à son cadre. */
const FIELD_INSET = 0.045;

/**
 * Profils, par style d'étage. Chaque pièce court le long du mur : `part` (sa matière, clé de
 * `parts`), `y` ([bas, haut] en m), `depth` (sa saillie hors du mur). `upright` : fil du bois
 * debout. `every` ([début, longueur] en m) : au lieu de courir d'un bout à l'autre, la pièce
 * se répète tous les PANEL_SPACING, à partir de `début` après chaque axe de montant.
 */
const PROFILES = {
  hotel: [
    { part: 'wood', y: [0, SKIRTING], depth: 0.036 },
    // Lambris : fond, cadre (traverses et montants), et un champ en relief dans chaque panneau.
    { part: 'wood', y: [SKIRTING, DADO], depth: 0.008, upright: true },
    { part: 'wood', y: [SKIRTING, SKIRTING + FRAME.width], depth: FRAME.depth },
    { part: 'wood', y: [DADO - FRAME.width, DADO], depth: FRAME.depth },
    { part: 'wood', y: [SKIRTING + FRAME.width, DADO - FRAME.width], depth: FRAME.depth, upright: true, every: [-FRAME.width / 2, FRAME.width] },
    {
      part: 'wood',
      y: [SKIRTING + FRAME.width + FIELD_INSET, DADO - FRAME.width - FIELD_INSET],
      depth: 0.02,
      upright: true,
      every: [FRAME.width / 2 + FIELD_INSET, PANEL_SPACING - FRAME.width - FIELD_INSET * 2],
    },
    // Cimaise, puis corniche sous le plafond.
    { part: 'wood', y: [DADO, 0.96], depth: 0.04 },
    { part: 'wood', y: [0.96, RAIL_TOP], depth: 0.055 },
    { part: 'plaster', y: [WALL_HEIGHT - 0.16, WALL_HEIGHT - 0.09], depth: 0.03 },
    { part: 'plaster', y: [WALL_HEIGHT - 0.09, WALL_HEIGHT], depth: 0.07 },
  ],
  parking: [
    { part: 'steel', y: [WALL_HEIGHT - 0.17, WALL_HEIGHT - 0.09], depth: 0.1 },
    { part: 'steel', y: [WALL_HEIGHT - 0.06, WALL_HEIGHT - 0.03], depth: 0.04 },
  ],
};
PROFILES.lobby = PROFILES.hotel;

/** Matières des pièces, partagées par tous les étages. */
const parts = {
  wood: material({ map: T.panellingTexture() }),
  plaster: flat(T.PLASTER_COLOR, 'matte'),
  steel: flat(0x6f757d, 'steel'),
};

/** Les quatre faces d'une case mur : la direction où elle regarde, et l'angle qui y tourne le +z d'une pièce. */
const FACES = [
  { dx: 0, dz: 1, angle: 0 },
  { dx: 0, dz: -1, angle: Math.PI },
  { dx: 1, dz: 0, angle: Math.PI / 2 },
  { dx: -1, dz: 0, angle: -Math.PI / 2 },
];

/** Case ouverte, que les murs habillent : ni mur, ni porte, ni cage d'escalier (elle a son propre revêtement), ni cabine d'ascenseur. */
const isOpen = (grid, x, z) => {
  const ch = grid.char(x, z);
  return !WALL_LIKE.has(ch) && !STAIR_CHARS.has(ch) && ch !== 'E';
};

/** Mur plein ou fenêtre : une case dont les faces portent un profil sur toute leur longueur. */
const isWall = (grid, x, z) => grid.char(x, z) === '#' || grid.char(x, z) === 'W';

/**
 * Tranches de hauteur ([bas, haut]) où la case (x, z) a un mur à habiller : tout le mur,
 * l'allège et l'imposte d'une fenêtre, le linteau d'une porte ; aucune pour une case ouverte.
 */
function wallSpans(grid, x, z) {
  const ch = grid.char(x, z);
  if (ch === '#') return [[0, WALL_HEIGHT]];
  // Le dessus de l'allège est pris par la tablette de la fenêtre, qui déborde du mur.
  if (ch === 'W') return [[0, WINDOW.sill + 0.03], [WALL_HEIGHT - WINDOW.lintel, WALL_HEIGHT]];
  if (DOOR_CHARS.has(ch)) return [[DOOR_HEIGHT + 0.1, WALL_HEIGHT]];
  return [];
}

/**
 * Allongement (m, négatif pour un retrait) d'une pièce de saillie `depth` au bout de la face
 * (x, z, face) qui est du côté `side` (-1 ou +1) de sa longueur. Deux faces qui se croisent à
 * un angle rentrant y superposeraient leurs dessus, qui scintilleraient : celle qui court le
 * long de x s'arrête à la saillie de l'autre. À un angle saillant, c'est elle qui va
 * jusqu'au bout de l'autre. Les faces qui courent le long de z ne bougent pas.
 */
function cornerReach(grid, x, z, face, side, depth) {
  if (face.dz === 0) return 0;
  if (isWall(grid, x + side, z + face.dz)) return -depth;
  if (isOpen(grid, x + side, z + face.dz) && isOpen(grid, x + side, z)) return depth;
  return 0;
}

/**
 * Pièce de `length` × `height` × `depth` m, centrée, le +z vers la pièce. Ses coordonnées de
 * texture sont en mètres (le bois se répète tous les mètres), le fil debout si `upright`.
 */
function bar(length, height, depth, upright) {
  const geometry = new THREE.BoxGeometry(length, height, depth);
  const { uv } = geometry.attributes;
  // Les six faces d'une boîte, dans l'ordre de three.js (±x, ±y, ±z), quatre sommets chacune.
  const sizes = [[depth, height], [depth, height], [length, depth], [length, depth], [length, height], [length, height]];
  for (let i = 0; i < uv.count; i++) {
    const [w, h] = sizes[Math.floor(i / 4)];
    const u = uv.getX(i) * w;
    const v = uv.getY(i) * h;
    uv.setXY(i, upright ? v : u, upright ? u : v);
  }
  return geometry;
}

/** Ajoute à `into` les pièces du profil sur la face `face` de la case mur (x, z). */
function addFace(into, grid, profile, x, z, face) {
  const spans = wallSpans(grid, x, z);
  const full = isWall(grid, x, z);
  for (const piece of profile) {
    const [y0, y1] = piece.y;
    if (!spans.some(([low, high]) => y0 >= low && y1 <= high)) continue;
    // Le long de la face, de -CELL/2 à +CELL/2 autour du milieu de la case : `along` et `length`.
    const start = -CELL / 2 - (full ? cornerReach(grid, x, z, face, face.dz > 0 ? -1 : 1, piece.depth) : 0);
    const end = CELL / 2 + (full ? cornerReach(grid, x, z, face, face.dz > 0 ? 1 : -1, piece.depth) : 0);
    // Une pièce répétée est coupée aux bouts de la face : un montant à cheval sur le bout de la
    // case y laisse sa moitié, la face voisine pose l'autre.
    const runs = piece.every
      ? Array.from({ length: CELL / PANEL_SPACING + 1 }, (_, i) => -CELL / 2 + i * PANEL_SPACING + piece.every[0])
        .map((from) => [Math.max(from, start), Math.min(from + piece.every[1], end)])
        .filter(([from, to]) => to > from)
      : [[start, end]];
    for (const [from, to] of runs) {
      const geometry = bar(to - from, y1 - y0, piece.depth, piece.upright);
      geometry.translate((from + to) / 2, (y0 + y1) / 2, CELL / 2 + piece.depth / 2);
      geometry.rotateY(face.angle);
      geometry.translate(x * CELL + CELL / 2, 0, z * CELL + CELL / 2);
      into[piece.part].push(geometry);
    }
  }
}

/**
 * Menuiseries de l'étage `level` (de levels.js), de grille `grid` : un maillage par matière.
 * Rien dehors (`level.outdoor`, la rampe à ciel ouvert). Elles reçoivent les ombres sans en
 * porter (leur saillie est de quelques centimètres).
 */
export function buildTrim(grid, level) {
  const profile = PROFILES[level.style];
  if (!profile) throw new Error(`Style d'étage sans menuiseries : ${level.style}`);
  const outdoors = (x, z) => (level.outdoor ?? []).some((r) => x >= r.x[0] && x <= r.x[1] && z >= r.z[0] && z <= r.z[1]);
  const pieces = Object.fromEntries(Object.keys(parts).map((part) => [part, []]));
  for (let z = 0; z < grid.h; z++) {
    for (let x = 0; x < grid.w; x++) {
      if (wallSpans(grid, x, z).length === 0) continue;
      for (const face of FACES) {
        const [ox, oz] = [x + face.dx, z + face.dz];
        if (isOpen(grid, ox, oz) && !outdoors(ox, oz)) addFace(pieces, grid, profile, x, z, face);
      }
    }
  }
  const group = new THREE.Group();
  for (const [part, geometries] of Object.entries(pieces)) {
    if (geometries.length === 0) continue;
    const mesh = new THREE.Mesh(mergeGeometries(geometries), parts[part]);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometries.forEach((geometry) => geometry.dispose());
  }
  return group;
}
