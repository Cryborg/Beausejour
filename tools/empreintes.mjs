// Ce que les étages de levels.js posent au sol (meubles des chambres, accessoires), où, et
// l'empreinte de ce qui arrête le passage, sans navigateur ni three.js. Partagé par le
// vérificateur de niveaux (verifier-niveaux.mjs) et le monde sans rendu (monde.mjs).
//
// Les empreintes des meubles viennent de leurs fichiers GLB, comme en jeu (placeModel de
// world.js : centrées sur le point de pose, boîte englobante tournée) ; celles des
// accessoires faits maison sont approchées par leurs cotes (HOMEMADE).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { glbBounds } from './glb.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { FURNITURE, ROOM_LAYOUTS } = await import(`${root}/src/levels.js`);
const { cellCenter, wallFace } = await import(`${root}/src/grid.js`);
const { SEAT_EXITS } = await import(`${root}/src/resting.js`);

export const deg = (d) => (d * Math.PI) / 180;

/**
 * Accessoires faits maison qui bloquent le passage : emprise au sol (largeur, profondeur) et
 * hauteur de ce sur quoi on pose un objet (le plateau du bureau de la console).
 */
export const HOMEMADE = {
  pillar: [0.72, 0.72, 3], column: [0.7, 0.7, 3], roofGate: [0.1, 1.98, 2.2], monitor: [1.6, 0.75, 0.76],
};

/** Orientation d'un objet tourné vers une direction (la console de surveillance, `facing`). */
const FACING = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };

const boundsCache = new Map();
function modelBounds(slug) {
  if (!boundsCache.has(slug)) boundsCache.set(slug, glbBounds(`${root}/assets/modeles/${slug}.glb`));
  return boundsCache.get(slug);
}

/** Boîte au sol, alignée sur les axes, d'un rectangle local [x0, x1] × [z0, z1] tourné de `yaw` et posé en (px, pz). */
function footprint([x0, x1], [z0, z1], scale, yaw, px, pz) {
  const corners = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]].map(([x, z]) => [
    px + scale * (x * Math.cos(yaw) + z * Math.sin(yaw)),
    pz + scale * (-x * Math.sin(yaw) + z * Math.cos(yaw)),
  ]);
  const xs = corners.map(([x]) => x);
  const zs = corners.map(([, z]) => z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), top: Infinity };
}

/**
 * Ce que pose `def` en (x, z), tourné de `yaw` : un meuble (`furniture`), un accessoire fait
 * maison qui bloque (HOMEMADE), ou rien qui compte au sol.
 */
function place(def, x, z, yaw, furniture) {
  const entry = { def, x, z, yaw, box: null, top: 0, solid: false, bed: null, seat: null, problem: null };
  if (furniture) {
    const preset = def.f ? FURNITURE[def.f] : { model: def.model, scale: 1, turn: 0 };
    if (!preset) return { ...entry, problem: `meuble inconnu : ${def.f}` };
    if (!existsSync(`${root}/assets/modeles/${preset.model}.glb`)) return { ...entry, problem: `assets/modeles/${preset.model}.glb introuvable` };
    // Comme en jeu (world.js), le centre de l'empreinte tombe sur le point de pose.
    const { min, max } = modelBounds(preset.model);
    const halfX = (max[0] - min[0]) / 2;
    const halfZ = (max[2] - min[2]) / 2;
    const scale = preset.scale * (def.scale ?? 1);
    const box = footprint([-halfX, halfX], [-halfZ, halfZ], scale, yaw + deg(preset.turn), x, z);
    const top = (def.y ?? 0) + scale * (max[1] - min[1]);
    if (preset.seat && !SEAT_EXITS.has(preset.seat)) return { ...entry, problem: `siège « ${def.f} » : côté inconnu (${preset.seat})` };
    // Un lit ou un siège (restingPlace de world.js) : le jeu mesure la hauteur de son dessus
    // d'un rayon sur le modèle ; ici, faute de mieux, le haut de sa boîte. La logique des
    // monstres ne lit pas les hauteurs.
    const resting = { x, z, yaw, box, topAt: () => top };
    const bed = preset.bed ? resting : null;
    const seat = preset.seat ? { ...resting, exit: preset.seat } : null;
    return { ...entry, box, top, bed, seat, solid: preset.solid !== false && def.solid !== false };
  }
  const homemade = HOMEMADE[def.type];
  if (!homemade) return entry;
  const [w, d, top] = homemade;
  return { ...entry, box: footprint([-w / 2, w / 2], [-d / 2, d / 2], 1, yaw, x, z), top, solid: true };
}

/**
 * Tout ce que pose un étage, dans l'ordre : les meubles de chaque chambre (`rooms`, de
 * findRooms ; une chambre au gabarit inconnu est sautée, à l'appelant de le signaler), puis
 * les accessoires de `level.props`. Chaque entrée : `def` (sa déclaration), `room` (null
 * pour un accessoire), le point de pose (x, z) et l'orientation `yaw`, `wall` (la face
 * murale d'un objet accroché, wallFace), `box` (empreinte au sol, `top` infini, ou null),
 * `top` (hauteur de son plateau), `solid` (il arrête le passage), `bed` et `seat` (un lit, un
 * siège avec son côté de sortie `exit`, comme restingPlace de world.js, ou null), `problem`
 * (un meuble inconnu, sans fichier, ou un siège au côté inconnu, sinon null).
 */
export function* furnishings(level, rooms) {
  for (const room of rooms) {
    const layout = ROOM_LAYOUTS[room.layout];
    if (!layout) continue;
    for (const item of layout.items) {
      const { x, z } = room.toWorld(item.u, item.v);
      yield { ...place(item, x, z, room.yaw + deg(item.angle ?? 0), Boolean(item.f)), room, wall: null };
    }
  }
  for (const def of level.props) {
    const c = cellCenter(...(def.cell ?? [0, 0]));
    const [dx, dz] = def.offset ?? [0, 0];
    let x = c.x + dx;
    let z = c.z + dz;
    const wall = def.face ? wallFace(...def.cell, def.face, def.along ?? 0) : null;
    if (wall) {
      x = wall.x + Math.sin(wall.rotY) * 0.3;
      z = wall.z + Math.cos(wall.rotY) * 0.3;
    }
    const yaw = def.type === 'monitor' ? FACING[def.facing] : deg(def.angle ?? 0);
    yield { ...place(def, x, z, yaw, Boolean(def.f) || def.type === 'model'), room: null, wall };
  }
}
