// Modèles 3D (assets/modeles/, licences dans LICENCE.txt : 3DGarden et Poly Pizza en CC0),
// chargés une fois avant l'entrée dans l'hôtel. Leurs placements sont déclarés dans levels.js
// (meubles `f` de FURNITURE, dans les accessoires des étages et les aménagements des chambres).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FURNITURE, ROOM_LAYOUTS } from './levels.js';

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
 * Passe les matériaux PBR du fichier en Lambert, comme le reste du décor : sans carte
 * d'environnement, un matériau métallique resterait noir. Ombres portées et reçues.
 */
function prepare(scene, glow) {
  scene.traverse((child) => {
    if (!child.isMesh) return;
    child.material = toLambert(child.material, glow);
    child.castShadow = !child.material.transparent;
    child.receiveShadow = true;
  });
  return scene;
}

function toLambert(source, glow) {
  const material = new THREE.MeshLambertMaterial({
    name: source.name,
    color: source.color,
    map: source.map,
    emissive: source.emissive,
    emissiveMap: source.emissiveMap,
    emissiveIntensity: glow[source.name] ?? source.emissiveIntensity,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    side: source.side,
    vertexColors: source.vertexColors,
  });
  if (source.name in glow) material.emissive.setScalar(1);
  source.dispose();
  return material;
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
