// Boîte englobante d'un modèle GLB, lue dans le fichier sans navigateur ni three.js :
// sert à mesurer les modèles (mesurer-modeles.mjs) et à vérifier les niveaux.
import { readFileSync } from 'node:fs';

function parseGlb(buffer) {
  const length = buffer.readUInt32LE(12);
  return JSON.parse(buffer.toString('utf8', 20, 20 + length));
}

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}

function compose({ translation: t = [0, 0, 0], rotation: q = [0, 0, 0, 1], scale: s = [1, 1, 1] }) {
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

const apply = (m, [x, y, z]) => [0, 1, 2].map((i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]);

/**
 * Plus grand entier de chaque type de composante glTF. Un accesseur `normalized` (positions
 * quantifiées, KHR_mesh_quantization) range ses coordonnées en entiers, à diviser par lui.
 */
const INTEGER_MAX = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

/** Facteur qui ramène en mètres les bornes d'un accesseur de positions. */
function unitOf(accessor) {
  if (!accessor.normalized) return 1;
  const max = INTEGER_MAX[accessor.componentType];
  if (!max) throw new Error(`Accesseur normalisé de type ${accessor.componentType} : non géré`);
  return 1 / max;
}

/**
 * Boîte englobante (m) du modèle tel qu'il est dans son fichier : `min`, `max` ([x, y, z])
 * et nombre de triangles (NaN pour un modèle compressé en Draco).
 */
export function glbBounds(path) {
  const gltf = parseGlb(readFileSync(path));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  const visit = (index, parent) => {
    const node = gltf.nodes[index];
    const world = multiply(parent, node.matrix ?? compose(node));
    for (const primitive of gltf.meshes?.[node.mesh]?.primitives ?? []) {
      const position = gltf.accessors[primitive.attributes.POSITION];
      const unit = unitOf(position);
      for (const corner of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const p = apply(world, [0, 1, 2].map((axis) => ((corner >> axis) & 1 ? position.max : position.min)[axis] * unit));
        p.forEach((v, axis) => { min[axis] = Math.min(min[axis], v); max[axis] = Math.max(max[axis], v); });
      }
      const count = primitive.indices !== undefined ? gltf.accessors[primitive.indices].count : position.count;
      triangles = Number.isNaN(triangles) || primitive.extensions ? NaN : triangles + count / 3;
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root, identity());
  return { min, max, triangles };
}
