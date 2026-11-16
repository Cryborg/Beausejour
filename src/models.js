// Modèles 3D (assets/modeles/, licences dans LICENCE.txt : 3dassets.dev et Poly Pizza en CC0, 3DGarden),
// chargés une fois avant l'entrée dans l'hôtel. Leurs placements sont déclarés dans levels.js
// (meubles `f` de FURNITURE, dans les accessoires des étages et les aménagements des chambres).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FURNITURE, ROOM_LAYOUTS } from './levels.js';
import { FINISH } from './materials.js';

const MODEL_DIR = new URL('../assets/modeles/', import.meta.url);
const DRACO_DIR = new URL('../vendor/addons/libs/draco/', import.meta.url).href;

/** Matériaux qui doivent briller dans le noir, par modèle : intensité d'émission imposée. */
const GLOW = {};

/** Teintes de l'hôtel, pour reteindre les modèles des kits (plus clairs et plus modernes que lui). */
const MAHOGANY = 0x4a2c1a;
const BURGUNDY = 0x5c1a18;
const HOTEL_RED = 0x7a1414;
const IVORY = 0xb9ae98;
const PERSIAN = { linen: 0x8a6a4a, sage: BURGUNDY, clay: 0x2a2320 };

/**
 * Couleurs imposées, par modèle et par nom de matériau du fichier. Les kits nomment leurs
 * matériaux par rôle (`surface` : le bois, `soft` : le tissu, `accent` : la couleur du kit),
 * et un même nom change de couleur d'un kit à l'autre : la reteinte se décide donc par modèle.
 * Un nom absent du fichier fait échouer le chargement.
 */
const RECOLOR = {
  'bar-counter': { surface: MAHOGANY },
  'bar-stool': { surface: MAHOGANY },
  'sofa-lobby': { soft: BURGUNDY, accent: 0x8a6a28, surface: MAHOGANY },
  'sofa-three-seat': { fabricBlue: 0x3a4a5a },
  'armchair-lounge': { sage: 0x2f4a3a },
  'bed-upholstered': { fabricBlue: BURGUNDY, fabricGrey: 0x6a5f52 },
  'bed-single': { sage: 0x7a6a58 },
  'bell-trolley': { metal: 0xc9a64a, accent: HOTEL_RED },
  'housekeeping-trolley': { accent: HOTEL_RED, carcass: IVORY },
  'laundry-bags': { accent: HOTEL_RED, carcass: IVORY },
  'linen-shelving': { carcass: IVORY },
  'rug-wool': PERSIAN,
  'rug-round': PERSIAN,
  suitcase: { teal: 0x5a3a22 },
  'duffel-bag': { lootEpic: 0x303033 },
  plant: { green: 0x4a6a3a },
  'plant-tall': { green: 0x4a6a3a },
};

/**
 * Modèles dont le fichier ne décrit aucune matière : il porte les valeurs par défaut de son
 * exporteur (métal 0,4 et rugosité 0,4), qui les rendraient luisants. Ils prennent la
 * finition satinée de materials.js. Les autres gardent la rugosité réglée dans leur fichier.
 */
const UNTUNED = new Set(['car-wreck', 'debris', 'grandfather-clock', 'portable-lamp']);

/**
 * Part de métal au plus : un métal pur ne renvoie que des reflets, et ceux de l'hôtel
 * (`RENDER.reflections`) sont trop faibles pour l'éclairer. C'est le plafond des finitions
 * de materials.js.
 */
const MAX_METALNESS = 0.8;
/** Opacité d'un verre : la transmission des fichiers demanderait un rendu de plus par image. */
const GLASS_OPACITY = 0.35;

/** Fichier du meuble qu'une déclaration de levels.js pose (null si ce n'en est pas un). */
function modelOf(def) {
  if (def.f) return FURNITURE[def.f].model;
  return def.type === 'model' ? def.model : null;
}

/**
 * Charge chaque modèle cité par les étages. Renvoie une Map identifiant → scène prête à
 * cloner. Un modèle qui ne charge pas fait échouer le chargement, son nom dans le message :
 * aucun décor de remplacement ne doit cacher un fichier manquant ou abîmé.
 */
export async function loadModels(levels) {
  const placed = levels.flatMap((level) => [...level.props, ...level.rooms.flatMap((room) => ROOM_LAYOUTS[room.layout].items)]);
  const slugs = new Set(placed.map(modelOf).filter(Boolean));
  const draco = new DRACOLoader().setDecoderPath(DRACO_DIR);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  try {
    return new Map(await Promise.all([...slugs].map(async (slug) => {
      try {
        const gltf = await loader.loadAsync(new URL(`${slug}.glb`, MODEL_DIR).href);
        return [slug, prepare(gltf.scene, slug)];
      } catch (error) {
        throw new Error(`modèle 3D « ${slug} » illisible (assets/modeles/${slug}.glb)`, { cause: error });
      }
    })));
  } finally {
    draco.dispose();
  }
}

/**
 * Prépare le modèle `slug` : ombres portées et reçues, matériaux physiques accordés à l'hôtel
 * (voir `finish`).
 */
function prepare(scene, slug) {
  const names = new Set();
  scene.traverse((child) => {
    if (!child.isMesh) return;
    finish(child.material, slug);
    names.add(child.material.name);
    child.castShadow = !child.material.transparent;
    child.receiveShadow = true;
  });
  for (const name of Object.keys({ ...RECOLOR[slug], ...GLOW[slug] })) {
    if (!names.has(name)) throw new Error(`pas de matériau « ${name} » (il a : ${[...names].join(', ')})`);
  }
  return scene;
}

/**
 * Accorde un matériau du modèle `slug` à l'hôtel : finition satinée s'il n'en décrit aucune
 * (UNTUNED), métal plafonné, verre en simple transparence, reteinte (RECOLOR), émission
 * (GLOW). Un matériau non éclairé (KHR_materials_unlit) échapperait au masque des zones de
 * lighting.js et brillerait dans le noir : il est refusé.
 */
function finish(material, slug) {
  if (!material.isMeshStandardMaterial) throw new Error(`matériau « ${material.name} » non physique (${material.type})`);
  if (UNTUNED.has(slug)) Object.assign(material, FINISH.satin);
  material.metalness = Math.min(material.metalness, MAX_METALNESS);
  if (material.transmission > 0) {
    material.transmission = 0;
    material.transparent = true;
    material.depthWrite = false;
    material.opacity = GLASS_OPACITY;
  }
  const color = RECOLOR[slug]?.[material.name];
  if (color !== undefined) material.color.set(color);
  const glow = GLOW[slug]?.[material.name];
  if (glow !== undefined) {
    material.emissive.setScalar(1);
    material.emissiveIntensity = glow;
  }
}

/**
 * Copie d'un modèle chargé pour un placement. Géométries partagées ; matériaux propres
 * à la copie seulement si `tint` les assombrit ou les colore (multiplication).
 */
export function instantiate(source, tint) {
  const copy = source.clone();
  if (tint !== undefined) {
    copy.traverse((child) => {
      if (!child.isMesh) return;
      child.material = child.material.clone();
      child.material.color.multiply(new THREE.Color(tint));
    });
  }
  return copy;
}
