// Pièces d'un étage, déduites de la carte : sans three.js, pour servir aussi au vérificateur
// de niveaux (tools/verifier-niveaux.mjs).
import { CELL } from './config.js';
import { DOOR_CHARS, NEIGHBORS } from './grid.js';

/** Cases qui ferment une pièce : murs, fenêtres, rideau, portes. */
export const WALL_LIKE = new Set(['#', 'W', 'R', ...DOOR_CHARS]);

/** Côté de la porte où se trouve la pièce, quand elle en a une de chaque côté (`side`). */
const SIDES = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };

/**
 * Chambres déclarées : leurs cases (la pièce, de l'autre côté de la porte, qui ne mène pas à
 * l'ascenseur ; ou du côté `side` pour une porte entre deux pièces, comme celle de la chambre
 * d'une suite) et leur repère (u le long du mur de la porte, v du mur d'en face vers la porte).
 */
export function findRooms(grid, defs) {
  return defs.map((def) => {
    const candidates = def.side ? [SIDES[def.side]] : Object.values(SIDES);
    if (!candidates[0]) throw new Error(`Chambre ${def.number ?? def.name} : côté inconnu ${def.side}`);
    const [dx, dz] = candidates.find(([ox, oz]) => {
      const cells = region(grid, def.door[0] + ox, def.door[1] + oz);
      return cells && !cells.some(([x, z]) => grid.char(x, z) === 'E');
    }) ?? [];
    if (dx === undefined) throw new Error(`Chambre ${def.number ?? def.name} : aucune pièce derrière sa porte`);
    const cells = region(grid, def.door[0] + dx, def.door[1] + dz);
    const xs = cells.map(([x]) => x);
    const zs = cells.map(([, z]) => z);
    const rect = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    // Repère tourné pour que +v pointe de la pièce vers sa porte.
    const yaw = Math.atan2(-dx, -dz);
    const ev = { x: Math.sin(yaw), z: Math.cos(yaw) };
    const eu = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    const corners = [[rect.minX, rect.minZ], [rect.maxX + 1, rect.minZ], [rect.minX, rect.maxZ + 1], [rect.maxX + 1, rect.maxZ + 1]]
      .map(([x, z]) => ({ x: x * CELL, z: z * CELL }));
    const dot = (p, e) => p.x * e.x + p.z * e.z;
    const origin = corners.reduce((best, c) => (dot(c, eu) + dot(c, ev) < dot(best, eu) + dot(best, ev) ? c : best));
    const toWorld = (u, v) => ({ x: origin.x + eu.x * u + ev.x * v, z: origin.z + eu.z * u + ev.z * v });
    return { ...def, cells, rect, yaw, toWorld };
  });
}

/** Cases de la pièce qui contient (x, z), sans franchir mur ni porte ; null si c'est un mur. */
export function region(grid, x0, z0) {
  if (WALL_LIKE.has(grid.char(x0, z0))) return null;
  const seen = new Set([grid.key(x0, z0)]);
  const cells = [[x0, z0]];
  for (let i = 0; i < cells.length; i++) {
    const [x, z] = cells[i];
    for (const [dx, dz] of NEIGHBORS.slice(0, 4)) {
      const k = grid.key(x + dx, z + dz);
      if (seen.has(k) || WALL_LIKE.has(grid.char(x + dx, z + dz))) continue;
      seen.add(k);
      cells.push([x + dx, z + dz]);
    }
  }
  return cells;
}

