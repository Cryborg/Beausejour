// Matériaux du jeu : tous physiques (MeshStandardMaterial), pour que la torche et les
// plafonniers accrochent le marbre, le bois verni et le laiton. Une surface se décrit par sa
// finition (FINISH : rugosité, part de métal) et, si sa texture en porte un, par son relief
// (carte de normales tirée du dessin, voir `canvasTexture` de textures.js).
//
// Aucun autre module ne crée de matériau éclairé : c'est ici que se règle la façon dont
// l'hôtel renvoie la lumière. Les matériaux lumineux (ampoules, voyants, écrans, ville
// derrière les vitres) restent des MeshBasicMaterial, créés là où ils servent.
import * as THREE from 'three';

/**
 * Finitions. `roughness` : 1 pour une surface qui ne brille pas, 0 pour un miroir.
 * `metalness` : part de métal ; un métal ne renvoie que des reflets, il lui faut donc les
 * reflets d'ambiance de la scène (`RENDER.reflections`) pour ne pas rester noir.
 */
export const FINISH = {
  /** Moquette, plâtre, béton, tissu, papier. */
  matte: { roughness: 1, metalness: 0 },
  /** Papier peint, peinture, plastique, peau. */
  satin: { roughness: 0.72, metalness: 0 },
  /** Bois verni, portes, cuir. */
  varnished: { roughness: 0.42, metalness: 0 },
  /** Marbre, carrelage, céramique, verre. */
  polished: { roughness: 0.2, metalness: 0 },
  /** Acier peint ou brossé, tôle. */
  steel: { roughness: 0.48, metalness: 0.6 },
  /** Chrome des chariots, inox poli. */
  chrome: { roughness: 0.22, metalness: 0.85 },
  /** Laiton des plaques, des poignées et des platines. */
  brass: { roughness: 0.36, metalness: 0.75 },
};

/** Finition d'une surface qui n'en déclare pas. */
const DEFAULT_FINISH = 'satin';

/**
 * Matériau éclairé. `finish` : une clé de FINISH ; à défaut, celle que déclare la texture
 * (`map.userData.surface`, posée par textures.js), sinon satinée. Le relief de la texture
 * suit de lui-même. Les autres options sont celles de MeshStandardMaterial.
 */
export function material({ finish, ...options } = {}) {
  const surface = options.map?.userData.surface ?? {};
  const name = finish ?? surface.finish ?? DEFAULT_FINISH;
  if (!FINISH[name]) throw new Error(`Finition inconnue : ${name}`);
  const relief = surface.normalMap
    ? { normalMap: surface.normalMap, normalScale: new THREE.Vector2(surface.relief, surface.relief) }
    : {};
  return new THREE.MeshStandardMaterial({ ...FINISH[name], ...relief, ...options });
}

/** Aplat de couleur, sans texture. */
export const flat = (color, finish = DEFAULT_FINISH, options = {}) => material({ finish, color, ...options });
