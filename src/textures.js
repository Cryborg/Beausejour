// Textures dessinées à la volée sur canvas, à partir d'images générées (assets/textures/,
// chargées une fois avant l'entrée dans l'hôtel par `loadImages`) pour la matière : laine,
// marbre, bois, plâtre, béton. Le canvas garde ce qui doit varier ou se raccorder : joints,
// lames, damier, taches et usure, et tout le texte.
//
// Une texture se dessine en « unités » ; son canvas compte `detail` pixels par unité
// (DETAIL par défaut), si bien que formes, dégradés et taches restent lisses une fois
// plaquées, et la texture est filtrée en douceur (mipmaps, anisotropie). Le grain vient
// d'un bruit fractal (`grain`), jamais de pixels isolés : c'est ce qui donnait aux murs
// et aux sols un air de jeu de cubes.
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const smoothstep = (t) => t * t * (3 - 2 * t);

/** Pixels de canvas par unité de dessin, par défaut. */
const DETAIL = 4;
/** Filtrage anisotrope demandé (three.js le plafonne à ce que permet la carte) : sols et murs vus de biais restent nets. */
const ANISOTROPY = 8;

/** Couleurs des salissures, en [r, g, b]. */
const GRIME = [30, 28, 24];
const BLOOD = [95, 8, 8];
const DRIED_BLOOD = [60, 6, 6];
const BRUISE = [80, 45, 72];

/**
 * Côté (px) au-delà duquel le relief se calcule sur une image réduite : il n'a pas besoin de
 * la finesse de la couleur, et la réduction le débarrasse du bruit d'un pixel.
 */
const RELIEF_SIZE = 512;
/** Pente d'une normale pour un contraste de clarté de 100 % entre deux pixels voisins. */
const RELIEF_SLOPE = 2.5;
/** Clarté (0 à 1) sous laquelle le dessin ne donne plus de relief : dans le noir, il n'y a que du bruit. */
const RELIEF_FLOOR = 0.08;

/**
 * Dessine une texture de `width` × `height` unités. `surface` dit sa matière, que `material`
 * (materials.js) lit dans `userData.surface` : `finish` (clé de FINISH) et `relief` (voir
 * `describe`). `repeat` la fait se répéter.
 */
function canvasTexture(width, height, draw, { detail = DETAIL, repeat = null, surface = null } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * detail);
  canvas.height = Math.round(height * detail);
  // `grain` relit le canvas : le garder en mémoire vive évite une copie depuis la carte graphique à chaque passe.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(detail, detail);
  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ANISOTROPY;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  if (surface) describe(texture, canvas, surface);
  return texture;
}

/**
 * Déclare la matière de `texture`, dessinée dans `source` (canvas ou image) : sa finition et,
 * si `relief` > 0, une carte de normales tirée du dessin, d'intensité `relief` (1 : marqué,
 * 0,2 : à peine). `clamp` : le dessin ne se raccorde pas d'un bord à l'autre (une porte).
 */
function describe(texture, source, { finish, relief = 0, clamp = false }) {
  texture.userData.surface = { finish };
  if (relief > 0) Object.assign(texture.userData.surface, { relief, normalMap: normalMap(texture, source, clamp) });
}

/**
 * Carte de normales d'un dessin, où la clarté tient lieu de hauteur : un joint sombre est un
 * creux, un fil clair une crête. La hauteur est le logarithme de la clarté : le relief suit
 * le contraste du motif, pas la teinte à laquelle `matchColor` a ramené la surface.
 */
function normalMap(texture, source, clamp) {
  const k = Math.min(1, RELIEF_SIZE / Math.max(source.width, source.height));
  const w = Math.max(2, Math.round(source.width * k));
  const h = Math.max(2, Math.round(source.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const image = ctx.getImageData(0, 0, w, h);
  const { data } = image;
  const height = new Float32Array(w * h);
  for (let i = 0; i < height.length; i++) {
    const light = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
    height[i] = Math.log(Math.max(RELIEF_FLOOR, light));
  }
  const edge = clamp ? (v, size) => Math.min(size - 1, Math.max(0, v)) : (v, size) => (v + size) % size;
  for (let y = 0; y < h; y++) {
    const [up, row, down] = [edge(y - 1, h) * w, y * w, edge(y + 1, h) * w];
    for (let x = 0; x < w; x++) {
      const [left, right] = [edge(x - 1, w), edge(x + 1, w)];
      // Filtre de Sobel : la pente de la hauteur vers la droite (dx) et vers le bas du canvas (dy).
      const dx = (height[up + right] + 2 * height[row + right] + height[down + right] - height[up + left] - 2 * height[row + left] - height[down + left]) / 8;
      const dy = (height[down + left] + 2 * height[down + x] + height[down + right] - height[up + left] - 2 * height[up + x] - height[up + right]) / 8;
      // Repère de la texture : x vers la droite, y vers le haut de l'image (l'inverse du canvas).
      const nx = -dx * RELIEF_SLOPE;
      const ny = dy * RELIEF_SLOPE;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const i = (row + x) * 4;
      data[i] = (nx * inv * 0.5 + 0.5) * 255;
      data[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
      data[i + 2] = (inv * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = ANISOTROPY;
  map.wrapS = texture.wrapS;
  map.wrapT = texture.wrapT;
  map.repeat.copy(texture.repeat);
  return map;
}

function wrapLines(ctx, lines, x, y, lineHeight) {
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
}

/** Couleur CSS d'une couleur three.js, éclaircie ou assombrie par `k`. */
const css = (color, k = 1) => `#${new THREE.Color(color).multiplyScalar(k).getHexString()}`;
const rgba = ([r, g, b], a) => `rgba(${r}, ${g}, ${b}, ${a})`;

/**
 * Bruit fractal lisse dans [0, 1], un nombre par pixel, raccordé bord à bord pour que la
 * texture se répète sans couture. `[px, py]` : taille des plus gros grumeaux, en pixels ;
 * inégales, elles étirent le grain (fil du bois, métal brossé).
 */
function fractalNoise(w, h, [px, py], octaves) {
  const out = new Float32Array(w * h);
  const x0s = new Int32Array(w);
  const x1s = new Int32Array(w);
  const txs = new Float32Array(w);
  let amplitude = 1;
  for (let o = 0; o < octaves; o++) {
    const gx = Math.max(1, Math.round(w / px));
    const gy = Math.max(1, Math.round(h / py));
    const lattice = Float32Array.from({ length: gx * gy }, Math.random);
    for (let x = 0; x < w; x++) {
      const f = (x / w) * gx;
      x0s[x] = Math.floor(f);
      x1s[x] = (x0s[x] + 1) % gx;
      txs[x] = smoothstep(f - x0s[x]);
    }
    for (let y = 0; y < h; y++) {
      const f = (y / h) * gy;
      const y0 = Math.floor(f);
      const ty = smoothstep(f - y0);
      const row0 = y0 * gx;
      const row1 = ((y0 + 1) % gy) * gx;
      for (let x = 0, i = y * w; x < w; x++, i++) {
        const a = lattice[row0 + x0s[x]];
        const b = lattice[row0 + x1s[x]];
        const c = lattice[row1 + x0s[x]];
        const d = lattice[row1 + x1s[x]];
        const top = a + (b - a) * txs[x];
        const bottom = c + (d - c) * txs[x];
        out[i] += (top + (bottom - top) * ty) * amplitude;
      }
    }
    amplitude /= 2;
    px /= 2;
    py /= 2;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of out) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const span = max - min || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / span;
  return out;
}

/**
 * Module la luminosité par un bruit fractal : `amount` 0,2 la fait varier de ±10 %.
 * `period` (unités, nombre ou [x, y]) : taille des plus gros grumeaux. `area`
 * ([x, y, largeur, hauteur] en unités) limite le grain à une case d'atlas ou à une
 * planche ; sans elle, il couvre tout le canvas.
 */
function grain(ctx, { period, amount, octaves = 3, area = null }) {
  const k = ctx.getTransform().a;
  const [x, y, w, h] = area ? area.map((v) => Math.round(v * k)) : [0, 0, ctx.canvas.width, ctx.canvas.height];
  if (w <= 0 || h <= 0) return;
  const [px, py = px] = [period].flat();
  const noise = fractalNoise(w, h, [px * k, py * k], octaves);
  const image = ctx.getImageData(x, y, w, h);
  const { data } = image;
  for (let i = 0; i < noise.length; i++) {
    const f = 1 + (noise[i] - 0.5) * amount;
    data[i * 4] *= f;
    data[i * 4 + 1] *= f;
    data[i * 4 + 2] *= f;
  }
  ctx.putImageData(image, x, y);
}

/** Tache aux bords flous : plusieurs halos qui se chevauchent, pour un contour irrégulier. */
function stain(ctx, x, y, radius, color, alpha) {
  for (let i = 0; i < 5; i++) {
    const cx = x + rand(-0.5, 0.5) * radius;
    const cy = y + rand(-0.5, 0.5) * radius;
    const r = radius * rand(0.4, 0.8);
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    halo.addColorStop(0, rgba(color, alpha / 2));
    halo.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
}

/** Auréole : tache pâle au bord plus marqué (dégât des eaux, sang séché). */
function ring(ctx, x, y, radius, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rand(0, Math.PI));
  ctx.scale(1, rand(0.7, 1));
  const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  fill.addColorStop(0, rgba(color, alpha * 0.3));
  fill.addColorStop(0.8, rgba(color, alpha * 0.45));
  fill.addColorStop(0.93, rgba(color, alpha));
  fill.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Coulure qui descend de (x, y) en s'amincissant et en s'estompant (infiltration, sang, griffure). */
function drip(ctx, x, y, length, width, color, alpha) {
  const steps = 12;
  const left = [];
  const right = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const half = (width / 2) * (1 - t * 0.5);
    left.push([x - half, y + t * length]);
    right.push([x + half, y + t * length]);
    x += rand(-1, 1) * width * 0.25;
  }
  const fade = ctx.createLinearGradient(0, y, 0, y + length);
  fade.addColorStop(0, rgba(color, alpha));
  fade.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = fade;
  ctx.beginPath();
  [...left, ...right.reverse()].forEach(([px, py]) => ctx.lineTo(px, py));
  ctx.closePath();
  ctx.fill();
}

/** Trait brisé qui part de (x, y) vers `angle` (fissure, veine), avec quelques ramifications. */
function crack(ctx, x, y, length, angle, color, width, branches = 2) {
  const steps = 8;
  const forks = [];
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  for (let i = 0; i < steps; i++) {
    angle += rand(-0.5, 0.5);
    x += (Math.cos(angle) * length) / steps;
    y += (Math.sin(angle) * length) / steps;
    ctx.lineTo(x, y);
    if (forks.length < branches && Math.random() < 0.25) forks.push([x, y, angle + pick([-1, 1]) * rand(0.5, 1)]);
  }
  ctx.stroke();
  forks.forEach(([fx, fy, fa]) => crack(ctx, fx, fy, length * 0.4, fa, color, width * 0.7, 0));
}

/** Éraflure droite. */
function scratch(ctx, x, y, length, angle, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
  ctx.stroke();
}

/** Relief d'un rectangle : chanfrein haut et gauche en `top`, bas et droit en `bottom`. */
function bevel(ctx, x, y, w, h, size, top, bottom) {
  const polygon = (points, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.closePath();
    ctx.fill();
  };
  const [x1, y1, x2, y2] = [x + size, y + size, x + w - size, y + h - size];
  polygon([[x, y + h], [x, y], [x + w, y], [x2, y1], [x1, y1], [x1, y2]], top);
  polygon([[x + w, y], [x + w, y + h], [x, y + h], [x1, y2], [x2, y2], [x2, y1]], bottom);
}

/** Dégradé vertical posé sur une bande : `stops` est une liste de [position 0..1, couleur]. */
function verticalBand(ctx, y0, y1, w, stops) {
  const band = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, color]) => band.addColorStop(at, color));
  ctx.fillStyle = band;
  ctx.fillRect(0, y0, w, y1 - y0);
}

/** Touche ou bouton en relief : ombre portée, face arrondie, reflet sur le haut. */
function button(ctx, x, y, w, h, color) {
  const radius = Math.min(w, h) * 0.2;
  ctx.fillStyle = 'rgba(20, 18, 14, 0.45)';
  ctx.beginPath();
  ctx.roundRect(x + 0.2, y + 0.3, w, h, radius);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.fillRect(x + w * 0.15, y + h * 0.1, w * 0.7, h * 0.15);
}

const sharedTextures = new Map();
/** Texture partagée par tous ceux qui la demandent avec la même clé (couleur, motif). */
function cachedTexture(key, make) {
  if (!sharedTextures.has(key)) sharedTextures.set(key, make());
  return sharedTextures.get(key);
}

// --- Images générées (assets/textures/, leurs prompts dans assets/textures/prompts/) ---

const IMAGE_DIR = new URL('../assets/textures/', import.meta.url);
/** Toiles des tableaux, dans l'ordre des variantes. */
const PAINTINGS = ['tableau-hotel', 'tableau-lac', 'tableau-portrait'];
/** Toutes les images générées, par nom de fichier (`<nom>.webp`). */
const IMAGE_NAMES = [
  ...PAINTINGS,
  'moquette-couloir', 'bordure-moquette', 'moquette-chambre', 'marbre-blanc', 'marbre-noir', 'bois',
  'carrelage', 'beton-sol', 'beton-mur', 'platre', 'damas', 'tapis-passage', 'tole-ondulee', 'linge',
  'porte-chambre', 'porte-service', 'porte-feu', 'ville-nuit',
];
const images = new Map();

/**
 * Charge les images générées. Une image qui ne charge pas fait échouer le démarrage, son
 * nom dans le message : aucun dessin de remplacement ne doit cacher un fichier manquant.
 */
export async function loadImages() {
  const loader = new THREE.ImageLoader();
  await Promise.all(IMAGE_NAMES.map(async (name) => {
    const file = `${name}.webp`;
    try {
      images.set(name, await loader.loadAsync(new URL(file, IMAGE_DIR).href));
    } catch (error) {
      throw new Error(`image « ${name} » illisible (assets/textures/${file})`, { cause: error });
    }
  }));
}

function image(name) {
  const loaded = images.get(name);
  if (!loaded) throw new Error(`image « ${name} » demandée avant loadImages()`);
  return loaded;
}

/**
 * Une image générée, plaquée telle quelle ; `repeat` la répète (plaques étirées), `surface`
 * dit sa matière (voir `canvasTexture`).
 */
const imageTexture = (name, { repeat = null, surface = null } = {}) => cachedTexture(`image|${name}|${repeat}`, () => {
  const texture = new THREE.Texture(image(name));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ANISOTROPY;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  texture.needsUpdate = true;
  if (surface) describe(texture, image(name), surface);
  return texture;
});

/** Dessine l'image `name` entière sur [x, y, w, h], en unités. */
function paint(ctx, name, x, y, w, h) {
  ctx.drawImage(image(name), x, y, w, h);
}

/**
 * Dessine sur [x, y, w, h] un morceau de l'image `name` pris au hasard, à l'échelle où l'image
 * entière couvrirait `span` unités de large : chaque dalle, lame ou carreau a sa propre matière.
 */
function cutout(ctx, name, x, y, w, h, span) {
  const source = image(name);
  const scale = source.width / span;
  const sw = Math.min(w * scale, source.width);
  const sh = Math.min(h * scale, source.height);
  ctx.drawImage(source, rand(0, source.width - sw), rand(0, source.height - sh), sw, sh, x, y, w, h);
}

/**
 * Ramène la couleur moyenne de la zone [x, y, w, h] (unités) à `color`, en la multipliant :
 * l'image donne la matière, la teinte reste celle sur laquelle l'éclairage du jeu est réglé.
 * Les images générées sont toutes plus claires que leur surface ; une zone plus sombre que
 * `color` le reste.
 */
function matchColor(ctx, [x, y, w, h], color) {
  const k = ctx.getTransform().a;
  const { data } = ctx.getImageData(Math.round(x * k), Math.round(y * k), Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    sum[0] += data[i];
    sum[1] += data[i + 1];
    sum[2] += data[i + 2];
  }
  const count = data.length / 4;
  const hex = new THREE.Color(color).getHex();
  const target = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  const factor = target.map((t, c) => Math.round(255 * Math.min(1, t / Math.max(1, sum[c] / count))));
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgb(${factor.join(', ')})`;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// --- Personnages -------------------------------------------------------------------

/** Peau : marbrures ; celle des monstres (`dead`) est veinée et couverte d'ecchymoses. */
export const skinTexture = (color, dead) => cachedTexture(`skin|${color}|${dead}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 10, amount: 0.16 });
  if (dead) {
    for (let i = 0; i < 4; i++) stain(ctx, rand(0, w), rand(0, h), rand(3, 6), BRUISE, 0.4);
    for (let i = 0; i < 7; i++) crack(ctx, rand(0, w), rand(0, h), rand(6, 14), rand(0, Math.PI * 2), 'rgba(55, 35, 70, 0.5)', 0.35);
    stain(ctx, rand(4, w - 4), rand(4, h - 4), 2.5, BLOOD, 0.8);
  }
  grain(ctx, { period: 1.5, amount: 0.1, octaves: 2 });
}, { surface: { finish: 'satin', relief: 0.5 } }));

/** Tissu : trame, plis, couture ; celui des monstres est taché, ensanglanté et troué. */
export const clothTexture = (color, dirty) => cachedTexture(`cloth|${color}|${dirty}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, w, h);
  // Plis : bandes d'ombre verticales aux bords flous.
  for (let i = 0; i < 4; i++) {
    const x = rand(0, w);
    const half = rand(1.5, 4);
    const fold = ctx.createLinearGradient(x - half, 0, x + half, 0);
    fold.addColorStop(0, 'rgba(0, 0, 0, 0)');
    fold.addColorStop(0.5, 'rgba(0, 0, 0, 0.18)');
    fold.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = fold;
    ctx.fillRect(x - half, 0, half * 2, h);
  }
  // Trame : grain étiré dans les deux sens (des lignes régulières moireraient).
  grain(ctx, { period: [0.35, 2.5], amount: 0.2, octaves: 1 });
  grain(ctx, { period: [2.5, 0.35], amount: 0.2, octaves: 1 });
  // Couture : pli sombre et points de piqûre.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(0, 0, 0.8, h);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 0.25;
  ctx.setLineDash([0.8, 0.7]);
  ctx.beginPath();
  ctx.moveTo(1.4, 0);
  ctx.lineTo(1.4, h);
  ctx.stroke();
  ctx.setLineDash([]);
  if (dirty) {
    for (let i = 0; i < 5; i++) stain(ctx, rand(0, w), rand(0, h), rand(3, 6), [40, 18, 10], 0.55);
    for (let i = 0; i < 3; i++) drip(ctx, rand(2, w - 2), rand(0, h / 2), rand(6, 14), rand(0.8, 1.6), BLOOD, 0.7);
    for (let i = 0; i < 3; i++) stain(ctx, rand(0, w), rand(0, h), rand(1, 1.8), [5, 5, 5], 0.95);
  }
}, { surface: { finish: 'matte', relief: 0.6 } }));

// --- Sols et plafonds : une texture par case de la carte (PX unités, 2 m) ----------------

const PX = 32;
/**
 * Pixels par unité des textures de sol (1 024 pour une case, 512 par mètre) et de plafond,
 * vu de plus loin. Elles sont partagées par tous les étages : SURFACE_VARIANTS par revêtement.
 */
const FLOOR_DETAIL = 32;
const CEILING_DETAIL = 16;
/**
 * Variantes de chaque revêtement de sol ou de plafond : même matière, taches et usure
 * différentes. Chaque case en tire une au hasard (world.js), rien ne s'y voit répété.
 */
export const SURFACE_VARIANTS = 3;

/**
 * Revêtements de sol, une case de PX unités chacun : ils se raccordent d'une case à l'autre
 * (images sans couture, joints et lames alignés sur les bords de la case). `surface` : la
 * matière du revêtement (voir `canvasTexture`), `draw` : son dessin.
 */
const FLOORINGS = {
  /** Moquette de couloir d'hôtel : bordeaux à médaillons dorés ; sa frise longe les murs (`carpetBorderTexture`). */
  corridor: { surface: { finish: 'matte', relief: 0.9 }, draw(ctx) {
    paint(ctx, 'moquette-couloir', 0, 0, PX, PX);
    matchColor(ctx, [0, 0, PX, PX], '#4e1f1c');
  } },
  /** Moquette de chambre, beige chiné, élimée au passage. */
  room: { surface: { finish: 'matte', relief: 0.9 }, draw(ctx) {
    paint(ctx, 'moquette-chambre', 0, 0, PX, PX);
    matchColor(ctx, [0, 0, PX, PX], '#6e604c');
    for (let i = 0; i < 4; i++) scratch(ctx, rand(2, PX - 8), rand(2, PX - 2), rand(2, 6), rand(-0.3, 0.3), 'rgba(90, 78, 61, 0.45)', 0.6);
  } },
  /** Grandes dalles de marbre en damier, noir et blanc, du hall : polies, seuls les joints sont en creux. */
  marble: { surface: { finish: 'polished', relief: 0.05 }, draw(ctx) {
    for (const [tx, ty] of [[0, 0], [16, 0], [0, 16], [16, 16]]) {
      const dark = (tx / 16 + ty / 16) % 2 === 1;
      cutout(ctx, dark ? 'marbre-noir' : 'marbre-blanc', tx, ty, 16, 16, 24);
      matchColor(ctx, [tx, ty, 16, 16], dark ? '#2a2b2e' : '#b7b1a3');
      // Joints : ombre sur deux côtés, lisière claire sur les deux autres.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(tx, ty, 16, 0.35);
      ctx.fillRect(tx, ty, 0.35, 16);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(tx, ty + 15.7, 16, 0.3);
      ctx.fillRect(tx + 15.7, ty, 0.3, 16);
    }
  } },
  /** Parquet à l'anglaise du restaurant : lames de teintes inégales, fil du bois, joints. */
  parquet: { surface: { finish: 'varnished', relief: 0.5 }, draw(ctx) {
    for (let row = 0; row < PX; row += 2) {
      // Les lames se décalent d'un rang à l'autre ; tous les trois rangs, le motif revient.
      const offset = ((row / 2) % 3) * 4;
      for (let col = -offset; col < PX; col += 12) {
        const left = Math.max(0, col);
        const width = Math.min(col + 12, PX) - left;
        cutout(ctx, 'bois', left, row, width, 2, 40);
        matchColor(ctx, [left, row, width, 2], css(0x6b4a2e, rand(0.85, 1.12)));
        ctx.fillStyle = 'rgba(30, 18, 8, 0.7)';
        ctx.fillRect(left, row, 0.2, 2);
      }
      ctx.fillStyle = 'rgba(40, 26, 14, 0.8)';
      ctx.fillRect(0, row, PX, 0.15);
    }
  } },
  /** Carrelage blanc à joints gris (lingerie, local technique). */
  tile: { surface: { finish: 'polished', relief: 0.45 }, draw(ctx) {
    ctx.fillStyle = '#8f9493';
    ctx.fillRect(0, 0, PX, PX);
    for (let i = 0; i < PX; i += 8) {
      for (let j = 0; j < PX; j += 8) {
        cutout(ctx, 'carrelage', i + 0.4, j + 0.4, 7.2, 7.2, 24);
        matchColor(ctx, [i + 0.4, j + 0.4, 7.2, 7.2], css(0xb9bdb9, rand(0.9, 1.04)));
        bevel(ctx, i + 0.4, j + 0.4, 7.2, 7.2, 0.4, 'rgba(255, 255, 255, 0.2)', 'rgba(0, 0, 0, 0.12)');
      }
    }
    for (let i = 0; i < 2; i++) stain(ctx, rand(4, PX - 4), rand(4, PX - 4), rand(1.5, 4), [80, 70, 50], 0.3);
  } },
  /** Béton du parking et de l'escalier : ragréage taché d'huile, parfois fissuré. */
  concrete: { surface: { finish: 'matte', relief: 0.7 }, draw(ctx) {
    paint(ctx, 'beton-sol', 0, 0, PX, PX);
    matchColor(ctx, [0, 0, PX, PX], '#4b4c4d');
    if (Math.random() < 0.3) stain(ctx, rand(8, PX - 8), rand(8, PX - 8), rand(4, 7), [15, 15, 18], 0.45);
    if (Math.random() < 0.4) crack(ctx, rand(6, PX - 6), rand(4, 10), rand(10, 18), Math.PI / 2 + rand(-0.4, 0.4), 'rgba(30, 30, 30, 0.5)', 0.3);
  } },
};

/** Sol d'une case de revêtement `style` (clé de FLOORINGS), variante `variant` (< SURFACE_VARIANTS). */
export const floorTexture = (style, variant) => cachedTexture(`floor|${style}|${variant}`, () => canvasTexture(PX, PX, (ctx) => {
  FLOORINGS[style].draw(ctx);
  // Usure et taches, loin des bords de la case pour ne pas y couper.
  if (Math.random() < 0.5) stain(ctx, rand(8, 24), rand(8, 24), rand(3, 6), [20, 10, 6], 0.35);
}, { detail: FLOOR_DETAIL, surface: FLOORINGS[style].surface }));

/**
 * Frise de la moquette des couloirs, posée le long des murs (world.js) : se répète sur sa
 * longueur, trois fois plus longue que large.
 */
export const carpetBorderTexture = () => cachedTexture('carpetBorder', () => canvasTexture(PX, PX / 3, (ctx, w, h) => {
  paint(ctx, 'bordure-moquette', 0, 0, w, h);
  matchColor(ctx, [0, 0, w, h], '#4a1d1a');
}, { detail: FLOOR_DETAIL, repeat: [1, 1], surface: FLOORINGS.corridor.surface }));

/** Matière des plafonds, par style. */
const CEILING_SURFACES = {
  plaster: { finish: 'matte', relief: 0.5 },
  concrete: { finish: 'matte', relief: 0.7 },
};

/** Plafond d'une case : plâtre taché et fissuré (`plaster`), dalle de béton (`concrete`). */
export const ceilingTexture = (style, variant) => cachedTexture(`ceiling|${style}|${variant}`, () => canvasTexture(PX, PX, (ctx, w, h) => {
  if (style === 'concrete') {
    paint(ctx, 'beton-mur', 0, 0, w, h);
    matchColor(ctx, [0, 0, w, h], '#3c3d3f');
    // Joint entre deux dalles : un creux d'ombre aux bords adoucis.
    const joint = ctx.createLinearGradient(0, 0, 3, 0);
    joint.addColorStop(0, '#2a2b2d');
    joint.addColorStop(0.6, '#232426');
    joint.addColorStop(1, 'rgba(42, 43, 45, 0)');
    ctx.fillStyle = joint;
    ctx.fillRect(0, 0, 3, h);
    return;
  }
  paint(ctx, 'platre', 0, 0, w, h);
  matchColor(ctx, [0, 0, w, h], '#8d877b');
  if (Math.random() < 0.4) {
    const [sx, sy] = [rand(8, 24), rand(8, 24)];
    stain(ctx, sx, sy, rand(5, 8), [110, 80, 40], 0.18);
    ring(ctx, sx, sy, rand(4, 6), [110, 80, 40], 0.3);
  }
  if (Math.random() < 0.3) crack(ctx, rand(6, 26), rand(4, 10), rand(10, 18), Math.PI / 2 + rand(-0.6, 0.6), 'rgba(50, 45, 40, 0.5)', 0.4);
}, { detail: CEILING_DETAIL, surface: CEILING_SURFACES[style] }));

// --- Murs : un pan de 2 m de large (64 unités) sur toute la hauteur (96) -----------------

/** Pixels par unité des murs : 256 par mètre. */
const WALL_DETAIL = 8;

/**
 * Papier peint d'hôtel : damas au-dessus d'une cimaise, lambris de bois dessous, plinthe.
 * Chaque appel tire ses propres coulures et son propre morceau de bois : les murs en piochent
 * plusieurs pour éviter la répétition. `color` : teinte moyenne du papier, propre à l'étage.
 */
export const wallpaperTexture = (color) => canvasTexture(64, 96, (ctx, w, h) => {
  const rail = 58;
  // Le damas se répète tous les mètres, sans couture d'un pan à l'autre.
  for (const x of [0, w / 2]) for (const y of [0, w / 2]) paint(ctx, 'damas', x, y, w / 2, w / 2);
  matchColor(ctx, [0, 0, w, rail], color);
  // Le papier se salit sous le plafond.
  verticalBand(ctx, 0, 8, w, [[0, rgba(GRIME, 0.25)], [1, rgba(GRIME, 0)]]);
  // Lambris : bois sombre, panneaux en relief.
  cutout(ctx, 'bois', 0, rail, w, h - rail, 80);
  matchColor(ctx, [0, rail, w, h - rail], '#3b2618');
  for (let x = 2; x < w; x += 16) {
    const [py, ph] = [rail + 6, h - rail - 14];
    ctx.strokeStyle = 'rgba(20, 12, 6, 0.6)';
    ctx.lineWidth = 0.4;
    ctx.strokeRect(x, py, 12, ph);
    bevel(ctx, x + 0.2, py + 0.2, 11.6, ph - 0.4, 1.2, 'rgba(255, 210, 160, 0.12)', 'rgba(0, 0, 0, 0.35)');
    ctx.fillStyle = 'rgba(255, 190, 130, 0.05)';
    ctx.fillRect(x + 1.4, py + 1.4, 9.2, ph - 2.8);
  }
  // Infiltrations discrètes : la même texture habille des dizaines de murs, rien ne doit s'y repérer.
  for (let i = 0; i < 2; i++) {
    const x = rand(0, w);
    for (let d = 0; d < 3; d++) drip(ctx, x + rand(-4, 4), rand(0, 6), rand(10, 30), rand(0.6, 1.4), [40, 30, 15], 0.22);
  }
  // Cimaise : moulure éclairée par le haut, qui jette son ombre sur le lambris.
  verticalBand(ctx, rail + 1, rail + 3.5, w, [[0, 'rgba(0, 0, 0, 0.35)'], [1, 'rgba(0, 0, 0, 0)']]);
  verticalBand(ctx, rail - 2, rail + 1, w, [[0, '#7a5636'], [0.35, '#5c3e27'], [1, '#33210f']]);
  // Plinthe, éraflée par les chariots.
  verticalBand(ctx, h - 5, h, w, [[0, '#3a2618'], [0.12, '#24170d'], [1, '#120b06']]);
  for (let i = 0; i < 4; i++) scratch(ctx, rand(0, w), rand(h - 4, h - 1), rand(2, 6), rand(-0.1, 0.1), 'rgba(120, 95, 70, 0.25)', 0.3);
}, { detail: WALL_DETAIL, surface: { finish: 'matte', relief: 0.3 } });

/** Béton banché du parking (l'image couvre 2 m sur 2 m), bande jaune et noire au pied. */
export const concreteWallTexture = () => canvasTexture(64, 96, (ctx, w, h) => {
  paint(ctx, 'beton-mur', 0, 0, w, w);
  paint(ctx, 'beton-mur', 0, w, w, w);
  matchColor(ctx, [0, 0, w, h], '#5a5b5c');
  // Trous des tiges d'entretoise, alignés sur les banches.
  for (let y = 12; y < h; y += 24) {
    for (const x of [16, 48]) {
      ctx.fillStyle = 'rgba(20, 20, 20, 0.55)';
      ctx.beginPath();
      ctx.arc(x, y, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = rand(0, w);
    for (let d = 0; d < 2; d++) drip(ctx, x + rand(-3, 3), rand(0, 20), rand(20, 60), rand(0.8, 2), [30, 30, 25], 0.35);
  }
  for (let x = -16; x < w; x += 12) {
    ctx.fillStyle = '#c9a51e';
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + 6, h);
    ctx.lineTo(x + 16, h - 10);
    ctx.lineTo(x + 10, h - 10);
    ctx.fill();
  }
  for (let i = 0; i < 6; i++) scratch(ctx, rand(0, w), rand(h - 10, h - 1), rand(2, 6), rand(-0.3, 0.3), 'rgba(30, 30, 30, 0.35)', 0.35);
  verticalBand(ctx, h - 11, h - 10, w, [[0, 'rgba(0, 0, 0, 0)'], [1, 'rgba(0, 0, 0, 0.3)']]);
}, { detail: WALL_DETAIL, surface: { finish: 'matte', relief: 0.8 } });

/** Peinture de cage d'escalier sur plâtre : vert bouteille en bas, crème en haut, filet rouge. */
export const stairwellTexture = () => cachedTexture('stairwell', () => canvasTexture(64, 96, (ctx, w, h) => {
  paint(ctx, 'platre', 0, 0, w, w);
  paint(ctx, 'platre', 0, w, w, w);
  matchColor(ctx, [0, 0, w, 50], '#9b9682');
  matchColor(ctx, [0, 52, w, h - 52], '#2e4a3a');
  ctx.fillStyle = '#7a1e1e';
  ctx.fillRect(0, 50, w, 2);
  for (let i = 0; i < 3; i++) drip(ctx, rand(0, w), rand(0, 40), rand(20, 50), rand(0.8, 1.8), [40, 35, 20], 0.3);
  // Le vert s'use là où frottent les épaules et les semelles.
  for (let i = 0; i < 6; i++) scratch(ctx, rand(0, w), rand(56, h - 2), rand(2, 8), rand(-0.2, 0.2), 'rgba(160, 170, 150, 0.15)', 0.4);
  verticalBand(ctx, h - 8, h, w, [[0, rgba(GRIME, 0)], [1, rgba(GRIME, 0.35)]]);
}, { detail: WALL_DETAIL, repeat: [1, 1], surface: { finish: 'satin', relief: 0.4 } }));

/** Marches de béton à nez de marche clair, creusées au milieu par les pas. */
export const stepTexture = () => cachedTexture('step', () => canvasTexture(32, 32, (ctx, w, h) => {
  cutout(ctx, 'beton-mur', 0, 0, w, h, 64);
  matchColor(ctx, [0, 0, w, h], '#5b5a56');
  stain(ctx, w / 2, 10, 9, [120, 118, 110], 0.12);
  verticalBand(ctx, 0, 3, w, [[0, '#9a988e'], [0.6, '#8c8a80'], [1, '#6e6c64']]);
}, { detail: 16, surface: { finish: 'matte', relief: 0.7 } }));

// --- Bois, métal, tissus -------------------------------------------------------------

/** Bois verni des meubles faits maison, teinté `color` ; chaque teinte a son propre morceau de bois. */
export const woodTexture = (color) => cachedTexture(`wood|${color}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  cutout(ctx, 'bois', 0, 0, w, h, 48);
  matchColor(ctx, [0, 0, w, h], css(color));
}, { detail: 16, surface: { finish: 'varnished', relief: 0.5 } }));

/**
 * Image et finition de chaque porte : acajou verni (chambre), acier gris peint (service),
 * rouge à barre anti-panique (coupe-feu). Leurs moulures prennent du relief.
 */
const DOORS = {
  room: { image: 'porte-chambre', finish: 'varnished' },
  service: { image: 'porte-service', finish: 'satin' },
  fire: { image: 'porte-feu', finish: 'satin' },
};

/** Face d'une porte de type `kind` (clé de DOORS). */
export const doorTexture = (kind) => {
  const door = DOORS[kind];
  if (!door) throw new Error(`porte de type « ${kind} » inconnue`);
  return imageTexture(door.image, { surface: { finish: door.finish, relief: 0.4, clamp: true } });
};

/** Inox brossé des portes d'ascenseur : fines stries horizontales et traces de doigts. */
export const brushedTexture = () => cachedTexture('brushed', () => canvasTexture(32, 128, (ctx, w, h) => {
  ctx.fillStyle = '#8c939c';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: [40, 0.4], amount: 0.22 });
  for (let i = 0; i < 5; i++) stain(ctx, rand(4, w - 4), rand(h * 0.35, h * 0.6), rand(1.5, 3), [60, 60, 60], 0.14);
}, { surface: { finish: 'steel', relief: 0.3, clamp: true } }));

/** Tôle emboutie de la cabine d'ascenseur : fentes en quinconce. */
export const metalTexture = () => cachedTexture('metal', () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = '#6d727a';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 8, amount: 0.15 });
  for (let y = 2; y < h; y += 6) {
    for (let x = (y % 12 === 2 ? 0 : 3); x < w; x += 6) {
      ctx.fillStyle = '#5a5e66';
      ctx.fillRect(x, y, 3, 1);
      bevel(ctx, x, y, 3, 1, 0.3, 'rgba(0, 0, 0, 0.4)', 'rgba(255, 255, 255, 0.2)');
    }
  }
  grain(ctx, { period: 1, amount: 0.08, octaves: 2 });
}, { repeat: [2, 1], surface: { finish: 'steel', relief: 0.6 } }));

/** Tôle ondulée du rideau métallique, lames horizontales, rouille. */
export const corrugatedTexture = () => imageTexture('tole-ondulee', { repeat: [3, 1], surface: { finish: 'steel', relief: 1 } });

/** Diffuseur de néon à grille : multiplié par la couleur (allumée ou éteinte) du tube. */
export const neonTexture = () => cachedTexture('neon', () => canvasTexture(24, 10, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#9a9a9a';
  for (let x = 0; x < w; x += 4) ctx.fillRect(x - 0.3, 0, 0.6, h);
  ctx.fillRect(0, h / 2 - 0.3, w, 0.6);
  ctx.strokeStyle = '#5a5a5a';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(0.4, 0.4, w - 0.8, h - 0.8);
}));

/** Halo d'une ampoule : lumière diffusée par l'air, plus vive au centre, multipliée par sa couleur. */
export const haloTexture = () => cachedTexture('halo', () => canvasTexture(16, 16, (ctx, w, h) => {
  const glow = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.15, 'rgba(255, 255, 255, 0.55)');
  glow.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
}, { detail: 8 }));

/** Abat-jour d'applique en tissu plissé, multiplié par la couleur de l'ampoule. */
export const shadeTexture = () => cachedTexture('shade', () => canvasTexture(16, 16, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  // Cinq plis : l'abat-jour fait le tour, le dernier rejoint le premier.
  const pleat = w / 5;
  for (let x = 0; x < w; x += pleat) {
    const fold = ctx.createLinearGradient(x, 0, x + pleat, 0);
    fold.addColorStop(0, '#ffffff');
    fold.addColorStop(0.7, '#ebe5da');
    fold.addColorStop(0.9, '#d8d0c0');
    fold.addColorStop(1, '#ffffff');
    ctx.fillStyle = fold;
    ctx.fillRect(x, 0, pleat, h);
  }
  grain(ctx, { period: [0.4, 2], amount: 0.06, octaves: 1 });
}));

/** Clavier beige, touches en relief, barre d'espace. */
export const keyboardTexture = () => cachedTexture('keyboard', () => canvasTexture(48, 16, (ctx, w, h) => {
  verticalBand(ctx, 0, h, w, [[0, '#b0a996'], [1, '#9b9482']]);
  for (let row = 0; row < 4; row++) {
    for (let x = 2; x < w - 2; x += 3) {
      if (row < 3 || x < 14 || x > 32) button(ctx, x, 2 + row * 3, 2.2, 2.2, '#d6cfbd');
    }
  }
  button(ctx, 15, 11, 16, 2.2, '#d6cfbd');
  stain(ctx, rand(10, w - 10), rand(4, h - 4), 6, [120, 100, 40], 0.15);
  grain(ctx, { period: 1, amount: 0.08, octaves: 2 });
}));

/** Draps et serviettes pliés, en piles. */
export const linenTexture = () => imageTexture('linge', { surface: { finish: 'matte', relief: 0.6, clamp: true } });

// --- Plaques, panneaux, papiers ---------------------------------------------------------
// Les textures de texte se dessinent déjà à leur taille réelle (`detail: 1`).

/** Plaque de laiton ovale, numéro gravé (porte de chambre, étiquette de clé). */
export const brassNumberTexture = (number) => cachedTexture(`brass|${number}`, () => canvasTexture(64, 32, (ctx, w, h) => {
  ctx.fillStyle = '#1a120a';
  ctx.fillRect(0, 0, w, h);
  const brass = ctx.createLinearGradient(0, 0, w, h);
  brass.addColorStop(0, '#d2ab4c');
  brass.addColorStop(0.5, '#b8913a');
  brass.addColorStop(1, '#8a6a26');
  ctx.fillStyle = brass;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w / 2 - 1, h / 2 - 1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e6c56a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w / 2 - 4, h / 2 - 4, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#2a1a08';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(number, w / 2, 23);
}, { detail: 1, surface: { finish: 'brass', relief: 0.5, clamp: true } }));

/** Étiquette rouge d'une clé, son numéro au feutre. */
export const keyTagTexture = (number) => cachedTexture(`tag|${number}`, () => canvasTexture(64, 32, (ctx, w, h) => {
  ctx.fillStyle = '#9e2620';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f2ece0';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(number, w / 2, 24);
}, { detail: 1 }));

/** Panneau de direction en laiton (« 301 · 310 », « LINGERIE »…). */
export const signTexture = (text) => cachedTexture(`sign|${text}`, () => canvasTexture(256, 64, (ctx, w, h) => {
  ctx.fillStyle = '#1d140c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#a8843a';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = '#d8b660';
  ctx.font = `bold ${text.length > 12 ? 24 : 30}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText(text, w / 2, 43);
}, { detail: 1 }));

/** Enseigne de la réception, lettres dorées sur bois sombre. */
export const hotelSignTexture = () => cachedTexture('hotelSign', () => canvasTexture(512, 128, (ctx, w, h) => {
  ctx.fillStyle = '#20140c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#a8843a';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = '#e0bf6a';
  ctx.textAlign = 'center';
  ctx.font = 'bold 40px Georgia, serif';
  ctx.fillText('HÔTEL BEAUSÉJOUR', w / 2, 70);
  ctx.font = '22px Georgia, serif';
  ctx.fillText('★ ★ ★   depuis 1952   ★ ★ ★', w / 2, 108);
}, { detail: 1 }));

/** Bloc de secours vert « SORTIE », lumineux. */
export const exitSignTexture = () => cachedTexture('exit', () => canvasTexture(128, 48, (ctx, w, h) => {
  ctx.fillStyle = '#0d5a26';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e8ffe8';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('SORTIE', 46, 32);
  // Petit bonhomme qui court vers la porte.
  ctx.beginPath();
  ctx.arc(21, 13, 3, 0, Math.PI * 2);
  ctx.fill();
  for (const [x, y, rw, rh] of [[16, 17, 8, 12], [10, 20, 6, 3], [24, 18, 7, 3], [14, 29, 4, 10], [22, 29, 4, 7], [26, 34, 5, 3]]) {
    ctx.beginPath();
    ctx.roundRect(x, y, rw, rh, 1.2);
    ctx.fill();
  }
}, { detail: 2 }));

/** Numéro d'étage peint au pochoir sur le mur de la cage d'escalier, la peinture écaillée. */
export const stencilTexture = (text) => cachedTexture(`stencil|${text}`, () => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(232, 226, 205, 0.9)';
  ctx.font = 'bold 96px Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, w / 2, 100);
  // Écaillures : la peinture s'efface par plaques floues.
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 30; i++) stain(ctx, rand(0, w), rand(0, h), rand(2, 5), [0, 0, 0], 0.8);
  ctx.globalCompositeOperation = 'source-over';
}, { detail: 1 }));

/** Panneau « ASCENSEUR », flèches de montée et de descente. */
export const liftSignTexture = () => cachedTexture('liftSign', () => canvasTexture(128, 64, (ctx, w, h) => {
  ctx.fillStyle = '#1d140c';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d8b660';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('ASCENSEUR', w / 2, 22);
  ctx.beginPath();
  ctx.moveTo(w / 2 - 22, 46); ctx.lineTo(w / 2 - 12, 34); ctx.lineTo(w / 2 - 2, 46); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w / 2 + 2, 34); ctx.lineTo(w / 2 + 12, 46); ctx.lineTo(w / 2 + 22, 34); ctx.fill();
}, { detail: 1 }));

/** Feuille scotchée « HORS SERVICE » ; son petit texte indique où est le disjoncteur. */
export const outOfOrderTexture = () => cachedTexture('outOfOrder', () => canvasTexture(128, 96, (ctx, w, h) => {
  ctx.fillStyle = '#efeadc';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#b01010';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('HORS', w / 2, 30);
  ctx.fillText('SERVICE', w / 2, 54);
  ctx.fillStyle = '#333';
  ctx.font = '11px sans-serif';
  ctx.fillText('Disjoncteur : local', w / 2, 74);
  ctx.fillText('technique, 5e étage', w / 2, 88);
  ctx.fillStyle = 'rgba(220, 220, 180, 0.6)';
  ctx.fillRect(4, 0, 24, 6);
  ctx.fillRect(w - 28, 0, 24, 6);
}, { detail: 1 }));

/** Feuille manuscrite, quelques lignes à l'encre. */
export const paperTexture = (lines, { ink = '#1d2a6a', paper = '#ebe5d5', size = 18 } = {}) => canvasTexture(256, 256, (ctx, w, h) => {
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 6, amount: 0.06, octaves: 2 });
  ctx.fillStyle = ink;
  ctx.font = `${size}px "Comic Sans MS", cursive`;
  wrapLines(ctx, lines, 14, 34, size * 1.4);
}, { detail: 1 });

export const postitTexture = (lines) => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.fillStyle = '#f5e663';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2a2a2a';
  ctx.font = 'bold 16px "Comic Sans MS", cursive';
  wrapLines(ctx, lines, 8, 28, 24);
}, { detail: 1 });

/** Registre de la réception ouvert : colonnes, noms griffonnés. */
export const ledgerTexture = () => cachedTexture('ledger', () => canvasTexture(128, 64, (ctx, w, h) => {
  ctx.fillStyle = '#e9e2cc';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 8, amount: 0.08, octaves: 2 });
  // Pli de la reliure : ombre de part et d'autre du dos.
  const spine = ctx.createLinearGradient(w / 2 - 6, 0, w / 2 + 6, 0);
  spine.addColorStop(0, 'rgba(90, 70, 40, 0)');
  spine.addColorStop(0.5, 'rgba(90, 70, 40, 0.5)');
  spine.addColorStop(1, 'rgba(90, 70, 40, 0)');
  ctx.fillStyle = spine;
  ctx.fillRect(w / 2 - 6, 0, 12, h);
  ctx.fillStyle = '#6a5a3a';
  ctx.fillRect(w / 2 - 0.4, 0, 0.8, h);
  // Lignes écrites à la main : un trait qui ondule, de longueur inégale.
  ctx.strokeStyle = 'rgba(40, 60, 140, 0.6)';
  ctx.lineWidth = 0.6;
  ctx.lineCap = 'round';
  for (let y = 8; y < h - 4; y += 5) {
    for (const x0 of [6, w / 2 + 6]) {
      const length = rand(20, 50);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      for (let x = x0; x <= x0 + length; x += 0.8) ctx.lineTo(x, y + rand(-0.5, 0.5));
      ctx.stroke();
    }
  }
}, { detail: 2 }));

/** Tache sombre au sol (sang séché, café, autre chose), aux bords déchiquetés. */
export const stainTexture = () => cachedTexture(`stain|${Math.floor(Math.random() * 3)}`, () => canvasTexture(64, 64, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) stain(ctx, w / 2 + rand(-12, 12), h / 2 + rand(-12, 12), rand(5, 12), DRIED_BLOOD, 0.55);
  ring(ctx, w / 2 + rand(-3, 3), h / 2 + rand(-3, 3), rand(10, 14), [50, 4, 4], 0.25);
  // Traînées qui partent du centre dans tous les sens, et gouttes projetées autour.
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rand(0, Math.PI * 2));
    drip(ctx, rand(-3, 3), rand(0, 5), rand(8, 20), rand(1, 2.5), [50, 4, 4], 0.6);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(50, 4, 4, 0.7)';
  for (let i = 0; i < 8; i++) {
    const angle = rand(0, Math.PI * 2);
    const distance = rand(15, 26);
    ctx.beginPath();
    ctx.arc(w / 2 + Math.cos(angle) * distance, h / 2 + Math.sin(angle) * distance, rand(0.5, 1.4), 0, Math.PI * 2);
    ctx.fill();
  }
}));

/** Griffures sur un mur : quatre traînées parallèles, sillon sombre et bord arraché clair. */
export const scratchesTexture = () => cachedTexture('scratches', () => canvasTexture(64, 64, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  for (let k = 0; k < 4; k++) drip(ctx, 18 + k * 7, 6, 50, 2.2, [20, 8, 6], 0.85);
  for (let k = 0; k < 4; k++) drip(ctx, 19.5 + k * 7, 8, 44, 0.8, [120, 100, 80], 0.5);
}));

/** Marbre blanc veiné des colonnes du hall. */
export const marbleTexture = () => cachedTexture('marble', () => canvasTexture(32, 64, (ctx, w, h) => {
  cutout(ctx, 'marbre-blanc', 0, 0, w, h, 64);
  matchColor(ctx, [0, 0, w, h], '#c9c3b5');
}, { detail: 16, surface: { finish: 'polished' } }));

/** Tapis de passage : rouge sombre à médaillons, bordures sur les côtés, motif répété le long. */
export const runnerTexture = () => imageTexture('tapis-passage', { repeat: [1, 1], surface: { finish: 'matte', relief: 0.9 } });

/** Ruban de chantier rouge et blanc. */
export const tapeTexture = () => cachedTexture('tape', () => canvasTexture(64, 8, (ctx, w, h) => {
  // Fond blanc peint : laissé transparent, il ressortait noir sur le ruban opaque.
  ctx.fillStyle = '#ece8e0';
  ctx.fillRect(0, 0, w, h);
  for (let x = -8; x < w; x += 16) {
    ctx.fillStyle = '#c41a14';
    ctx.beginPath();
    ctx.moveTo(x, h); ctx.lineTo(x + 8, 0); ctx.lineTo(x + 16, 0); ctx.lineTo(x + 8, h); ctx.fill();
  }
}, { repeat: [3, 1] }));

/** Marquage au sol du parking : places, numéros, flèche vers la sortie, peinture usée. */
export const parkingMarksTexture = () => cachedTexture('parkingMarks', () => canvasTexture(256, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(220, 210, 160, 0.75)';
  for (let x = 4; x < w; x += 42) ctx.fillRect(x, 0, 3, 46);
  for (let x = 4; x < w; x += 42) ctx.fillRect(x, h - 46, 3, 46);
  ctx.font = 'bold 12px sans-serif';
  for (let i = 0; i < 6; i++) ctx.fillText(String(12 + i), 18 + i * 42, 40);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 60; i++) stain(ctx, rand(0, w), rand(0, h), rand(1, 4), [0, 0, 0], 0.6);
  ctx.globalCompositeOperation = 'source-over';
}, { detail: 2 }));

/** Tableau du hall et des chambres : une des toiles de PAINTINGS, à tour de rôle. */
export const paintingTexture = (variant) => imageTexture(PAINTINGS[variant % PAINTINGS.length]);

/**
 * Tain de miroir terni : verre sombre, reflets en biais, piqûres aux coins. Selon `variant` :
 * intact, fêlé en étoile, barré d'un message au rouge à lèvres, ou marqué de traces de mains.
 */
export const mirrorTexture = (variant) => cachedTexture(`mirror|${variant % 4}`, () => canvasTexture(48, 88, (ctx, w, h) => {
  const glass = ctx.createLinearGradient(0, 0, w, h);
  glass.addColorStop(0, '#56636b');
  glass.addColorStop(0.5, '#2c353b');
  glass.addColorStop(1, '#454f56');
  ctx.fillStyle = glass;
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 10, amount: 0.12, octaves: 2 });
  // Reflets : deux bandes claires en biais.
  ctx.fillStyle = 'rgba(220, 235, 245, 0.16)';
  for (const [x0, width] of [[6, 7], [18, 3]]) {
    ctx.beginPath();
    ctx.moveTo(x0, 0); ctx.lineTo(x0 + width, 0); ctx.lineTo(x0 + width + 30, h); ctx.lineTo(x0 + 30, h);
    ctx.fill();
  }
  // Piqûres du tain dans les coins.
  for (const [x, y] of [[2, 2], [w - 3, 3], [3, h - 3], [w - 2, h - 2]]) stain(ctx, x, y, 5, [25, 22, 18], 0.6);
  switch (variant % 4) {
    case 1: {
      const [cx, cy] = [w * 0.6, h * 0.35];
      for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * Math.PI * 2 + rand(-0.2, 0.2);
        scratch(ctx, cx, cy, rand(10, 40), angle, 'rgba(230, 240, 245, 0.6)', 0.35);
      }
      ctx.strokeStyle = 'rgba(230, 240, 245, 0.45)';
      ctx.lineWidth = 0.3;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 2:
    {
      const words = ['ILS', 'ENTENDENT', 'TOUT'];
      ctx.fillStyle = 'rgba(170, 20, 30, 0.9)';
      ctx.textAlign = 'center';
      // Le mot le plus long doit tenir dans la largeur du verre, une marge de chaque côté.
      ctx.font = 'bold 10px "Comic Sans MS", cursive';
      const size = Math.min(10, Math.floor(10 * (w - 6) / ctx.measureText('ENTENDENT').width));
      ctx.font = `bold ${size}px "Comic Sans MS", cursive`;
      words.forEach((word, i) => ctx.fillText(word, w / 2 + rand(-1, 1), 30 + i * (size + 4)));
      break;
    }
    case 3:
      // Des mains ensanglantées qui ont glissé le long du verre.
      for (const [x, y] of [[14, 40], [32, 46]]) {
        stain(ctx, x, y, 5, [70, 10, 10], 0.7);
        for (let f = 0; f < 4; f++) drip(ctx, x - 4.5 + f * 3, y - 10, 14, 1.4, [70, 10, 10], 0.6);
      }
      break;
    default:
      break;
  }
}, { surface: { finish: 'polished' } }));

/** Façades d'en face, la nuit : quelques fenêtres éclairées. La pluie passe devant (`rainTexture`). */
export const cityTexture = () => imageTexture('ville-nuit');

/** Filets de pluie, transparents, qui défilent devant les fenêtres. */
export const rainTexture = () => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 220; i++) {
    const [x, y, length] = [rand(0, w), rand(0, h), rand(3, 9)];
    const streak = ctx.createLinearGradient(0, y, 0, y + length);
    streak.addColorStop(0, 'rgba(190, 210, 240, 0)');
    streak.addColorStop(1, 'rgba(190, 210, 240, 0.9)');
    ctx.fillStyle = streak;
    ctx.fillRect(x, y, 0.5, length);
  }
}, { repeat: [12, 2] });

/** Armoire électrique ouverte : rangées de disjoncteurs, un logement de fusible vide. */
export const breakerTexture = () => cachedTexture('breaker', () => canvasTexture(64, 128, (ctx, w, h) => {
  ctx.fillStyle = '#8f938c';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 10, amount: 0.12 });
  ctx.fillStyle = '#3a3d3a';
  ctx.fillRect(4, 4, w - 8, h - 8);
  bevel(ctx, 4, 4, w - 8, h - 8, 1, 'rgba(0, 0, 0, 0.4)', 'rgba(255, 255, 255, 0.15)');
  for (let row = 0; row < 6; row++) {
    ctx.fillStyle = '#cfd2c8';
    ctx.fillRect(8, 12 + row * 15, w - 16, 10);
    bevel(ctx, 8, 12 + row * 15, w - 16, 10, 0.5, 'rgba(255, 255, 255, 0.35)', 'rgba(0, 0, 0, 0.25)');
    for (let i = 0; i < 6; i++) button(ctx, 10 + i * 8, 14 + row * 15, 5, 6, i % 3 ? '#2a2a2a' : '#1a4fa0');
  }
  ctx.fillStyle = '#e8d020';
  ctx.fillRect(8, 104, w - 16, 14);
  ctx.fillStyle = '#111';
  ctx.font = 'bold 8px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ASCENSEUR', w / 2, 114, w - 20);
  stain(ctx, rand(10, w - 10), rand(10, h - 10), 8, GRIME, 0.2);
}, { detail: 2 }));

/** Boîtier à digicode (local technique) ou à clé et récepteur (rideau du parking). */
export const keypadBoxTexture = (kind) => cachedTexture(`keypadBox|${kind}`, () => canvasTexture(32, 48, (ctx, w, h) => {
  ctx.fillStyle = '#6a6e72';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 6, amount: 0.12 });
  ctx.fillStyle = '#2a2d30';
  ctx.fillRect(3, 3, w - 6, h - 6);
  bevel(ctx, 3, 3, w - 6, h - 6, 0.8, 'rgba(0, 0, 0, 0.4)', 'rgba(255, 255, 255, 0.18)');
  if (kind === 'code') {
    const screen = ctx.createLinearGradient(0, 7, 0, 13);
    screen.addColorStop(0, '#6cff98');
    screen.addColorStop(1, '#22c050');
    ctx.fillStyle = screen;
    ctx.fillRect(6, 7, w - 12, 6);
    for (let i = 0; i < 12; i++) button(ctx, 7 + (i % 3) * 7, 17 + Math.floor(i / 3) * 7, 4, 4, '#c8ccd0');
  } else {
    ctx.fillStyle = '#f0c020';
    ctx.fillRect(8, 8, w - 16, 10);
    const lock = ctx.createRadialGradient(w / 2 - 2, 30, 0.5, w / 2, 32, 6);
    lock.addColorStop(0, '#f2f4f6');
    lock.addColorStop(1, '#8a9097');
    ctx.fillStyle = lock;
    ctx.beginPath();
    ctx.arc(w / 2, 32, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a2d30';
    ctx.fillRect(w / 2 - 0.6, 29, 1.2, 6);
    ctx.fillStyle = '#e02020';
    ctx.beginPath();
    ctx.roundRect(w / 2 - 2, 40, 4, 3, 0.8);
    ctx.fill();
  }
}));

/** Façade du téléphone de chambre : clavier à douze touches, étiquette de la réception. */
export const phoneFaceTexture = () => cachedTexture('phoneFace', () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = '#d9d2c0';
  ctx.fillRect(0, 0, w, h);
  grain(ctx, { period: 8, amount: 0.08 });
  for (let i = 0; i < 12; i++) button(ctx, 6 + (i % 3) * 8, 8 + Math.floor(i / 3) * 6, 5, 4, '#5a5448');
  ctx.fillStyle = '#b01010';
  ctx.fillRect(4, 2, w - 8, 3);
}));

/** Cadran du radio-réveil : chiffres rouges à sept segments (`text`, ou rien s'il clignote). */
export function clockCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 24;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return {
    texture,
    draw(text) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#100404';
      ctx.fillRect(0, 0, 64, 24);
      ctx.fillStyle = '#ff2a1a';
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(text, 32, 19);
      texture.needsUpdate = true;
    },
  };
}

/** Panneau de cabine : boutons des étages ; palier : bouton d'appel et voyant. */
export const elevatorPanelTexture = (inside) => cachedTexture(`liftPanel|${inside}`, () => canvasTexture(64, 128, (ctx, w, h) => {
  ctx.fillStyle = '#9aa1aa';
  ctx.fillRect(0, 0, w, h);
  bevel(ctx, 4, 4, w - 8, h - 8, 1.5, 'rgba(0, 0, 0, 0.35)', 'rgba(255, 255, 255, 0.3)');
  ctx.fillStyle = '#5b6068';
  ctx.fillRect(5.5, 5.5, w - 11, h - 11);
  ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'center';
  /** Bouton rond en métal : collerette sombre, face bombée éclairée en haut à gauche. */
  const round = (cx, cy, r) => {
    ctx.fillStyle = '#3c4048';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
    ctx.fill();
    const face = ctx.createRadialGradient(cx - r / 4, cy - r / 4, 0.5, cx, cy, r);
    face.addColorStop(0, '#f2f4f6');
    face.addColorStop(1, '#a9afb7');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222';
  };
  if (inside) {
    ['5', '4', '3', '2', '1', '0', '-1'].forEach((label, i) => {
      round(w / 2, 18 + i * 15, 6);
      ctx.fillText(label, w / 2, 22 + i * 15);
    });
    ctx.fillStyle = '#f0c020';
    ctx.fillRect(w / 2 - 7, 118, 14, 4);
  } else {
    round(w / 2, 70, 10);
    ctx.fillText('▲▼', w / 2, 74);
  }
}, { detail: 2 }));
