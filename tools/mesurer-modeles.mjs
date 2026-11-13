// Mesure les modèles de assets/modeles/ sans navigateur : taille (m), bas et centre de la
// boîte englobante, triangles. Sert à choisir `scale`, `offset` et `angle` dans levels.js.
//   node tools/mesurer-modeles.mjs [identifiant…]
// Les modèles compressés en Draco n'exposent pas leurs triangles sans décodeur : « ? ».
import { readdirSync } from 'node:fs';
import { glbBounds } from './glb.mjs';

const DIR = new URL('../assets/modeles/', import.meta.url);

function measure(slug) {
  const { min, max, triangles } = glbBounds(new URL(`${slug}.glb`, DIR));
  const f = (v) => v.toFixed(2);
  const size = max.map((v, i) => f(v - min[i])).join(' × ');
  const center = [0, 2].map((i) => f((min[i] + max[i]) / 2)).join(', ');
  return `${slug.padEnd(20)} ${size.padEnd(20)} bas ${f(min[1]).padStart(6)}  centre xz ${center.padEnd(13)} ${Number.isNaN(triangles) ? '?' : Math.round(triangles)} tri.`;
}

const slugs = process.argv.slice(2);
const all = readdirSync(DIR).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4)).sort();
for (const slug of slugs.length ? slugs : all) console.log(measure(slug));
