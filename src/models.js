// Modèles 3D (assets/modeles/, licences dans LICENCE.txt : 3DGarden et Poly Pizza en CC0),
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
        return [slug, prepare(gltf.scene, GLOW[slug] ?? {})];
      } catch (error) {
        throw new Error(`modèle 3D « ${slug} » illisible (assets/modeles/${slug}.glb)`, { cause: error });
      }
    })));
  } finally {
    draco.dispose();
  }
}

/**
 * Finition imposée aux modèles : leurs fichiers portent les valeurs par défaut de leur
 * exporteur (métal 0,4 et rugosité 0,4 sur la plupart de leurs matériaux), qui ne décrivent
 * aucune matière et rendraient les draps luisants.
 */
const MODEL_FINISH = FINISH.satin;

/** Ombres portées et reçues ; matériaux physiques, comme le reste du décor (materials.js). */
function prepare(scene, glow) {
  scene.traverse((child) => {
    if (!child.isMesh) return;
    finish(child.material, glow);
    child.castShadow = !child.material.transparent;
    child.receiveShadow = true;
  });
  return scene;
}

/**
 * Ramène le matériau d'un fichier à MODEL_FINISH. Un matériau non éclairé (KHR_materials_unlit)
 * échapperait au masque des zones de lighting.js et brillerait dans le noir : il est refusé.
 */
function finish(material, glow) {
  if (!material.isMeshStandardMaterial) throw new Error(`matériau « ${material.name} » non physique (${material.type})`);
  Object.assign(material, MODEL_FINISH);
  if (material.name in glow) {
    material.emissive.setScalar(1);
    material.emissiveIntensity = glow[material.name];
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
