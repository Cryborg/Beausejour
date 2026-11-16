// Le repos d'un monstre (Monster) : le dormeur dans son lit, le client assis sur son siège. Où
// il se couche ou s'assoit, où il se tient debout à côté, et où se trouvent ses pieds pendant
// qu'il se lève ou se réinstalle. Calculs purs, sans rendu : la logique du monstre y lit sa
// position, sa vue (poseAtRest de characters.js) y pose son corps. La seule mesure sur le
// modèle, la hauteur du dessus du meuble (`topAt` d'une place), est fournie par l'appelant.
import { CELL, WALKER_RADIUS } from './config.js';
import { cellCenter, toCell } from './grid.js';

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
/** Côtés par où l'on quitte un siège (`seat` de FURNITURE) : par devant, ou sur le côté. */
export const SEAT_EXITS = new Set(['front', 'side']);

/** Écart d'angle de `from` à `to`, ramené entre -π et π. */
const angleTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Interpolation linéaire, à l'identique de `THREE.MathUtils.lerp`. */
export const lerp = (x, y, t) => (1 - t) * x + t * y;

/** Transition douce de 0 à 1 entre `min` et `max`, à l'identique de `THREE.MathUtils.smoothstep`. */
function smoothstep(x, min, max) {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const u = (x - min) / (max - min);
  return u * u * (3 - 2 * u);
}

/**
 * Le meuble de `places` le plus proche de la case `cell` : c'est là que le monstre `name` se
 * repose. Une place : `{ x, z, yaw, box, topAt }` (restingPlace de world.js), son milieu, son
 * orientation (sa face avant vers le +z de `yaw`), son empreinte au sol et la hauteur de son
 * dessus à la verticale d'un point. `what` nomme ce meuble dans l'erreur s'il n'y en a pas.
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
 * cette case. Renvoie les appuis de ses pieds (`{ x, y, z, yaw }`, voir restPlace) : couché au
 * milieu du lit, pieds vers le pied du lit ; assis au bord ; debout à côté, tourné vers sa case.
 */
export function bedAnchors(beds, cell, name, grid) {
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
 * tabouret devant son comptoir). Renvoie ses appuis (voir restPlace) : assis, et debout à côté.
 */
export function seatAnchors(seats, cell, name, grid) {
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

/**
 * Avancement du lever pour `rest` (1 au repos, 0 debout), selon ses appuis `anchors`
 * (bedAnchors, seatAnchors) : chaque étape va de 0 à 1, l'une après l'autre, à durée égale. Un
 * dormeur (`anchors.lying`) en a trois : il s'assoit dans le lit (`sit`), pivote les jambes
 * hors du lit en glissant jusqu'au bord (`swing`), puis se met debout (`stand`). Un client
 * assis n'a que la dernière à faire : il est déjà au bord de son siège, les autres valent 1.
 * Pour se réinstaller, ils les refont à l'envers.
 */
export function restStages(rest, anchors) {
  const u = 1 - rest;
  const stages = anchors.lying ? 3 : 1;
  const [sit, swing, stand] = [2, 1, 0].map((left) => smoothstep(u * stages - (stages - 1 - left), 0, 1));
  return { sit, swing, stand };
}

/** Point d'appui { x, y, z, yaw } entre `a` et `b`. */
const between = (a, b, w) => ({
  x: lerp(a.x, b.x, w), y: lerp(a.y, b.y, w), z: lerp(a.z, b.z, w), yaw: a.yaw + angleTo(a.yaw, b.yaw) * w,
});

/**
 * Où se tiennent ses pieds ({ x, y, z, yaw }) à l'avancement `rest` du lever (restStages) :
 * couché, puis du lit à son bord, puis du bord (ou de l'assise) à debout.
 */
export function restPlace(rest, anchors) {
  const { swing, stand } = restStages(rest, anchors);
  if (swing === 1) return between(anchors.seat, anchors.stand, stand);
  if (swing > 0) return between(anchors.lying, anchors.seat, swing);
  return anchors.lying;
}
