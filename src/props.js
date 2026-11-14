// Accessoires faits maison, low poly et texturés. Géométries et matériaux sont partagés ;
// les pièces fixes d'un objet sont fusionnées par matériau (quelques appels de rendu chacun).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './textures.js';

const rand = (a, b) => a + Math.random() * (b - a);

export const lambert = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

const MAT = {
  crt: lambert(0xb9b2a0),
  bezel: lambert(0x55524a),
  keyboard: lambert(0xffffff, { map: T.keyboardTexture() }),
  desk: lambert(0xffffff, { map: T.woodTexture(0x4a3222) }),
  deskDark: lambert(0x2a1d14),
  mug: lambert(0xe2dccd),
  coffee: lambert(0x1e120a),
  glassGreen: lambert(0x2f5a32, { transparent: true, opacity: 0.85 }),
  glassBrown: lambert(0x5a3414, { transparent: true, opacity: 0.85 }),
  label: lambert(0xd8cfae),
  vase: lambert(0x2c4a7a),
  vaseGold: lambert(0xb89a4a),
  case: lambert(0x1e2024),
  metal: lambert(0x7d838c),
  chrome: lambert(0xb8bec6),
  brass: lambert(0xc9a64a),
  darkBrass: lambert(0x8a6a28),
  phone: lambert(0xd9d2c0),
  phoneFace: lambert(0xffffff, { map: T.phoneFaceTexture() }),
  cord: lambert(0x1a1a1a),
  ceramic: lambert(0xe8e2d0),
  black: lambert(0x141414),
  red: lambert(0xb01810),
  yellow: lambert(0xe0c020),
  sprayBlue: lambert(0x2f86c8),
  plastic: lambert(0xeeebe2),
  linen: lambert(0xffffff, { map: T.linenTexture() }),
  shelf: lambert(0x8a8478),
  cartBody: lambert(0x3c4a56),
  bin: lambert(0x22262a),
  wood: lambert(0xffffff, { map: T.woodTexture(0x5a3a22) }),
  board: lambert(0xffffff, { map: T.woodTexture(0x3a2416) }),
  ledgerCover: lambert(0x4a1414),
  ledgerPages: lambert(0xffffff, { map: T.ledgerTexture() }),
  paper: lambert(0xebe5d5),
  concrete: lambert(0xffffff, { map: T.concreteWallTexture() }),
  cabinet: lambert(0x7d8278),
  breakers: lambert(0xffffff, { map: T.breakerTexture() }),
  frame: lambert(0x6a4a1c),
  corrugated: lambert(0xffffff, { map: T.corrugatedTexture(), side: THREE.DoubleSide }),
  marble: lambert(0xffffff, { map: T.marbleTexture() }),
  marbleDark: lambert(0x3a3a3e),
};
const LED_GREEN = new THREE.MeshBasicMaterial({ color: 0x40ff70 });
const LED_RED = new THREE.MeshBasicMaterial({ color: 0xff3020 });

const boxCache = new Map();
/** Boîte partagée par dimensions (les mêmes cotes reviennent des dizaines de fois). */
function boxGeometry(w, h, d) {
  const key = `${w}|${h}|${d}`;
  if (!boxCache.has(key)) boxCache.set(key, new THREE.BoxGeometry(w, h, d));
  return boxCache.get(key);
}

export function block(w, h, d, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(boxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Fusionne des maillages en un maillage par matériau (ombres portées et reçues), chacun
 * placé par `matrixOf(maillage)` dans le repère commun. Réservé aux pièces qui bougent ensemble.
 */
export function mergeMeshes(meshes, matrixOf) {
  const byMaterial = new Map();
  for (const mesh of meshes) {
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geometry.applyMatrix4(matrixOf(mesh));
    if (!byMaterial.has(mesh.material)) byMaterial.set(mesh.material, []);
    byMaterial.get(mesh.material).push(geometry);
  }
  return [...byMaterial].map(([material, geometries]) => {
    const merged = new THREE.Mesh(mergeGeometries(geometries), material);
    merged.castShadow = !material.transparent;
    merged.receiveShadow = true;
    geometries.forEach((g) => g.dispose());
    return merged;
  });
}

/** Fusionne les pièces fixes d'un objet (groupe à l'origine, sans parent) en un groupe compact. */
export function mergeByMaterial(parts) {
  parts.updateMatrixWorld(true);
  const meshes = [];
  parts.traverse((child) => { if (child.isMesh) meshes.push(child); });
  return new THREE.Group().add(...mergeMeshes(meshes, (m) => m.matrixWorld));
}

/** Pièce de révolution (cylindre, cône) posée en (x, y, z). */
function turned(geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Plan texturé (affiche, panneau) éclairé par la scène, ou lumineux (`unlit`). */
export function plaque(texture, w, h, { unlit = false, transparent = false } = {}) {
  const options = { map: texture, transparent, depthWrite: !transparent };
  const material = unlit ? new THREE.MeshBasicMaterial(options) : new THREE.MeshLambertMaterial(options);
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
}

/** Décalcomanie posée à plat sur le sol (tache, marquage). */
export function decal(texture, w, d) {
  const mesh = plaque(texture, w, d, { transparent: true });
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.02;
  mesh.rotation.z = rand(0, Math.PI * 2);
  mesh.receiveShadow = true;
  return mesh;
}

/** Boîte invisible qui agrandit la zone visable d'un petit objet interactif. */
export function addHitbox(object, w, h, d, y = 0) {
  const hitbox = new THREE.Mesh(boxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
  hitbox.position.y = y;
  object.add(hitbox);
  return object;
}

// --- PC sécurité ------------------------------------------------------------------------

/** Arrière tronconique du tube cathodique, tourné vers -z. */
const CRT_BACK = new THREE.CylinderGeometry(0.15, 0.28, 0.3, 4, 1).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4).scale(1.1, 0.95, 1);

function buildCrt(screenMaterial) {
  const group = new THREE.Group();
  const parts = new THREE.Group();
  parts.add(block(0.5, 0.42, 0.16, MAT.crt, 0, 0.24, 0.07));
  parts.add(turned(CRT_BACK, MAT.crt, 0, 0.23, -0.16));
  parts.add(block(0.26, 0.03, 0.26, MAT.crt, 0, 0.015, -0.04));
  parts.add(block(0.43, 0.33, 0.01, MAT.bezel, 0, 0.255, 0.152));
  group.add(mergeByMaterial(parts));
  const led = block(0.015, 0.015, 0.01, LED_GREEN, 0.17, 0.055, 0.153);
  led.castShadow = false;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), screenMaterial);
  screen.position.set(0, 0.255, 0.158);
  group.add(led, screen);
  group.userData.screen = screen;
  return group;
}

/** Console de surveillance : bureau, moniteur (l'image des caméras), clavier, classeurs. Face vers +z. */
export function buildSecurityDesk(screenMaterial) {
  const height = 0.76;
  const parts = new THREE.Group();
  parts.add(block(1.6, 0.04, 0.75, MAT.desk, 0, height - 0.02, 0));
  parts.add(block(1.55, 0.5, 0.03, MAT.deskDark, 0, height - 0.3, -0.34));
  for (const side of [-1, 1]) parts.add(block(0.04, height - 0.04, 0.7, MAT.deskDark, side * 0.76, (height - 0.04) / 2, 0));
  parts.add(block(0.45, 0.025, 0.15, MAT.keyboard, 0, height + 0.013, 0.22));
  // Deux moniteurs éteints de part et d'autre, et une pile de classeurs.
  for (const side of [-1, 1]) {
    const dead = buildCrt(MAT.black);
    dead.position.set(side * 0.55, height, -0.12);
    dead.rotation.y = -side * 0.25;
    dead.scale.setScalar(0.8);
    parts.add(dead);
  }
  for (let i = 0; i < 3; i++) parts.add(block(0.24, 0.05, 0.32, i % 2 ? MAT.red : MAT.cartBody, 0.6, height + 0.025 + i * 0.05, 0.2));
  const desk = mergeByMaterial(parts);
  const crt = buildCrt(screenMaterial);
  crt.position.set(0, height, -0.12);
  desk.add(crt);
  return { desk, crt, size: [1.6, 0.75] };
}

// --- Objets à lancer ----------------------------------------------------------------------

/**
 * Objets qu'on ramasse pour les lancer : leur nom dans l'inventaire, leur complément (« Prendre
 * la tasse »), leur maillage et leur bruit de casse.
 */
export const THROWABLES = {
  mug: { name: 'Tasse', label: 'la tasse', sound: 'ceramic', build: buildMug },
  bottle: { name: 'Bouteille', label: 'la bouteille', sound: 'glass', build: buildBottle },
  vase: { name: 'Vase', label: 'le vase', sound: 'ceramic', build: buildVase },
};

export function buildMug() {
  const mug = new THREE.Group();
  mug.add(turned(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 7), MAT.mug, 0, 0.05, 0));
  mug.add(turned(new THREE.CylinderGeometry(0.038, 0.038, 0.004, 7), MAT.coffee, 0, 0.1, 0));
  mug.add(block(0.015, 0.06, 0.04, MAT.mug, 0.055, 0.05, 0));
  return mug;
}

export function buildBottle() {
  const glass = Math.random() < 0.5 ? MAT.glassGreen : MAT.glassBrown;
  const bottle = new THREE.Group();
  bottle.add(turned(new THREE.CylinderGeometry(0.038, 0.038, 0.2, 8), glass, 0, 0.1, 0));
  bottle.add(turned(new THREE.CylinderGeometry(0.014, 0.036, 0.07, 8), glass, 0, 0.235, 0));
  bottle.add(turned(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 6), MAT.brass, 0, 0.285, 0));
  bottle.add(turned(new THREE.CylinderGeometry(0.039, 0.039, 0.08, 8), MAT.label, 0, 0.1, 0));
  return bottle;
}

export function buildVase() {
  const vase = new THREE.Group();
  const points = [[0.03, 0], [0.07, 0.04], [0.085, 0.12], [0.05, 0.22], [0.035, 0.27], [0.05, 0.3]].map(([r, y]) => new THREE.Vector2(r, y));
  vase.add(turned(new THREE.LatheGeometry(points, 8), MAT.vase));
  vase.add(turned(new THREE.TorusGeometry(0.083, 0.008, 4, 8).rotateX(Math.PI / 2), MAT.vaseGold, 0, 0.12, 0));
  return vase;
}

/** Débris laissés au sol par un objet brisé. */
export function buildShards(kind) {
  const material = kind === 'bottle' ? MAT.glassGreen : kind === 'vase' ? MAT.vase : MAT.mug;
  const shards = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const shard = block(rand(0.02, 0.05), 0.01, rand(0.02, 0.05), material, rand(-0.18, 0.18), 0.005, rand(-0.18, 0.18));
    shard.rotation.y = rand(0, Math.PI);
    shards.add(shard);
  }
  return shards;
}

// --- Objets du scénario ---------------------------------------------------------------------

/** Clé de laiton couchée à plat, avec son anneau et son étiquette numérotée. */
export function buildKey(number) {
  const parts = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.007, 4, 8), MAT.brass);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.007;
  parts.add(ring);
  parts.add(block(0.08, 0.008, 0.014, MAT.brass, 0.06, 0.005, 0));
  parts.add(block(0.012, 0.008, 0.02, MAT.brass, 0.088, 0.005, 0.014));
  parts.add(block(0.012, 0.008, 0.014, MAT.brass, 0.066, 0.005, 0.011));
  const key = mergeByMaterial(parts);
  const tag = plaque(T.keyTagTexture(number), 0.07, 0.035);
  tag.rotation.x = -Math.PI / 2;
  tag.position.set(-0.06, 0.006, 0.012);
  key.add(tag);
  key.rotation.y = rand(-0.8, 0.8);
  return addHitbox(key, 0.3, 0.15, 0.3, 0.05);
}

/** Lampe torche couchée sur le flanc, la tête tournée vers +x. */
export function buildFlashlight() {
  const flashlight = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 8), MAT.case);
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.022;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.024, 0.07, 8), MAT.yellow);
  head.rotation.z = -Math.PI / 2;
  head.position.set(0.13, 0.036, 0);
  body.castShadow = head.castShadow = true;
  flashlight.add(body, head);
  flashlight.rotation.y = rand(-0.6, 0.6);
  return addHitbox(flashlight, 0.45, 0.2, 0.3, 0.05);
}

/**
 * Téléphone de chambre beige : socle à clavier, combiné posé sur sa fourche (`handset`,
 * qui tressaute quand il sonne), cordon en tire-bouchon.
 */
export function buildPhone() {
  const phone = new THREE.Group();
  const parts = new THREE.Group();
  parts.add(block(0.2, 0.06, 0.16, MAT.phone, 0, 0.03, 0));
  const face = block(0.16, 0.012, 0.09, MAT.phoneFace, 0, 0.064, 0.025);
  face.rotation.x = 0.25;
  parts.add(face);
  for (let i = 0; i < 6; i++) parts.add(turned(new THREE.TorusGeometry(0.012, 0.003, 3, 6), MAT.cord, -0.11 - i * 0.008, 0.03, 0.04 - i * 0.01));
  phone.add(mergeByMaterial(parts));
  const handset = new THREE.Group();
  handset.add(block(0.2, 0.028, 0.045, MAT.phone, 0, 0, 0));
  handset.add(block(0.05, 0.035, 0.055, MAT.phone, -0.085, -0.008, 0));
  handset.add(block(0.05, 0.035, 0.055, MAT.phone, 0.085, -0.008, 0));
  handset.position.set(0, 0.09, -0.035);
  phone.add(handset);
  phone.userData.handset = handset;
  return addHitbox(phone, 0.4, 0.3, 0.35, 0.1);
}

/** Radio-réveil : boîtier noir, cadran à chiffres rouges (`material`, qui clignote ou non). */
export function buildAlarmClock(material) {
  const clock = new THREE.Group();
  clock.add(block(0.18, 0.08, 0.08, MAT.case, 0, 0.04, 0));
  const dial = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.05), material);
  dial.position.set(0, 0.045, 0.041);
  clock.add(dial);
  return addHitbox(clock, 0.3, 0.2, 0.25, 0.05);
}

/** Fusible à cartouche de l'ascenseur, céramique et culots de laiton, dans sa boîte ouverte. */
export function buildFuse() {
  const parts = new THREE.Group();
  parts.add(block(0.16, 0.03, 0.08, MAT.red, 0, 0.015, 0));
  const body = turned(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 8), MAT.ceramic, 0, 0.05, 0);
  body.rotation.z = Math.PI / 2;
  parts.add(body);
  for (const side of [-1, 1]) {
    const cap = turned(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 8), MAT.brass, side * 0.058, 0.05, 0);
    cap.rotation.z = Math.PI / 2;
    parts.add(cap);
  }
  return addHitbox(mergeByMaterial(parts), 0.35, 0.2, 0.3, 0.05);
}

/** Bip du parking : télécommande noire à gros bouton rouge, avec son porte-clés. */
export function buildRemote() {
  const parts = new THREE.Group();
  parts.add(block(0.05, 0.02, 0.09, MAT.black, 0, 0.01, 0));
  parts.add(turned(new THREE.CylinderGeometry(0.012, 0.012, 0.008, 8), MAT.red, 0, 0.022, 0.012));
  parts.add(turned(new THREE.TorusGeometry(0.018, 0.004, 4, 8).rotateX(Math.PI / 2), MAT.chrome, 0, 0.005, -0.06));
  const remote = mergeByMaterial(parts);
  remote.rotation.y = rand(-0.5, 0.5);
  return addHitbox(remote, 0.3, 0.15, 0.3, 0.05);
}

/** Clé de manœuvre de l'ascenseur : clé triangulaire en acier, étiquette jaune. */
export function buildLiftKey() {
  const parts = new THREE.Group();
  parts.add(block(0.012, 0.012, 0.11, MAT.chrome, 0, 0.008, 0));
  parts.add(block(0.08, 0.012, 0.012, MAT.chrome, 0, 0.008, -0.055));
  parts.add(turned(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 3), MAT.chrome, 0, 0.008, 0.06).rotateX(Math.PI / 2));
  parts.add(block(0.05, 0.004, 0.03, MAT.yellow, 0.05, 0.004, -0.04));
  const key = mergeByMaterial(parts);
  key.rotation.y = rand(-0.6, 0.6);
  return addHitbox(key, 0.3, 0.15, 0.3, 0.05);
}

/** Rayonnage de lingerie : montants d'acier, planches chargées de draps pliés. Face vers +z. */
export function buildShelves() {
  const parts = new THREE.Group();
  for (const x of [-0.58, 0.58]) for (const z of [-0.2, 0.2]) parts.add(block(0.04, 2.0, 0.04, MAT.shelf, x, 1.0, z));
  for (const y of [0.3, 0.75, 1.2, 1.65]) {
    parts.add(block(1.2, 0.03, 0.44, MAT.shelf, 0, y, 0));
    parts.add(block(rand(0.7, 1.1), rand(0.18, 0.3), 0.36, MAT.linen, rand(-0.1, 0.1), y + 0.13, 0));
  }
  return mergeByMaterial(parts);
}

/** Chariot de ménage : caisson, draps, flacons, sac poubelle, poignée. Le long de +x. */
export function buildHousekeepingCart() {
  const parts = new THREE.Group();
  parts.add(block(1.0, 0.04, 0.5, MAT.cartBody, 0, 0.18, 0));
  parts.add(block(1.0, 0.04, 0.5, MAT.cartBody, 0, 0.93, 0));
  // Les montants s'arrêtent sous la face du plateau : à fleur, leurs bouts y scintilleraient.
  for (const x of [-0.48, 0.48]) for (const z of [-0.23, 0.23]) parts.add(block(0.03, 0.74, 0.03, MAT.chrome, x, 0.54, z));
  parts.add(block(0.8, 0.22, 0.4, MAT.linen, 0, 0.32, 0));
  parts.add(block(0.6, 0.18, 0.4, MAT.linen, -0.1, 1.04, 0));
  sprayBottle(parts, MAT.sprayBlue, 0.3, 0.95, -0.12, 0.3);
  sprayBottle(parts, MAT.yellow, 0.38, 0.95, 0.02, -0.4);
  sprayBottle(parts, MAT.sprayBlue, 0.29, 0.95, 0.14, 1.9);
  parts.add(block(0.04, 0.04, 0.5, MAT.chrome, -0.56, 1.0, 0));
  parts.add(turned(new THREE.CylinderGeometry(0.2, 0.17, 0.6, 7), MAT.bin, 0.62, 0.42, 0));
  for (const x of [-0.42, 0.42]) for (const z of [-0.2, 0.2]) parts.add(turned(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 8).rotateX(Math.PI / 2), MAT.black, x, 0.05, z));
  return mergeByMaterial(parts);
}

/**
 * Pulvérisateur de produit ménager debout en (x, y, z), tourné de `yaw` : flacon à étiquette,
 * goulot, tête à gâchette dont la buse pointe vers +x.
 */
function sprayBottle(parts, body, x, y, z, yaw) {
  const spray = new THREE.Group();
  spray.add(turned(new THREE.CylinderGeometry(0.03, 0.036, 0.16, 10), body, 0, 0.08, 0));
  spray.add(turned(new THREE.CylinderGeometry(0.0365, 0.0365, 0.05, 10), MAT.label, 0, 0.07, 0));
  spray.add(turned(new THREE.CylinderGeometry(0.014, 0.03, 0.035, 10), body, 0, 0.1775, 0));
  spray.add(turned(new THREE.CylinderGeometry(0.016, 0.016, 0.02, 8), MAT.plastic, 0, 0.205, 0));
  spray.add(block(0.075, 0.032, 0.03, MAT.plastic, 0.02, 0.231, 0));
  spray.add(block(0.012, 0.012, 0.012, MAT.black, 0.062, 0.235, 0));
  spray.add(block(0.012, 0.05, 0.018, MAT.plastic, 0.036, 0.195, 0));
  spray.position.set(x, y, z);
  spray.rotation.y = yaw;
  parts.add(spray);
}

/** Chariot à bagages de hall : plateau à moquette rouge, arceau de laiton, valises. */
export function buildLuggageCart() {
  const parts = new THREE.Group();
  parts.add(block(1.2, 0.06, 0.6, MAT.red, 0, 0.22, 0));
  for (const x of [-0.58, 0.58]) {
    for (const z of [-0.28, 0.28]) parts.add(block(0.035, 1.6, 0.035, MAT.brass, x, 1.0, z));
    parts.add(block(0.035, 0.035, 0.6, MAT.brass, x, 1.8, 0));
  }
  parts.add(block(1.2, 0.035, 0.035, MAT.brass, 0, 1.8, 0));
  parts.add(block(0.5, 0.35, 0.22, MAT.cartBody, -0.25, 0.43, 0.1));
  parts.add(block(0.42, 0.28, 0.2, MAT.ledgerCover, 0.25, 0.39, -0.1));
  for (const x of [-0.5, 0.5]) for (const z of [-0.25, 0.25]) parts.add(turned(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8).rotateX(Math.PI / 2), MAT.black, x, 0.08, z));
  return mergeByMaterial(parts);
}

/**
 * Tableau des clés de la réception : planche de bois à crochets numérotés. Les clés
 * `hanging` y pendent (renvoyées par numéro, pour qu'on les décroche). Face vers +z.
 */
export function buildKeyBoard(hanging) {
  const parts = new THREE.Group();
  parts.add(block(1.4, 0.9, 0.04, MAT.board, 0, 0, 0));
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 8; col++) {
      parts.add(block(0.012, 0.012, 0.05, MAT.brass, -0.56 + col * 0.16, 0.3 - row * 0.2, 0.04));
    }
  }
  const board = mergeByMaterial(parts);
  const keys = new Map();
  hanging.forEach((number, i) => {
    const key = new THREE.Group();
    key.add(block(0.012, 0.07, 0.006, MAT.brass, 0, -0.04, 0));
    const tag = plaque(T.keyTagTexture(number), 0.07, 0.035);
    tag.position.set(0, -0.1, 0.004);
    key.add(tag);
    const slot = 5 + i * 9;
    key.position.set(-0.56 + (slot % 8) * 0.16, 0.3 - Math.floor(slot / 8) * 0.2, 0.07);
    addHitbox(key, 0.2, 0.25, 0.1, -0.08);
    board.add(key);
    keys.set(number, key);
  });
  board.userData.keys = keys;
  return board;
}

/** Registre ouvert sur le comptoir. */
export function buildLedger() {
  const ledger = new THREE.Group();
  ledger.add(block(0.5, 0.03, 0.34, MAT.ledgerCover, 0, 0.015, 0));
  ledger.add(block(0.47, 0.012, 0.31, MAT.ledgerPages, 0, 0.036, 0));
  ledger.rotation.y = rand(-0.2, 0.2);
  return addHitbox(ledger, 0.6, 0.2, 0.45, 0.05);
}

/** Feuille posée à plat (mot griffonné). */
export function buildNote() {
  const note = block(0.21, 0.003, 0.28, MAT.paper, 0, 0.002, 0);
  note.rotation.y = rand(-0.4, 0.4);
  return addHitbox(new THREE.Group().add(note), 0.35, 0.15, 0.4, 0.04);
}

/** Sonnette de réception. */
export function buildBell() {
  const parts = new THREE.Group();
  parts.add(turned(new THREE.CylinderGeometry(0.05, 0.05, 0.015, 10), MAT.darkBrass, 0, 0.008, 0));
  parts.add(turned(new THREE.SphereGeometry(0.045, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), MAT.brass, 0, 0.015, 0));
  parts.add(turned(new THREE.CylinderGeometry(0.006, 0.006, 0.025, 6), MAT.chrome, 0, 0.07, 0));
  return addHitbox(mergeByMaterial(parts), 0.3, 0.2, 0.3, 0.05);
}

/** Pilier du parking : béton, bandes jaunes et noires au pied, numéro de place. */
export function buildPillar() {
  const parts = new THREE.Group();
  parts.add(block(0.7, 3, 0.7, MAT.concrete, 0, 1.5, 0));
  for (let i = 0; i < 4; i++) parts.add(block(0.72, 0.12, 0.72, i % 2 ? MAT.black : MAT.yellow, 0, 0.06 + i * 0.12, 0));
  return mergeByMaterial(parts);
}

/** Colonne de marbre du hall : base, fût, chapiteau doré. */
export function buildColumn() {
  const parts = new THREE.Group();
  parts.add(block(0.7, 0.2, 0.7, MAT.marbleDark, 0, 0.1, 0));
  parts.add(turned(new THREE.CylinderGeometry(0.26, 0.28, 2.5, 10), MAT.marble, 0, 1.45, 0));
  parts.add(block(0.62, 0.12, 0.62, MAT.brass, 0, 2.76, 0));
  parts.add(block(0.7, 0.18, 0.7, MAT.marbleDark, 0, 2.91, 0));
  return mergeByMaterial(parts);
}

/** Tapis de passage rouge à liseré doré, posé à plat (`width` × `length`, le long de z). */
export function buildRunner(width, length) {
  const runner = plaque(T.runnerTexture(), width, length);
  runner.material.map.repeat.set(1, length / 3);
  runner.rotation.x = -Math.PI / 2;
  runner.position.y = 0.03;
  runner.receiveShadow = true;
  return runner;
}

/**
 * Armoire électrique de l'ascenseur, porte ouverte : disjoncteurs, logement du fusible
 * (`fuseSlot`, vide au départ) et levier général (`lever`). Face vers +z, posée au sol.
 */
export function buildElectricPanel() {
  const parts = new THREE.Group();
  parts.add(block(1.0, 1.9, 0.35, MAT.cabinet, 0, 0.95, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.6), MAT.breakers);
  face.position.set(0, 1.0, 0.176);
  parts.add(face);
  const door = block(0.8, 1.7, 0.03, MAT.cabinet, -0.78, 0.97, 0.45);
  door.rotation.y = -1.9;
  parts.add(door);
  parts.add(block(0.18, 0.25, 0.08, MAT.bin, 0.2, 0.5, 0.2));
  const panel = mergeByMaterial(parts);
  const fuseSlot = buildFuse();
  fuseSlot.position.set(0.2, 0.42, 0.24);
  fuseSlot.rotation.set(Math.PI / 2, 0, 0);
  fuseSlot.visible = false;
  const lever = new THREE.Group();
  lever.add(block(0.04, 0.3, 0.04, MAT.red, 0, 0.15, 0));
  lever.add(block(0.12, 0.05, 0.05, MAT.black, 0, 0.3, 0));
  lever.position.set(-0.25, 0.4, 0.22);
  lever.rotation.x = 0.9;
  const led = block(0.04, 0.04, 0.02, LED_RED, -0.25, 1.82, 0.18);
  panel.add(fuseSlot, lever, led);
  panel.userData = { fuseSlot, lever, led };
  return addHitbox(panel, 1.1, 1.9, 0.6, 0.95);
}

/** Boîtier mural : digicode (`code`) ou serrure à clé et récepteur de bip (`shutter`). */
export function buildWallBox(kind) {
  const box = new THREE.Group();
  box.add(block(0.16, 0.24, 0.05, MAT.metal, 0, 0, -0.025));
  const face = plaque(T.keypadBoxTexture(kind), 0.14, 0.22);
  face.position.z = 0.002;
  box.add(face);
  return addHitbox(box, 0.4, 0.5, 0.3);
}

/** Rideau métallique en tôle ondulée (`width` × `height`), son coffre en haut. */
export function buildShutter(width, height) {
  const shutter = new THREE.Group();
  const curtain = new THREE.Mesh(new THREE.PlaneGeometry(width, height), MAT.corrugated);
  curtain.position.y = height / 2;
  curtain.receiveShadow = true;
  shutter.add(curtain);
  shutter.add(block(width + 0.2, 0.35, 0.4, MAT.cabinet, 0, height + 0.15, 0));
  shutter.userData.curtain = curtain;
  return shutter;
}

/** Tableau encadré de doré. */
export function buildPainting(variant) {
  const painting = new THREE.Group();
  painting.add(block(0.62, 0.8, 0.04, MAT.frame, 0, 0, -0.02));
  const canvas = plaque(T.paintingTexture(variant), 0.5, 0.68);
  canvas.position.z = 0.002;
  painting.add(canvas);
  return painting;
}

/** Miroir mural au cadre de bois, au tain terni (`variant` : voir mirrorTexture). */
export function buildMirror(variant) {
  const mirror = new THREE.Group();
  mirror.add(block(0.6, 1.0, 0.04, MAT.frame, 0, 0, -0.02));
  const glass = plaque(T.mirrorTexture(variant), 0.5, 0.9);
  glass.position.z = 0.002;
  mirror.add(glass);
  return mirror;
}

/** Bloc de secours « SORTIE », lumineux. */
export function buildExitSign() {
  const sign = new THREE.Group();
  sign.add(block(0.5, 0.2, 0.06, MAT.ceramic, 0, 0, -0.03));
  const face = plaque(T.exitSignTexture(), 0.46, 0.17, { unlit: true });
  face.position.z = 0.002;
  sign.add(face);
  return sign;
}

/**
 * Grille cadenassée qui ferme une volée d'escalier sur toute sa largeur (le long de z), avec
 * sa plaque « ACCÈS TOIT ».
 */
export function buildRoofGate() {
  const parts = new THREE.Group();
  for (const z of [-0.95, 0.95]) parts.add(block(0.08, 2.2, 0.08, MAT.metal, 0, 1.1, z));
  for (const y of [0.15, 1.05, 2.1]) parts.add(block(0.05, 0.05, 1.9, MAT.metal, 0, y, 0));
  for (let z = -0.8; z <= 0.81; z += 0.16) parts.add(block(0.025, 1.95, 0.025, MAT.metal, 0, 1.1, z));
  parts.add(turned(new THREE.TorusGeometry(0.05, 0.012, 4, 8), MAT.chrome, 0.05, 1.05, 0.1));
  parts.add(block(0.06, 0.08, 0.05, MAT.brass, 0.07, 0.98, 0.1));
  const gate = mergeByMaterial(parts);
  const sign = plaque(T.signTexture('ACCÈS TOIT'), 0.7, 0.17);
  sign.position.set(0.05, 1.5, 0);
  sign.rotation.y = Math.PI / 2;
  gate.add(sign);
  return gate;
}

/**
 * Tableau monté sur charnières, accroché un peu de travers : il s'ouvre comme une porte
 * (`pivot`, sur son bord gauche) et découvre ce qu'il cache. Face vers +z, contre le mur.
 */
export function buildHingedPainting(variant) {
  const hinged = new THREE.Group();
  const pivot = new THREE.Group();
  // Décollé du mur de quoi couvrir le coffre mural qu'il cache, porte comprise.
  pivot.position.set(-0.31, 0, WALL_SAFE_DEPTH + 0.06);
  const painting = buildPainting(variant);
  painting.position.set(0.31, 0, 0.02);
  painting.rotation.z = -0.05;
  pivot.add(painting);
  for (const y of [-0.3, 0.3]) pivot.add(block(0.02, 0.06, 0.03, MAT.brass, 0, y, 0.02));
  hinged.add(pivot);
  hinged.userData.pivot = pivot;
  return addHitbox(hinged, 0.7, 0.9, 0.15, 0);
}

/** Profondeur (m) dont le coffre mural dépasse du mur : sa cavité, où l'on pose ce qu'il garde. */
export const WALL_SAFE_DEPTH = 0.09;

/**
 * Coffre-fort mural : caisson d'acier en légère saillie, fond noir, porte blindée à molette
 * et clavier (`door`, sur charnière à gauche). Face vers +z, adossé au mur. Le fond de la
 * cavité est à y = -0.2.
 */
export function buildWallSafe() {
  const safe = new THREE.Group();
  const d = WALL_SAFE_DEPTH;
  const parts = new THREE.Group();
  parts.add(block(0.4, 0.4, 0.01, MAT.black, 0, 0, 0.005));
  for (const side of [-1, 1]) {
    parts.add(block(0.5, 0.05, d, MAT.case, 0, side * 0.225, d / 2));
    parts.add(block(0.05, 0.4, d, MAT.case, side * 0.225, 0, d / 2));
  }
  safe.add(mergeByMaterial(parts));
  const door = new THREE.Group();
  door.position.set(-0.2, 0, d);
  const doorParts = new THREE.Group();
  doorParts.add(block(0.4, 0.4, 0.03, MAT.metal, 0.2, 0, 0.015));
  doorParts.add(turned(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12).rotateX(Math.PI / 2), MAT.black, 0.2, 0.04, 0.035));
  doorParts.add(block(0.12, 0.08, 0.01, MAT.phoneFace, 0.2, -0.11, 0.032));
  doorParts.add(block(0.03, 0.1, 0.03, MAT.black, 0.34, 0.0, 0.035));
  door.add(mergeByMaterial(doorParts));
  safe.add(door);
  safe.userData.door = door;
  return addHitbox(safe, 0.5, 0.5, 0.25, 0);
}

/** Ruban de chantier tendu entre deux points de la largeur `width`, à hauteur de taille. */
export function buildTape(width) {
  const tape = plaque(T.tapeTexture(), width, 0.06);
  tape.material.side = THREE.DoubleSide;
  tape.position.y = 1.0;
  tape.rotation.z = rand(-0.08, 0.08);
  return tape;
}

export function buildElevatorPanel(inside) {
  const panel = new THREE.Group();
  panel.add(block(0.22, 0.42, 0.04, MAT.metal, 0, 0, -0.02));
  const face = plaque(T.elevatorPanelTexture(inside), 0.2, 0.4);
  face.position.z = 0.002;
  panel.add(face);
  const led = new THREE.Mesh(boxGeometry(0.03, 0.03, 0.02), new THREE.MeshBasicMaterial({ color: 0xff2020 }));
  led.position.set(0, 0.17, 0.01);
  panel.add(led);
  panel.userData.led = led;
  return addHitbox(panel, 0.4, 0.6, 0.3);
}
