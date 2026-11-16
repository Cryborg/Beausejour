// Personnages (clients et personnel devenus monstres) : pantins articulés, faits de pièces
// rigides aux formes rondes, et leur animation procédurale.
import * as THREE from 'three';
import { lerp, restPlace, restStages } from './resting.js';
import { flat, material } from './materials.js';
import { block, mergeMeshes } from './props.js';
import * as T from './textures.js';

/**
 * Silhouettes. `height` : la taille (m) d'une vraie personne, debout ; le dos voûté la tasse.
 * `arm` est la longueur du bras rapportée à la taille, proche de celle d'une vraie
 * personne : c'est le dos voûté qui les fait pendre bas. `hunch` voûte le dos, `tilt` penche la tête sur le
 * côté (rad), `limp` (0 à 1) raidit la jambe droite, qui traîne. `eyeless` : un monstre,
 * aux yeux cousus, à la peau morte, aux longs doigts griffus. `outfit` : la tenue (voir
 * OUTFITS), `accessory` : ce qu'il porte sur la tête, `staff` : un badge du personnel.
 */
export const LOOKS = {
  groom: {
    height: 1.76, skin: 0xa3ad9c, shirt: 0x7a1414, pants: 0x1a1a20, sleeves: 'long',
    arm: 0.425, hunch: 0.32, spread: 0.15, tilt: 0.25, limp: 0.4, eyeless: true, accessory: 'pillbox', outfit: 'buttons', staff: true,
  },
  bather: {
    height: 1.84, skin: 0xb0a89e, shirt: 0xd8d2c4, pants: 0xb0a89e, sleeves: 'long',
    arm: 0.442, hunch: 0.36, spread: 0.16, tilt: -0.3, limp: 0.2, eyeless: true, outfit: 'robe',
  },
  chef: {
    height: 1.88, skin: 0x9aa39a, shirt: 0xe4e0d6, pants: 0x2a2a2e, sleeves: 'long',
    arm: 0.425, hunch: 0.22, spread: 0.13, tilt: 0.12, limp: 0.3, eyeless: true, accessory: 'toque', outfit: 'apron', staff: true,
  },
  maid: {
    height: 1.68, skin: 0xb0a89e, shirt: 0x1d1d24, pants: 0x1d1d24, hair: 0x2a2320, sleeves: 'long',
    arm: 0.408, hunch: 0.28, spread: 0.14, tilt: -0.32, limp: 0, eyeless: true, outfit: 'apron', staff: true,
  },
  valet: {
    height: 1.92, skin: 0x9aa39a, shirt: 0x23272f, pants: 0x161a24, sleeves: 'long',
    arm: 0.442, hunch: 0.2, spread: 0.12, tilt: 0.1, limp: 0.25, eyeless: true, accessory: 'cap', outfit: 'buttons', staff: true,
  },
  tourist: {
    height: 1.8, skin: 0xa8a294, shirt: 0x2a7a7a, pants: 0x8a7a5a, sleeves: 'short',
    arm: 0.425, hunch: 0.38, spread: 0.16, tilt: 0.22, limp: 0.45, eyeless: true, outfit: 'camera',
  },
};

const DARK = flat(0x0c0c0e);
const SHOE = flat(0x161416);
const BADGE = flat(0xf2f2ee);
const MOUTH = flat(0x2a0707);
const TEETH = flat(0xc4b896);
const NAIL = flat(0x2e2820);
const THREAD = flat(0x140808);
const CAP = flat(0x141a2b);
const GOLD = flat(0xc9a43a, 'brass');
const RED = flat(0x7a1414);
const WHITE = flat(0xe8e4da);
const ROBE = flat(0xd8d2c4);

/** Articulation : un pivot placé en (x, y, z) dans son parent. */
function joint(parent, x, y, z) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  parent.add(pivot);
  return pivot;
}

function mesh(geometry, material, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Côtés des pièces de révolution : assez pour qu'un membre reste rond à bout portant. */
const ROUND = 16;

/**
 * Segment de membre effilé, suspendu sous son articulation. La boule de son bout ferme le
 * membre et comble le pli de l'articulation suivante (genou, coude) quand elle se plie ; son
 * haut se perd dans la pièce qui le porte (hanches, épaule, segment du dessus).
 */
function segment(pivot, length, rTop, rBottom, material) {
  mesh(new THREE.SphereGeometry(rBottom, ROUND, ROUND / 2), material, pivot, 0, -length, 0);
  return mesh(new THREE.CylinderGeometry(rTop, rBottom, length, ROUND, 1, true), material, pivot, 0, -length / 2, 0);
}

/** Demi-profondeur du tronc, rapportée à sa demi-largeur, avant l'aplatissement propre à chaque pièce. */
const TRUNK_FRONT = Math.cos(Math.PI / 6);

/**
 * Tronc de section presque rectangulaire aux angles arrondis, aplati d'avant en arrière : son
 * devant reste plat sur presque toute sa largeur, pour qu'un badge, des boutons ou un tablier
 * s'y plaquent.
 */
function trunk(rTop, rBottom, height, depth, material, parent, y) {
  const geometry = new THREE.CylinderGeometry(rTop, rBottom, height, ROUND * 2);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    const radius = Math.hypot(x, z);
    if (radius === 0) continue;
    // Du cercle au « squircle » : chaque point s'écarte jusqu'à la courbe x⁴ + z⁴ = r⁴.
    const stretch = ((x / radius) ** 4 + (z / radius) ** 4) ** -0.25;
    position.setXYZ(i, x * stretch, position.getY(i), z * stretch);
  }
  geometry.computeVertexNormals();
  const m = mesh(geometry, material, parent, 0, y, 0);
  m.scale.z = depth * TRUNK_FRONT;
  return m;
}

/** `gait` : sa démarche, une entrée de MONSTER_GAITS (config.js). */
export function buildCharacter(lookName, gait) {
  const look = LOOKS[lookName];
  if (!look) throw new Error(`Silhouette inconnue : ${lookName}`);
  if (!POSES[gait.pose]) throw new Error(`Pose de démarche inconnue : ${gait.pose}`);
  const H = look.height;
  const monster = look.eyeless;
  const build = monster ? 0.82 : 1; // les monstres sont décharnés
  const mat = {
    skin: material({ map: T.skinTexture(look.skin, monster) }),
    shirt: material({ map: T.clothTexture(look.shirt, monster) }),
    pants: material({ map: T.clothTexture(look.pants, monster) }),
  };
  const legLength = H * 0.46;
  // La jambe : cuisse, tibia, et hauteur de la cheville au-dessus de la semelle.
  const leg = { thigh: legLength * 0.5, foot: H * 0.035 };
  leg.shin = legLength - leg.thigh - leg.foot;
  const torsoLength = H * 0.3;
  const headRadius = H * 0.075;
  const armLength = H * look.arm;
  const upperArm = armLength * 0.44;
  const foreArm = armLength * 0.4;
  const palm = H * 0.045;
  const shoulder = H * 0.12;
  const waist = H * 0.035; // du bassin à la base du torse
  const shoulderHeight = torsoLength * 0.9; // des épaules à la base du torse

  const root = new THREE.Group();
  const hips = joint(root, 0, legLength, 0);
  trunk(shoulder * 0.8, shoulder * 0.74, H * 0.08, 0.62, mat.pants, hips, 0);
  trunk(shoulder * 0.82, shoulder * 0.82, H * 0.016, 0.64, DARK, hips, waist);

  const legs = [-1, 1].map((side) => buildLeg(hips, side, H, leg, build, mat.pants));

  const torso = joint(hips, 0, waist, 0);
  // Thorax sur sa propre articulation : la respiration le gonfle sans déformer le reste.
  const chest = joint(torso, 0, torsoLength / 2, 0);
  trunk(shoulder * 1.05, shoulder * 0.8, torsoLength, 0.58, mat.shirt, chest, 0);
  /** Devant du torse (z) à la hauteur `y` : la face plate du tronc aplati. */
  const chestFront = (y) => (shoulder * (0.8 + 0.25 * y / torsoLength)) * TRUNK_FRONT * 0.58;
  mesh(new THREE.CylinderGeometry(H * 0.03, H * 0.036, H * 0.025, ROUND), mat.shirt, torso, 0, torsoLength, 0);
  for (const side of [-1, 1]) {
    mesh(new THREE.SphereGeometry(H * 0.036, ROUND, ROUND / 2), mat.shirt, torso, side * shoulder * 0.98, torsoLength * 0.93, 0);
  }
  OUTFITS[look.outfit]?.({ torso, hips, H, shoulder, torsoLength, chestFront, legLength });
  if (look.staff) {
    // Badge doré du personnel de l'hôtel, épinglé sur la poitrine.
    const badgeY = torsoLength * 0.74;
    torso.add(block(0.07, 0.025, 0.01, GOLD, -shoulder * 0.5, badgeY, chestFront(badgeY) + 0.006));
  }

  // Cou : les monstres l'ont long, et la tête y pend de travers.
  const neckLength = H * (monster ? 0.055 : 0.03);
  const neck = joint(torso, 0, torsoLength, 0);
  mesh(new THREE.CylinderGeometry(H * 0.019, H * 0.024, neckLength + H * 0.02, ROUND), mat.skin, neck, 0, neckLength / 2, 0);
  const head = joint(neck, 0, neckLength + headRadius * 0.85, 0);
  const jaw = buildHead(head, look, headRadius, mat.skin);

  const arms = [-1, 1].map((side) => buildArm(torso, side, {
    H, build, monster, mat, upperArm, foreArm, palm,
    at: [side * (shoulder + H * 0.02), shoulderHeight],
    sleeve: look.sleeves === 'short' ? mat.skin : mat.shirt,
  }));

  mergeRigidParts(root);
  return {
    root,
    look,
    gait,
    // Cotes dont l'animation a besoin. `spine` : du bassin aux épaules ; `lowerArm` : du
    // coude au bout des doigts recourbés ; `leg` : cuisse, tibia, cheville (voir plus haut).
    size: { H, legLength, leg, spine: waist + shoulderHeight, upperArm, lowerArm: foreArm + palm + H * 0.05 },
    seed: Math.random() * 100, // désynchronise les tics d'un monstre à l'autre
    parts: {
      hips, torso, chest, jaw,
      head: neck,
      legL: legs[0].leg, legR: legs[1].leg,
      kneeL: legs[0].knee, kneeR: legs[1].knee,
      ankleL: legs[0].ankle, ankleR: legs[1].ankle,
      armL: arms[0].arm, armR: arms[1].arm,
      elbowL: arms[0].elbow, elbowR: arms[1].elbow,
      fingers: arms.flatMap((a) => a.fingers),
    },
  };
}

/**
 * Fusionne, articulation par articulation, les pièces qui bougent ensemble (crâne, dents,
 * points de suture, casque…) : un personnage passe d'une centaine d'appels de rendu à
 * une trentaine, sans rien perdre de son animation.
 */
function mergeRigidParts(root) {
  const joints = [];
  root.traverse((object) => { if (!object.isMesh) joints.push(object); });
  for (const joint of joints) {
    const pieces = joint.children.filter((c) => c.isMesh);
    pieces.forEach((piece) => piece.updateMatrix());
    joint.remove(...pieces);
    if (pieces.length) joint.add(...mergeMeshes(pieces, (m) => m.matrix));
  }
}

function buildLeg(hips, side, H, { thigh, shin, foot: footHeight }, build, pants) {
  const leg = joint(hips, side * H * 0.052, 0, 0);
  segment(leg, thigh, H * 0.042 * build, H * 0.03 * build, pants);
  const knee = joint(leg, 0, -thigh, 0);
  segment(knee, shin, H * 0.03 * build, H * 0.022 * build, pants);
  // Cheville : garde le pied à plat quand la jambe plie. Chaussure au bout rond, sur sa semelle.
  const ankle = joint(knee, 0, -shin, 0);
  const upper = mesh(new THREE.CapsuleGeometry(H * 0.026, H * 0.058, 4, ROUND).rotateX(Math.PI / 2), SHOE, ankle, 0, -footHeight * 0.45, H * 0.025);
  upper.scale.y = footHeight * 0.9 / (H * 0.052);
  ankle.add(block(H * 0.05, footHeight * 0.2, H * 0.105, SHOE, 0, -footHeight * 0.9, H * 0.025));
  return { leg, knee, ankle };
}

function buildArm(torso, side, { H, build, monster, mat, upperArm, foreArm, palm, at, sleeve }) {
  const arm = joint(torso, at[0], at[1], 0);
  segment(arm, upperArm, H * 0.03 * build, H * 0.023 * build, mat.shirt);
  const elbow = joint(arm, 0, -upperArm, 0);
  segment(elbow, foreArm, H * 0.022 * build, H * 0.016 * build, sleeve);
  const hand = joint(elbow, 0, -foreArm, 0);
  return { arm, elbow, fingers: buildHand(hand, side, H, palm, monster, mat.skin) };
}

/**
 * Main, paume tournée vers le corps. Celles des monstres ont quatre longs doigts
 * articulés, aux ongles noirs, qui se crispent (renvoyés pour l'animation).
 */
function buildHand(hand, side, H, palm, clawed, skin) {
  hand.add(block(H * 0.016, palm, H * 0.04, skin, 0, -palm / 2, 0));
  hand.add(block(H * 0.012, H * 0.03, H * 0.012, skin, side * -H * 0.006, -palm * 0.4, H * 0.026));
  if (!clawed) {
    hand.add(block(H * 0.013, H * 0.03, H * 0.036, skin, 0, -palm - H * 0.012, 0));
    return [];
  }
  const phalanx = H * 0.03;
  return [-1.5, -0.5, 0.5, 1.5].map((offset, i) => {
    const finger = joint(hand, 0, -palm, offset * H * 0.0105);
    const length = phalanx * (i === 1 || i === 2 ? 1.1 : 0.9);
    finger.add(block(H * 0.008, length, H * 0.008, skin, 0, -length / 2, 0));
    const tip = joint(finger, 0, -length, 0);
    tip.add(block(H * 0.007, length * 0.8, H * 0.007, skin, 0, -length * 0.4, 0));
    tip.add(block(H * 0.0075, length * 0.35, H * 0.0075, NAIL, 0, -length * 0.85, 0));
    return { finger, tip, side, i };
  });
}

/** Tête : crâne, mâchoire articulée (renvoyée), visage, cheveux et accessoire. */
function buildHead(head, look, r, skin) {
  const cranium = mesh(new THREE.SphereGeometry(r, ROUND * 2, ROUND), skin, head, 0, r * 0.1, 0);
  cranium.scale.set(0.88, 1.06, 1);
  // Gosier sombre, découvert quand la mâchoire s'ouvre.
  head.add(block(r * 0.9, r * 0.32, r * 0.4, MOUTH, 0, -r * 0.48, r * 0.6));
  const jaw = joint(head, 0, -r * 0.32, -r * 0.2);
  jaw.add(block(r * 1.12, r * 0.4, r * 1.05, skin, 0, -r * 0.22, r * 0.55));
  for (const side of [-1, 1]) head.add(block(r * 0.1, r * 0.3, r * 0.22, skin, side * r * 0.88, r * 0.05, -r * 0.05));

  decorateMonsterFace(head, jaw, r, skin);
  if (look.hair) addHair(head, look, r);
  ACCESSORIES[look.accessory]?.(head, r);
  return jaw;
}

/** Orbites creuses cousues de gros points, nez rongé, rictus de dents jaunies. */
function decorateMonsterFace(head, jaw, r, skin) {
  const socket = flat(0x2b2222);
  for (const side of [-1, 1]) {
    const x = side * r * 0.34;
    const y = r * 0.22;
    head.add(block(r * 0.4, r * 0.2, r * 0.14, socket, x, y, r * 0.8));
    for (let i = -1; i <= 1; i++) {
      const stitch = block(r * 0.05, r * 0.34, r * 0.04, THREAD, x + i * r * 0.12, y, r * 0.88);
      stitch.rotation.z = side * 0.35 + i * 0.1;
      head.add(stitch);
    }
  }
  for (const side of [-1, 1]) head.add(block(r * 0.06, r * 0.16, r * 0.06, MOUTH, side * r * 0.07, -r * 0.08, r * 0.92));
  head.add(block(r * 0.3, r * 0.12, r * 0.2, skin, 0, r * 0.04, r * 0.86));
  [-3, -2, -1, 0, 1, 2, 3].forEach((i) => {
    const length = r * (0.12 + Math.random() * 0.1);
    head.add(block(r * 0.1, length, r * 0.06, TEETH, i * r * 0.115, -r * 0.33 - length / 2, r * 0.82));
    jaw.add(block(r * 0.1, length * 0.8, r * 0.06, TEETH, i * r * 0.11, -r * 0.02 + length * 0.4, r * 1.02));
  });
}

/** Calotte, nuque, et de longues mèches raides qui retombent jusque sur le visage. */
function addHair(head, look, r) {
  const hair = material({ map: T.clothTexture(look.hair, false), side: THREE.DoubleSide });
  mesh(new THREE.SphereGeometry(r * 1.06, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.36), hair, head, 0, r * 0.14, -r * 0.04);
  mesh(new THREE.SphereGeometry(r * 1.05, 8, 5, Math.PI, Math.PI, 0, Math.PI * 0.72), hair, head, 0, r * 0.12, -r * 0.02);
  // Mèches raides tout autour, sauf devant, plus deux qui barrent le visage.
  for (let i = 0; i < 13; i++) {
    const angle = Math.PI * (0.32 + (i / 12) * 1.36);
    const length = r * (1.6 + Math.random() * 1.1);
    const strand = block(r * 0.16, length, r * 0.08, hair, Math.sin(angle) * r * 0.98, r * 0.45 - length / 2, Math.cos(angle) * r * 0.98);
    strand.rotation.y = angle;
    strand.rotation.x = 0.06;
    head.add(strand);
  }
  for (const x of [-0.22, 0.12]) head.add(block(r * 0.12, r * 1.5, r * 0.06, hair, x * r, -r * 0.05, r * 0.98));
}

const ACCESSORIES = {
  /** Calot de groom, rouge à galon doré, posé de travers. */
  pillbox(head, r) {
    const hat = mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.66, r * 0.5, 10), RED, head, r * 0.2, r * 0.98, 0);
    hat.rotation.z = -0.25;
    const band = mesh(new THREE.CylinderGeometry(r * 0.67, r * 0.67, r * 0.1, 10), GOLD, head, r * 0.2, r * 0.8, 0);
    band.rotation.z = -0.25;
  },
  /** Toque de cuisinier, haute et plissée. */
  toque(head, r) {
    mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.85, r * 0.3, 10), WHITE, head, 0, r * 0.82, 0);
    mesh(new THREE.CylinderGeometry(r * 1.15, r * 0.9, r * 1.1, 10), WHITE, head, 0, r * 1.45, 0);
  },
  /** Casquette de voiturier, visière vers l'avant, insigne doré. */
  cap(head, r) {
    mesh(new THREE.CylinderGeometry(r * 1.0, r * 0.98, r * 0.5, 8), CAP, head, 0, r * 0.82, 0);
    const visor = block(r * 1.5, r * 0.07, r * 0.8, CAP, 0, r * 0.6, r * 1.1);
    visor.rotation.x = 0.2;
    head.add(visor, block(r * 0.26, r * 0.24, r * 0.05, GOLD, 0, r * 0.86, r * 0.98));
  },
};

/** Tenues : ce qui s'ajoute au torse et aux hanches selon le personnage. */
const OUTFITS = {
  /** Veste à double rangée de boutons dorés (groom, voiturier). */
  buttons({ torso, torsoLength, chestFront }) {
    for (let i = 0; i < 4; i++) {
      const y = torsoLength * (0.25 + i * 0.17);
      for (const side of [-1, 1]) torso.add(block(0.022, 0.022, 0.012, GOLD, side * 0.045, y, chestFront(y) + 0.006));
    }
  },
  /** Peignoir de l'hôtel : pans qui battent les genoux, ceinture nouée. */
  robe({ hips, H, shoulder, torsoLength, chestFront, torso }) {
    trunk(shoulder * 0.86, shoulder * 1.05, H * 0.24, 0.7, ROBE, hips, -H * 0.1);
    const beltY = torsoLength * 0.12;
    torso.add(block(shoulder * 1.7, H * 0.02, H * 0.02, ROBE, 0, beltY, chestFront(beltY) * 0.3));
    torso.add(block(H * 0.012, H * 0.09, H * 0.012, ROBE, shoulder * 0.3, beltY - H * 0.04, chestFront(beltY) + 0.01));
    for (const side of [-1, 1]) {
      const lapel = block(H * 0.03, torsoLength * 0.5, H * 0.008, ROBE, side * shoulder * 0.25, torsoLength * 0.72, chestFront(torsoLength * 0.72) + 0.006);
      lapel.rotation.z = side * 0.35;
      torso.add(lapel);
    }
  },
  /** Tablier blanc noué dans le dos (cuisinier, femme de chambre). */
  apron({ hips, torso, H, shoulder, torsoLength, chestFront }) {
    hips.add(block(shoulder * 1.2, H * 0.24, H * 0.01, WHITE, 0, -H * 0.1, shoulder * 0.5));
    const bibY = torsoLength * 0.35;
    torso.add(block(shoulder * 0.9, torsoLength * 0.45, H * 0.008, WHITE, 0, bibY, chestFront(bibY) + 0.004));
  },
  /** Appareil photo du touriste, qui ballotte au bout de sa sangle. */
  camera({ torso, H, torsoLength, chestFront }) {
    const y = torsoLength * 0.45;
    torso.add(block(H * 0.006, torsoLength * 0.55, H * 0.006, DARK, -0.04, torsoLength * 0.72, chestFront(torsoLength * 0.72) + 0.01));
    torso.add(block(H * 0.006, torsoLength * 0.55, H * 0.006, DARK, 0.04, torsoLength * 0.72, chestFront(torsoLength * 0.72) + 0.01));
    torso.add(block(H * 0.06, H * 0.04, H * 0.03, DARK, 0, y, chestFront(y) + H * 0.02));
    const lens = mesh(new THREE.CylinderGeometry(H * 0.012, H * 0.014, H * 0.025, 8), BADGE, torso, 0, y, chestFront(y) + H * 0.045);
    lens.rotation.x = Math.PI / 2;
  },
};

/**
 * Anime un personnage. `phase` avance de π à chaque appui (`stride` de sa démarche) : un pied,
 * ou une main, se pose quand elle passe un multiple de π, au moment où monster.js joue le
 * bruit de pas. `stride` (0 à 1) dose l'amplitude, `lean` penche le buste en avant, `twitch`
 * fait tressaillir la tête (monstre qui écoute), `mouth` (0 à 1) ouvre la mâchoire.
 */
export function animateCharacter(character, { phase, stride, time, lean = 0, twitch = 0, mouth = 0 }) {
  const { parts: p, look, seed } = character;
  const t = time + seed;
  const headPitch = POSES[character.gait.pose](character, { phase, stride, lean, t });
  p.chest.scale.x = 1 + Math.sin(t * 2.2) * 0.025;

  // Tics des monstres : spasmes brusques de la tête, doigts qui se crispent.
  const spasm = look.eyeless ? Math.sin(t * 13.7) * Math.max(0, Math.sin(t * 0.9) - 0.75) * 2 : 0;
  for (const { finger, tip, side, i } of p.fingers) {
    const curl = 0.35 + 0.15 * Math.sin(t * 2.1 + i) + Math.max(0, Math.sin(t * 6 + i * 1.7)) * 0.25 * Math.abs(spasm * 2);
    finger.rotation.z = -side * curl;
    tip.rotation.z = -side * curl * 1.3;
  }
  p.head.rotation.set(
    headPitch + spasm * 0.3,
    Math.sin(t * 0.7) * 0.15 * (1 - stride),
    look.tilt + twitch + spasm * 0.5,
  );
  // Bouche entrouverte au repos ; grande ouverte et tremblante quand il hurle.
  p.jaw.rotation.x = (look.eyeless ? 0.08 : 0) + mouth * (0.6 + Math.sin(t * 31) * 0.06);
}

/**
 * Hauteur (m) de la base du cou au-dessus des pieds, dans la pose courante : d'où viennent
 * le souffle et les cris d'un monstre, debout ou au ras du sol.
 */
export function headHeight({ parts: p }) {
  for (const joint of [p.hips, p.torso, p.head]) joint.updateMatrix();
  return NECK.copy(p.head.position).applyMatrix4(p.torso.matrix).applyMatrix4(p.hips.matrix).y;
}
const NECK = new THREE.Vector3();

/**
 * Poses des démarches (`pose` de MONSTER_GAITS) : chacune place jambes, bassin, buste et bras,
 * `motion` : { phase, stride, lean, t }. Renvoie l'inclinaison de la tête qui garde le visage tourné vers l'avant.
 */
const POSES = {
  walk(character, motion) {
    return walkPose(character, motion, character.gait.limp ?? character.look.limp);
  },
  crawl: crawlPose,
};

/**
 * Marche voûtée. `limp` (0 à 1) raidit la jambe droite : elle ne plie plus, fauche en dehors
 * en avançant, pied tourné en dedans, et le buste bascule dessus quand elle porte le poids.
 */
function walkPose({ parts: p, look, size }, { phase, stride, lean, t }, limp) {
  // Décalée d'un quart de tour : le pied gauche se pose à 0, le droit à π.
  const a = phase + Math.PI / 2;
  const s = Math.sin(a);
  const c = Math.cos(a);

  // Jambes : la cuisse avance pendant que le genou plie, puis se tend à l'appui.
  // Les monstres gardent les genoux fléchis ; le pied reste à plat.
  const crouch = look.hunch * 0.35;
  const thighL = -s * 0.55 * stride - crouch;
  const thighR = s * 0.55 * stride * (1 - limp * 0.5) - crouch;
  const kneeL = crouch * 2 + stride * 0.9 * Math.max(0, c);
  const kneeR = crouch * 2 + stride * 0.9 * Math.max(0, -c) * (1 - limp);
  p.legL.rotation.set(thighL, 0, 0);
  p.legR.rotation.set(thighR, -limp * 0.35, limp * 0.22 * stride * Math.max(0, -c));
  p.kneeL.rotation.x = kneeL;
  p.kneeR.rotation.x = kneeR;
  p.ankleL.rotation.x = -(thighL + kneeL) * 0.8;
  p.ankleR.rotation.x = -(thighR + kneeR) * 0.8;
  // Tout est posé, pas seulement ce qui bouge en marchant : poseAtRest déplace le reste.
  p.hips.position.set(0, size.legLength * Math.cos(crouch) + (Math.abs(c) * 0.035 - limp * 0.06 * Math.max(0, s)) * stride, 0);
  p.hips.rotation.set(0, s * 0.08 * stride, limp * 0.12 * stride * s);

  // Buste voûté ; les épaules tournent à contretemps des hanches.
  const bend = look.hunch + lean;
  p.torso.rotation.set(bend, -s * 0.14 * stride, -limp * (0.04 + 0.12 * stride * Math.max(0, c)));

  // Bras : ils pendent à la verticale malgré la voûte, ballants, et traînent derrière le pas.
  const sway = Math.sin(t * 1.3) * 0.05;
  p.armL.rotation.set(-bend + s * 0.45 * stride + sway, 0, -look.spread);
  p.armR.rotation.set(-bend - s * 0.45 * stride - sway, 0, look.spread);
  p.elbowL.rotation.x = -(0.15 + 0.3 * stride * (0.5 + 0.5 * Math.sin(a - 1)));
  p.elbowR.rotation.x = -(0.15 + 0.3 * stride * (0.5 - 0.5 * Math.sin(a - 1)));
  return -bend * 0.75;
}

/** Part du cycle d'un bras où sa main est posée au sol (le reste, elle revient devant). */
const STANCE = 0.6;
/** Direction (repère du personnage) où pointe le coude gauche d'un rampant : dehors, en l'air. */
const ELBOW_OUT = new THREE.Vector3(-1, 0.8, -0.3);
// Calculs de crawlPose, de restArmsOnCounter et de aim, réutilisés d'une image à l'autre.
const [TORSO, TO_TORSO, BASIS, SEAT, STILL, FROM_HIPS, FROM_SEAT] = Array.from({ length: 7 }, () => new THREE.Matrix4());
const [SHOULDER, ELBOW, HAND, FREE, TIP, POLE, TO_HAND, OUT, ALONG, BEND, AXIS] = Array.from({ length: 11 }, () => new THREE.Vector3());
const TURN = new THREE.Euler();

/**
 * Rampe sur le ventre, jambes mortes traînées derrière, le buste dressé sur ses longs bras
 * qui se hissent l'un après l'autre, coudes écartés. Une main posée ne glisse pas : elle
 * recule sous l'épaule d'autant que le corps avance. Le corps est centré, des pieds aux mains,
 * sur sa position.
 */
function crawlPose({ parts: p, size, gait }, { phase, stride, lean }) {
  const { H, legLength, spine, upperArm, lowerArm } = size;
  const pull = Math.sin(phase);
  // Buste dressé de `lift` rad au-dessus de l'horizontale ; il s'aplatit pour foncer.
  const lift = 0.42 - lean * 0.6 + 0.03 * Math.abs(pull) * stride;
  const pitch = Math.PI / 2 - lift;
  // Le bassin reste presque à plat (le bas d'un peignoir traîne au sol sans s'y enfoncer).
  const hipsPitch = Math.PI / 2 - 0.08;
  const hipsY = H * 0.07 + 0.015 * Math.abs(Math.cos(phase)) * stride;
  p.hips.position.set(0, hipsY, -spine * 0.4);
  // Après la bascule, y du bassin suit la colonne (roulis) et z la verticale (lacet).
  p.hips.rotation.set(hipsPitch, pull * 0.06 * stride, pull * 0.07 * stride);
  p.torso.rotation.set(pitch - hipsPitch, pull * 0.12 * stride, -pull * 0.08 * stride);

  // Bras : la main va de `front` à `back` (m devant l'épaule) pendant l'appui. Mains et coudes
  // se visent dans le repère du personnage (le sol y est à 0), puis passent dans celui du torse.
  p.hips.updateMatrix();
  p.torso.updateMatrix();
  TORSO.multiplyMatrices(p.hips.matrix, p.torso.matrix);
  TO_TORSO.copy(TORSO).invert();
  const front = (upperArm + lowerArm) * 0.8;
  const back = front - 2 * STANCE * gait.stride;
  const arms = [[p.armL, p.elbowL, -1, 0], [p.armR, p.elbowR, 1, Math.PI]];
  for (const [arm, elbow, side, offset] of arms) {
    const u = (((phase + offset) / (2 * Math.PI)) % 1 + 1) % 1;
    const swing = Math.max(0, (u - STANCE) / (1 - STANCE));
    // 1 : main tout devant, 0 : sous l'épaule. À l'arrêt, les deux mains à mi-course.
    const reach = u < STANCE ? 1 - u / STANCE : swing;
    const ahead = back + (front - back) * (0.5 + (reach - 0.5) * stride);
    const rise = 0.045 + Math.sin(Math.PI * swing) * 0.15 * stride; // griffes plantées au sol
    SHOULDER.copy(arm.position).applyMatrix4(TORSO);
    HAND.set(SHOULDER.x + side * H * 0.06, rise, SHOULDER.z + ahead).applyMatrix4(TO_TORSO);
    POLE.set(-side * ELBOW_OUT.x, ELBOW_OUT.y, ELBOW_OUT.z).transformDirection(TO_TORSO);
    elbow.rotation.x = -aim(arm.position, HAND, POLE, upperArm, lowerArm, arm.quaternion);
  }

  // Jambes mortes, à plat derrière lui, que le bassin entraîne en tortillant.
  const drop = Math.asin(Math.min(1, Math.max(0, hipsY - H * 0.03) / legLength));
  const legs = [[p.legL, p.kneeL, p.ankleL, -1], [p.legR, p.kneeR, p.ankleR, 1]];
  for (const [leg, knee, ankle, side] of legs) {
    leg.rotation.set(Math.PI / 2 - drop - hipsPitch, 0, side * (0.12 + 0.05 * pull * stride));
    knee.rotation.x = 0.04;
    ankle.rotation.x = 1.2;
  }
  // La tête se redresse au bout de son long cou, le visage vers l'avant.
  return -pitch + 0.3;
}

/**
 * Orientation d'un bras à deux segments (`upper`, `lower`), d'épaule `shoulder`, pour que le
 * bout de ses doigts touche `hand`, le coude poussé vers `pole` (trois vecteurs dans le repère
 * du parent du bras) : écrite dans le quaternion `into`. Renvoie la pliure du coude, que
 * l'avant-bras fait vers la main.
 */
function aim(shoulder, hand, pole, upper, lower, into) {
  TO_HAND.subVectors(hand, shoulder);
  const r = THREE.MathUtils.clamp(TO_HAND.length(), Math.abs(upper - lower) + 1e-3, upper + lower - 1e-3);
  TO_HAND.normalize();
  const a = Math.acos(THREE.MathUtils.clamp((upper * upper + r * r - lower * lower) / (2 * upper * r), -1, 1));
  // Dans le plan épaule-main-coude : OUT, perpendiculaire à l'axe épaule-main, côté coude.
  OUT.copy(pole).addScaledVector(TO_HAND, -pole.dot(TO_HAND)).normalize();
  ALONG.copy(TO_HAND).multiplyScalar(Math.cos(a)).addScaledVector(OUT, Math.sin(a));
  // Le bras pend selon son -y et son coude plie vers son +z, du côté de la main.
  BEND.copy(TO_HAND).multiplyScalar(Math.sin(a)).addScaledVector(OUT, -Math.cos(a));
  ALONG.negate();
  AXIS.crossVectors(ALONG, BEND);
  into.setFromRotationMatrix(BASIS.makeBasis(AXIS, ALONG, BEND));
  return Math.PI - Math.acos(THREE.MathUtils.clamp((upper * upper + lower * lower - r * r) / (2 * upper * lower), -1, 1));
}

// --- Au lit ---------------------------------------------------------------------------------

/** Articulations que le lever d'un dormeur ou d'un client assis fait bouger (voir poseAtRest). */
const BED_JOINTS = ['hips', 'torso', 'legL', 'legR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'armL', 'armR', 'elbowL', 'elbowR', 'head'];


/**
 * Couché sur le dos, la tête vers -z (la tête de lit), un peu redressé sur l'oreiller.
 * `stir` (0 à 1) le fait remuer : bassin qui roule, genou qui se relève, bras qui se soulève,
 * tête qui roule d'un côté à l'autre.
 */
function lyingPose({ look }, stir, t) {
  const knee = stir * 0.35 * (0.5 + 0.5 * Math.sin(t * 0.9));
  const arm = stir * 0.5 * (0.5 + 0.5 * Math.sin(t * 1.3 + 1));
  return {
    at: [0, 0.1, 0],
    hips: [-Math.PI / 2, Math.sin(t * 0.7) * 0.12 * stir, 0],
    torso: [0.12, 0, 0],
    // Genou relevé, le pied reste à plat sur le lit : la jambe plie deux fois plus que la cuisse.
    legL: [-knee, 0, -0.06], kneeL: [0.05 + 2 * knee, 0, 0], ankleL: [0.35 - knee, 0, 0],
    legR: [0, 0, 0.06], kneeR: [0.05, 0, 0], ankleR: [0.35, 0, 0],
    armL: [0.05, 0, -look.spread], elbowL: [-0.2, 0, 0],
    armR: [-arm, 0, look.spread], elbowR: [-0.2 - arm, 0, 0],
    head: [0.35, Math.sin(t * 0.6) * 0.5 * stir, look.tilt * 0.6],
  };
}

/** Assis dans le lit, jambes allongées devant lui, voûté, les mains posées sur le matelas. */
const sittingPose = ({ look }) => ({
  at: [0, 0.1, 0],
  hips: [-0.2, 0, 0],
  torso: [0.45, 0, 0],
  legL: [-Math.PI / 2 + 0.2, 0, -0.08], kneeL: [0.2, 0, 0], ankleL: [0.2, 0, 0],
  legR: [-Math.PI / 2 + 0.2, 0, 0.08], kneeR: [0.2, 0, 0], ankleR: [0.2, 0, 0],
  armL: [0.05, 0, -look.spread - 0.15], elbowL: [-0.15, 0, 0],
  armR: [0.05, 0, look.spread + 0.15], elbowR: [-0.15, 0, 0],
  head: [-0.2, 0, look.tilt],
});

/** Assis, ses hanches sont à tant de mètres au-dessus de l'assise : il s'y enfonce un peu. */
const HIPS_ABOVE_SEAT = 0.04;
/**
 * Pente des cuisses d'un personnage assis (rad sous l'horizontale), bornée : genoux un peu
 * relevés sur un siège bas ; sur un siège trop haut (un tabouret de bar), les jambes pendent.
 */
const THIGH_SLOPE = [-0.4, 0.85];

/**
 * Assis au bord du lit, ou sur le siège d'appuis `anchors` (seatAnchors), l'assise à la hauteur
 * qu'ils donnent : les pieds à plat par terre, tibias d'aplomb (les cuisses descendent de ce
 * qu'il faut pour ça), voûté, les mains sur les genoux. Devant son comptoir
 * (`anchors.counter`), il se penche jusqu'à lui, de travers : restArmsOnCounter y pose ensuite
 * ses bras. Il se balance à peine et sa tête va lentement d'un côté à l'autre ; `stir` (0 à 1)
 * la lui fait relever d'un coup, par saccades, et le redresse : il a entendu quelque chose.
 */
function edgePose(character, anchors, stir, t) {
  const { look, size } = character;
  const { thigh, shin, foot } = size.leg;
  const seatHeight = anchors.seat.y - anchors.stand.y;
  const drop = seatHeight + HIPS_ABOVE_SEAT - shin - foot;
  const slope = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(drop / thigh, -1, 1)), ...THIGH_SLOPE);
  const leg = -Math.PI / 2 + slope;
  const knee = Math.PI / 2 - slope;
  const [lean, twist] = anchors.counter ? [counterLean(character, anchors), LEAN_TWIST] : [0.4, 0];
  return {
    at: [0, HIPS_ABOVE_SEAT, 0],
    hips: [0, 0, 0],
    torso: [lean + Math.sin(t * 0.5) * 0.03 - stir * 0.15, twist, 0],
    legL: [leg, 0, -0.1], kneeL: [knee, 0, 0], ankleL: [0, 0, 0],
    legR: [leg, 0, 0.1], kneeR: [knee, 0, 0], ankleR: [0, 0, 0],
    armL: [-0.2, 0, -look.spread - 0.1], elbowL: [-0.5, 0, 0],
    armR: [-0.2, 0, look.spread + 0.1], elbowR: [-0.5, 0, 0],
    head: [-0.3 - stir * 0.25, Math.sin(t * 0.45) * 0.18 + Math.sin(t * 9) * 0.3 * stir, look.tilt],
  };
}

/** Accoudé, l'axe de ses avant-bras est à tant de mètres au-dessus du plateau : ils y sont posés. */
const FOREARM_REST = 0.035;
/** Ses coudes se posent à tant de mètres du bord du comptoir (l'un un peu moins, l'autre un peu plus). */
const ELBOW_INSET = 0.09;
/** Ses coudes s'écartent de tant de mètres en dehors de ses épaules. */
const ELBOW_SPLAY = 0.05;
/** Il s'accoude de travers, le buste tourné de tant (rad) : un avant-bras passe devant l'autre. */
const LEAN_TWIST = 0.12;
/** Bornes (rad) de ce dont son buste se penche pour atteindre le comptoir. */
const LEAN = [0.3, 0.9];
/** Il a retiré ses bras du comptoir à cette part de son lever ; le reste, il se met debout. */
const ARMS_OFF = 0.35;
/**
 * Bras retirés du comptoir : ses mains contre lui, à hauteur du plateau, à tant de mètres de
 * son milieu (`x`) et en avant de son bassin (`z`) ; ses coudes écartés, vers `ELBOW_BACK`
 * (repère du bassin, bras droit).
 */
const HANDS_BACK = { x: 0.16, z: 0.36 };
const ELBOW_BACK = new THREE.Vector3(1, 0.4, -0.5).normalize();
const X_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * Inclinaison (rad) du buste d'un personnage accoudé au comptoir devant son tabouret
 * (`anchors.counter`) : ce qu'il faut pour que ses coudes tombent sur le plateau, à ELBOW_INSET
 * du bord. Du bas du buste au coude, deux segments, le buste et le bras : leur triangle la donne.
 */
function counterLean({ parts: p, size }, { seat, counter }) {
  const up = counter.y - seat.y + FOREARM_REST - HIPS_ABOVE_SEAT - p.torso.position.y;
  const ahead = counter.distance + ELBOW_INSET;
  const far = Math.hypot(up, ahead);
  const spine = p.armL.position.y;
  const arm = Math.sqrt(size.upperArm ** 2 - ELBOW_SPLAY ** 2);
  const opening = Math.acos(THREE.MathUtils.clamp((spine ** 2 + far ** 2 - arm ** 2) / (2 * spine * far), -1, 1));
  return THREE.MathUtils.clamp(Math.atan2(ahead, up) - opening, ...LEAN);
}

/**
 * Pose les bras d'un personnage accoudé au comptoir (`anchors.counter`), par-dessus la pose
 * que le reste de son corps vient de prendre : les coudes sur le plateau, là où les pose son
 * buste immobile (counterLean), les avant-bras à plat le long du bord, l'un devant l'autre.
 * Coudes et mains sont fixés au comptoir : le buste qui se balance ou se redresse fait jouer
 * les bras sans les décoller. Quand il se lève (`stand`, de 0 à 1), il ramène d'abord les mains
 * contre lui sans descendre sous le plateau, coudes écartés (jusqu'à ARMS_OFF), puis elles
 * vont en ligne droite là où les met la pose du reste du corps : rien ne passe dans le comptoir.
 */
function restArmsOnCounter(character, anchors, stand) {
  if (stand === 1) return;
  const leave = THREE.MathUtils.smoothstep(stand, 0, ARMS_OFF);
  const drop = THREE.MathUtils.smoothstep(stand, ARMS_OFF, 1);
  const { root, parts: p, size: { upperArm, lowerArm } } = character;
  const { seat, counter } = anchors;
  const rest = counter.y - seat.y + FOREARM_REST;
  // Trois repères : celui de l'assise (l'origine sur le siège, +z vers le comptoir), où coudes
  // et mains sont fixés ; celui du bassin, où les mains reviennent ; celui du buste, où se
  // vise un bras (aim).
  for (const object of [root, p.hips, p.torso]) object.updateMatrix();
  FROM_HIPS.copy(p.torso.matrix).invert();
  FROM_SEAT.multiplyMatrices(root.matrix, p.hips.matrix).invert()
    .premultiply(FROM_HIPS)
    .multiply(SEAT.makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z));
  // Son buste immobile, dans le repère de l'assise (bassin droit : edgePose).
  STILL.makeRotationFromEuler(TURN.set(counterLean(character, anchors), LEAN_TWIST, 0, p.torso.rotation.order))
    .setPosition(0, HIPS_ABOVE_SEAT + p.torso.position.y, 0);
  for (const [joint, elbow, side] of [[p.armL, p.elbowL, -1], [p.armR, p.elbowR, 1]]) {
    SHOULDER.copy(joint.position).applyMatrix4(STILL);
    const reach = Math.sqrt(Math.max(0, upperArm ** 2 - (SHOULDER.y - rest) ** 2 - ELBOW_SPLAY ** 2));
    ELBOW.set(SHOULDER.x + side * ELBOW_SPLAY, rest, SHOULDER.z + reach);
    // Le bout des doigts dans la pose du reste du corps : le bras pend selon son -y,
    // l'avant-bras plié autour de son x.
    TIP.set(0, -lowerArm, 0).applyAxisAngle(X_AXIS, elbow.rotation.x);
    TIP.y -= upperArm;
    TIP.applyQuaternion(joint.quaternion).add(joint.position);
    // Il va du comptoir à contre lui, puis à cette place-là.
    HAND.set(ELBOW.x - side * lowerArm, rest, ELBOW.z).applyMatrix4(FROM_SEAT)
      .lerp(FREE.set(side * HANDS_BACK.x, rest - HIPS_ABOVE_SEAT, HANDS_BACK.z).applyMatrix4(FROM_HIPS), leave)
      .lerp(TIP, drop);
    // Le coude de même : vers sa place sur le plateau, puis écarté, puis là où il pend.
    POLE.copy(ELBOW).applyMatrix4(FROM_SEAT).sub(joint.position).normalize()
      .lerp(FREE.set(side * ELBOW_BACK.x, ELBOW_BACK.y, ELBOW_BACK.z).transformDirection(FROM_HIPS), leave)
      .lerp(FREE.set(0, -1, 0).applyQuaternion(joint.quaternion), drop);
    elbow.rotation.x = -aim(joint.position, HAND, POLE, upperArm, lowerArm, joint.quaternion);
  }
}

/** La pose que la démarche vient de donner (animateCharacter), debout. */
function currentPose({ parts: p }) {
  const pose = { at: p.hips.position.toArray() };
  for (const name of BED_JOINTS) pose[name] = [p[name].rotation.x, p[name].rotation.y, p[name].rotation.z];
  return pose;
}

function blendPose({ parts: p }, from, to, w) {
  p.hips.position.set(...from.at.map((v, i) => lerp(v, to.at[i], w)));
  for (const name of BED_JOINTS) p[name].rotation.set(...from[name].map((v, i) => lerp(v, to[name][i], w)));
}

/**
 * Pose un monstre à sa place de repos, ou en train de la quitter. `rest` va de 1 (au repos) à 0
 * (debout, dans la pose que animateCharacter vient de lui donner). Les étapes du lever et la
 * place de sa racine (ses pieds) viennent de resting.js (restStages, restPlace) : un dormeur
 * (`anchors.lying`) couché sur le dos s'assoit dans le lit, pivote les jambes hors du lit en
 * glissant jusqu'au bord, puis se met debout ; un client assis n'a que la dernière à faire, il
 * est déjà au bord de son siège. Pour se réinstaller, ils les refont à l'envers.
 * `anchors` : où se tient sa racine couché (`lying`, le dormeur seul), assis (`seat`) et debout
 * (`stand`), { x, y, z, yaw } (bedAnchors, seatAnchors), et, sur un tabouret, le comptoir où il
 * s'accoude (`counter`). `stir` (0 à 1) le fait remuer, au repos.
 */
export function poseAtRest(character, rest, anchors, { stir = 0, time }) {
  const t = time + character.seed;
  const { sit, swing, stand } = restStages(rest, anchors);
  if (swing === 1) blendPose(character, edgePose(character, anchors, stir, t), currentPose(character), stand);
  else if (swing > 0) blendPose(character, sittingPose(character), edgePose(character, anchors, 0, t), swing);
  else blendPose(character, lyingPose(character, stir, t), sittingPose(character), sit);
  // Il pousse sur ses jambes, buste en avant, pour se mettre debout.
  character.parts.torso.rotation.x += Math.sin(Math.PI * stand) * 0.35;
  const at = restPlace(rest, anchors);
  character.root.position.set(at.x, at.y, at.z);
  character.root.rotation.y = at.yaw;
  if (anchors.counter) restArmsOnCounter(character, anchors, stand);
}
