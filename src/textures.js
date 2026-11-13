// Textures dessinées à la volée sur canvas : aucun fichier image à charger.
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function canvasTexture(width, height, draw, { pixelated = true, repeat = null } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  if (pixelated) {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
  }
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  return texture;
}

function speckle(ctx, x0, y0, w, h, count, colors) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(x0 + Math.floor(Math.random() * w), y0 + Math.floor(Math.random() * h), 1, 1);
  }
}

function wrapLines(ctx, lines, x, y, lineHeight) {
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
}

/** Couleur CSS d'une couleur three.js, éclaircie ou assombrie par `k`. */
const css = (color, k = 1) => `#${new THREE.Color(color).multiplyScalar(k).getHexString()}`;

/** Trace pixel par pixel une ligne qui serpente vers le bas (veine, fissure, coulure). */
function crawl(ctx, x, y, steps, color, wander = 1) {
  ctx.fillStyle = color;
  for (let i = 0; i < steps; i++) {
    ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
    x += rand(-wander, wander);
    y += 1;
  }
}

/** Taches irrégulières : quelques pixels groupés autour d'un point. */
function blot(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  for (let i = 0; i < size * size; i++) {
    ctx.fillRect(Math.round(x + rand(-size, size) * 0.6), Math.round(y + rand(-size, size) * 0.6), 1, 1);
  }
}

const sharedTextures = new Map();
/** Texture partagée par tous ceux qui la demandent avec la même clé (couleur, motif). */
function cachedTexture(key, make) {
  if (!sharedTextures.has(key)) sharedTextures.set(key, make());
  return sharedTextures.get(key);
}

// --- Personnages -------------------------------------------------------------------

/** Peau : marbrures ; celle des monstres (`dead`) est veinée et couverte d'ecchymoses. */
export const skinTexture = (color, dead) => cachedTexture(`skin|${color}|${dead}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 160, [css(color, 0.88), css(color, 1.1), css(color, 0.95)]);
  if (!dead) return;
  for (let i = 0; i < 4; i++) blot(ctx, rand(0, w), rand(0, h), rand(2, 4), 'rgba(70, 45, 60, 0.45)');
  for (let i = 0; i < 7; i++) crawl(ctx, rand(0, w), rand(-8, h), rand(6, 14), 'rgba(55, 35, 70, 0.6)');
  blot(ctx, rand(4, w - 4), rand(4, h - 4), 2, 'rgba(90, 10, 10, 0.7)');
}));

/** Tissu : trame, plis, couture ; celui des monstres est taché et troué. */
export const clothTexture = (color, dirty) => cachedTexture(`cloth|${color}|${dirty}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 200, [css(color, 0.85), css(color, 1.12)]);
  ctx.fillStyle = css(color, 0.7);
  for (let i = 0; i < 6; i++) ctx.fillRect(rand(0, w), rand(0, h), rand(4, 10), 1);
  ctx.fillRect(0, 0, 1, h);
  if (!dirty) return;
  for (let i = 0; i < 5; i++) blot(ctx, rand(0, w), rand(0, h), rand(2, 5), 'rgba(40, 18, 10, 0.55)');
  for (let i = 0; i < 3; i++) crawl(ctx, rand(0, w), rand(0, h / 2), rand(5, 12), 'rgba(70, 8, 8, 0.6)', 0.3);
  for (let i = 0; i < 3; i++) blot(ctx, rand(0, w), rand(0, h), 1.5, '#050505');
}));

// --- Sols et plafonds : un atlas par étage, une case de la carte = PX pixels -----------

const PX = 32;

/**
 * Revêtements de sol, dessinés case par case dans le repère de l'étage : les motifs se
 * raccordent d'une case à l'autre. `x`, `y` : coin de la case dans le canvas.
 */
const FLOORINGS = {
  /** Moquette de couloir d'hôtel : bordeaux à médaillons dorés, frise sur les bords. */
  corridor(ctx, x, y, cell) {
    ctx.fillStyle = '#4a1418';
    ctx.fillRect(x, y, PX, PX);
    speckle(ctx, x, y, PX, PX, 90, ['#561a1f', '#3e1013', '#5e2025']);
    for (let py = 0; py < PX; py++) {
      for (let px = 0; px < PX; px++) {
        const gx = (x + px) % 16;
        const gy = (y + py) % 16;
        const d = Math.abs(gx - 8) + Math.abs(gy - 8);
        if (d === 6 || (d < 2)) ctx.fillStyle = '#a07a34';
        else if (d === 5 || d === 7) ctx.fillStyle = '#2c0a0d';
        else continue;
        ctx.fillRect(x + px, y + py, 1, 1);
      }
    }
    for (const [dx, dz, bx, by, bw, bh] of [[0, -1, 0, 0, PX, 3], [0, 1, 0, PX - 3, PX, 3], [-1, 0, 0, 0, 3, PX], [1, 0, PX - 3, 0, 3, PX]]) {
      if (!cell.open(dx, dz)) {
        ctx.fillStyle = '#1e0709';
        ctx.fillRect(x + bx, y + by, bw, bh);
        ctx.fillStyle = '#8a6a2c';
        ctx.fillRect(x + bx + (bw > 3 ? 0 : 1), y + by + (bh > 3 ? 0 : 1), bw > 3 ? bw : 1, bh > 3 ? bh : 1);
      }
    }
  },
  /** Moquette de chambre, beige chiné, élimée au passage. */
  room(ctx, x, y) {
    ctx.fillStyle = '#6e604c';
    ctx.fillRect(x, y, PX, PX);
    speckle(ctx, x, y, PX, PX, 260, ['#7a6b55', '#5f5241', '#736652', '#665845']);
    for (let i = 0; i < 4; i++) ctx.fillStyle = '#5a4e3d', ctx.fillRect(x + rand(0, PX), y + rand(0, PX), rand(2, 6), 1);
  },
  /** Grandes dalles de marbre en damier, veinées, du hall. */
  marble(ctx, x, y) {
    for (const [ox, oy] of [[0, 0], [16, 0], [0, 16], [16, 16]]) {
      const dark = ((x + ox) / 16 + (y + oy) / 16) % 2 === 1;
      ctx.fillStyle = dark ? '#2a2b2e' : '#b7b1a3';
      ctx.fillRect(x + ox, y + oy, 16, 16);
      speckle(ctx, x + ox, y + oy, 16, 16, 40, dark ? ['#34353a', '#212226'] : ['#c4bfb2', '#a9a395']);
      ctx.strokeStyle = dark ? 'rgba(120,120,130,0.35)' : 'rgba(90,85,75,0.35)';
      ctx.beginPath();
      ctx.moveTo(x + ox + rand(0, 16), y + oy);
      ctx.lineTo(x + ox + rand(0, 16), y + oy + 16);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x + ox, y + oy, 16, 1);
      ctx.fillRect(x + ox, y + oy, 1, 16);
    }
  },
  /** Parquet à l'anglaise du restaurant. */
  parquet(ctx, x, y) {
    for (let row = 0; row < PX; row += 4) {
      const offset = ((y + row) / 4) % 3 * 7;
      for (let col = -offset; col < PX; col += 20) {
        ctx.fillStyle = css(0x6b4a2e, rand(0.85, 1.12));
        ctx.fillRect(x + Math.max(0, col), y + row, Math.min(20, PX - Math.max(0, col)), 4);
      }
      ctx.fillStyle = '#3a2716';
      ctx.fillRect(x, y + row, PX, 1);
    }
  },
  /** Carrelage blanc à joints gris (lingerie, local technique). */
  tile(ctx, x, y) {
    ctx.fillStyle = '#8f9493';
    ctx.fillRect(x, y, PX, PX);
    for (let i = 0; i < PX; i += 8) {
      for (let j = 0; j < PX; j += 8) {
        ctx.fillStyle = css(0xb9bdb9, rand(0.9, 1.04));
        ctx.fillRect(x + i + 1, y + j + 1, 7, 7);
      }
    }
    speckle(ctx, x, y, PX, PX, 30, ['rgba(80,70,50,0.4)']);
  },
  /** Béton du parking et de l'escalier : ragréage taché d'huile. */
  concrete(ctx, x, y) {
    ctx.fillStyle = '#4b4c4d';
    ctx.fillRect(x, y, PX, PX);
    speckle(ctx, x, y, PX, PX, 220, ['#555657', '#414243', '#5c5c5a', '#3b3c3d']);
    if (Math.random() < 0.15) blot(ctx, x + rand(6, PX - 6), y + rand(6, PX - 6), rand(4, 7), 'rgba(15, 15, 18, 0.45)');
    if (Math.random() < 0.25) crawl(ctx, x + rand(0, PX), y, PX, 'rgba(30,30,30,0.5)', 0.8);
  },
};

/** Sol d'un étage : un atlas où chaque case reçoit son revêtement (`styleOf(cx, cz)`). */
export function floorAtlas(grid, styleOf) {
  return canvasTexture(grid.w * PX, grid.h * PX, (ctx) => {
    for (let cz = 0; cz < grid.h; cz++) {
      for (let cx = 0; cx < grid.w; cx++) {
        const style = styleOf(cx, cz);
        if (!style) continue;
        const cell = { open: (dx, dz) => styleOf(cx + dx, cz + dz) === style };
        FLOORINGS[style](ctx, cx * PX, cz * PX, cell);
        // Usure et taches, plus marquées au milieu des passages.
        if (Math.random() < 0.12) blot(ctx, cx * PX + rand(8, 24), cz * PX + rand(8, 24), rand(3, 6), 'rgba(20, 10, 6, 0.35)');
      }
    }
  });
}

/** Plafond d'un étage : plâtre fissuré à corniche (hôtel), dalles de béton (parking). */
export function ceilingAtlas(grid, styleOf) {
  return canvasTexture(grid.w * PX, grid.h * PX, (ctx) => {
    for (let cz = 0; cz < grid.h; cz++) {
      for (let cx = 0; cx < grid.w; cx++) {
        const style = styleOf(cx, cz);
        if (!style) continue;
        const x = cx * PX;
        const y = cz * PX;
        const concrete = style === 'concrete';
        ctx.fillStyle = concrete ? '#3c3d3f' : '#8d877b';
        ctx.fillRect(x, y, PX, PX);
        speckle(ctx, x, y, PX, PX, 120, concrete ? ['#444547', '#333436'] : ['#958f83', '#857f73', '#7d776c']);
        if (concrete && cx % 3 === 0) {
          ctx.fillStyle = '#2a2b2d';
          ctx.fillRect(x, y, 3, PX);
        }
        if (!concrete && Math.random() < 0.2) {
          blot(ctx, x + rand(6, 26), y + rand(6, 26), rand(5, 8), 'rgba(110, 80, 40, 0.18)');
        }
        if (!concrete && Math.random() < 0.15) crawl(ctx, x + rand(0, PX), y, PX, 'rgba(50, 45, 40, 0.5)', 1);
      }
    }
  });
}

// --- Murs ----------------------------------------------------------------------------

/**
 * Papier peint d'hôtel : damas sombre au-dessus d'une cimaise, lambris de bois dessous,
 * plinthe. Chaque appel tire ses propres coulures et déchirures : les murs en piochent
 * plusieurs pour éviter la répétition. `palette` : fond et motif du damas.
 */
export const wallpaperTexture = ([ground, motif]) => canvasTexture(64, 96, (ctx, w, h) => {
  const rail = 58;
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, w, rail);
  speckle(ctx, 0, 0, w, rail, 260, [motif, 'rgba(0,0,0,0.15)']);
  // Damas : losanges fleuris en quinconce.
  ctx.fillStyle = motif;
  for (let row = 0; row < rail; row += 16) {
    for (let col = (row / 16) % 2 ? 8 : 0; col < w + 8; col += 16) {
      for (let k = 0; k < 6; k++) {
        ctx.fillRect(col - k, row + 2 + k, 1 + 2 * k, 1);
        ctx.fillRect(col - k, row + 13 - k, 1 + 2 * k, 1);
      }
      ctx.clearRect(col - 1, row + 6, 3, 3);
      ctx.fillStyle = ground;
      ctx.fillRect(col - 1, row + 6, 3, 3);
      ctx.fillStyle = motif;
    }
  }
  // Lambris.
  ctx.fillStyle = '#3b2618';
  ctx.fillRect(0, rail, w, h - rail);
  for (let x = 2; x < w; x += 16) {
    ctx.fillStyle = '#2c1b10';
    ctx.fillRect(x, rail + 6, 12, h - rail - 14);
    ctx.fillStyle = '#4a3020';
    ctx.fillRect(x + 1, rail + 7, 10, h - rail - 16);
  }
  speckle(ctx, 0, rail, w, h - rail, 120, ['#47301f', '#301e12']);
  // Cimaise et plinthe.
  ctx.fillStyle = '#5c3e27';
  ctx.fillRect(0, rail - 2, w, 3);
  ctx.fillStyle = '#7a5636';
  ctx.fillRect(0, rail - 2, w, 1);
  ctx.fillStyle = '#1b110a';
  ctx.fillRect(0, h - 5, w, 5);
  // Infiltrations discrètes : la même texture habille des dizaines de murs, rien ne doit s'y repérer.
  for (let i = 0; i < 2; i++) {
    const x = rand(0, w);
    for (let d = 0; d < 3; d++) crawl(ctx, x + rand(-4, 4), rand(0, 6), rand(10, 30), 'rgba(40, 30, 15, 0.22)', 0.2);
  }
});

/** Béton banché du parking, bande jaune et noire au pied. */
export const concreteWallTexture = () => canvasTexture(64, 96, (ctx, w, h) => {
  ctx.fillStyle = '#5a5b5c';
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 700, ['#636465', '#525354', '#6a6a68', '#4a4b4c']);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let y = 0; y < h; y += 24) ctx.fillRect(0, y, w, 1);
  for (let i = 0; i < 4; i++) {
    const x = rand(0, w);
    for (let d = 0; d < 2; d++) crawl(ctx, x + rand(-3, 3), rand(0, 20), rand(20, 60), 'rgba(30, 30, 25, 0.35)', 0.15);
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
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(0, h - 11, w, 1);
});

/** Peinture de cage d'escalier : vert bouteille en bas, crème en haut, filet rouge. */
export const stairwellTexture = () => cachedTexture('stairwell', () => canvasTexture(64, 96, (ctx, w, h) => {
  ctx.fillStyle = '#9b9682';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2e4a3a';
  ctx.fillRect(0, 52, w, h - 52);
  ctx.fillStyle = '#7a1e1e';
  ctx.fillRect(0, 50, w, 2);
  speckle(ctx, 0, 0, w, h, 500, ['#a39e89', '#8e8975', '#35523f', '#284232']);
  for (let i = 0; i < 3; i++) crawl(ctx, rand(0, w), rand(0, 40), rand(20, 50), 'rgba(40, 35, 20, 0.35)', 0.3);
}, { repeat: [1, 1] }));

/** Marches de béton à nez de marche clair. */
export const stepTexture = () => cachedTexture('step', () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = '#5b5a56';
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 200, ['#64635e', '#4f4e4a']);
  ctx.fillStyle = '#8c8a80';
  ctx.fillRect(0, 0, w, 3);
}));

// --- Bois, métal, tissus -------------------------------------------------------------

/** Bois verni : veinage clair et sombre. */
export const woodTexture = (color) => cachedTexture(`wood|${color}`, () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y++) {
    if (Math.random() < 0.45) {
      ctx.fillStyle = css(color, Math.random() < 0.5 ? 0.82 : 1.1);
      ctx.fillRect(0, y, w, 1);
    }
  }
  speckle(ctx, 0, 0, w, h, 80, [css(color, 0.75), css(color, 1.15)]);
}));

/** Porte de chambre : acajou à deux panneaux moulurés, plaque de propreté en laiton. */
export const doorTexture = (kind) => cachedTexture(`door|${kind}`, () => canvasTexture(32, 64, (ctx, w, h) => {
  const [base, dark, light] = kind === 'fire'
    ? ['#6e2420', '#4e1714', '#8a3530']
    : kind === 'service' ? ['#5e625e', '#464a47', '#747873'] : ['#4a2a1a', '#33190e', '#5f3825'];
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 160, [light, dark]);
  if (kind === 'fire') {
    ctx.fillStyle = '#b8b8b0';
    ctx.fillRect(3, 30, w - 6, 3);
    ctx.fillStyle = '#d8d8cf';
    ctx.fillRect(6, 10, w - 12, 9);
    ctx.fillStyle = '#2a7a3a';
    ctx.fillRect(8, 12, w - 16, 5);
  } else {
    for (const [y, height] of [[5, 24], [34, 25]]) {
      ctx.fillStyle = dark;
      ctx.fillRect(5, y, w - 10, height);
      ctx.fillStyle = light;
      ctx.fillRect(6, y + 1, w - 12, height - 2);
      ctx.fillStyle = base;
      ctx.fillRect(7, y + 2, w - 14, height - 4);
    }
  }
  blot(ctx, w - 6, h * 0.55, 4, 'rgba(25, 18, 12, 0.4)');
  ctx.fillStyle = kind === 'room' ? '#8d7330' : '#555';
  ctx.fillRect(2, h - 6, w - 4, 4);
}));

/** Inox brossé des portes d'ascenseur : fines stries horizontales et traces de doigts. */
export const brushedTexture = () => cachedTexture('brushed', () => canvasTexture(32, 128, (ctx, w, h) => {
  ctx.fillStyle = '#8c939c';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255, 255, 255, 0.025)' : 'rgba(0, 0, 0, 0.03)';
    ctx.fillRect(0, y, w, 1);
  }
  speckle(ctx, 0, 0, w, h, 120, ['rgba(255, 255, 255, 0.05)', 'rgba(0, 0, 0, 0.06)']);
  for (let i = 0; i < 5; i++) blot(ctx, rand(4, w - 4), rand(h * 0.35, h * 0.6), 2, 'rgba(60, 60, 60, 0.12)');
}));

export const metalTexture = () => cachedTexture('metal', () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = '#6d727a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#5a5e66';
  for (let y = 2; y < h; y += 6) for (let x = (y % 12 === 2 ? 0 : 3); x < w; x += 6) ctx.fillRect(x, y, 3, 1);
  speckle(ctx, 0, 0, w, h, 60, ['#7c818a', '#555960']);
}, { repeat: [2, 1] }));

/** Tôle ondulée du rideau métallique, lames horizontales, rouille au pied. */
export const corrugatedTexture = () => cachedTexture('corrugated', () => canvasTexture(32, 64, (ctx, w, h) => {
  for (let y = 0; y < h; y++) {
    const k = 0.8 + 0.35 * Math.sin((y / 4) * Math.PI);
    ctx.fillStyle = css(0x7a7f84, k);
    ctx.fillRect(0, y, w, 1);
  }
  speckle(ctx, 0, 0, w, h, 140, ['rgba(110, 60, 25, 0.5)', 'rgba(0,0,0,0.2)']);
  for (let i = 0; i < 4; i++) crawl(ctx, rand(0, w), rand(30, 50), 14, 'rgba(110, 55, 20, 0.6)', 0.3);
}, { repeat: [3, 1] }));

/** Diffuseur de néon à grille : multiplié par la couleur (allumée ou éteinte) du tube. */
export const neonTexture = () => cachedTexture('neon', () => canvasTexture(24, 10, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#9a9a9a';
  for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);
  ctx.fillRect(0, h / 2, w, 1);
  ctx.strokeStyle = '#5a5a5a';
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
}));

/** Abat-jour d'applique en tissu plissé, multiplié par la couleur de l'ampoule. */
export const shadeTexture = () => cachedTexture('shade', () => canvasTexture(16, 16, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d8d0c0';
  for (let x = 0; x < w; x += 3) ctx.fillRect(x, 0, 1, h);
}));

/** Clavier beige, touches en grille, barre d'espace. */
export const keyboardTexture = () => cachedTexture('keyboard', () => canvasTexture(48, 16, (ctx, w, h) => {
  ctx.fillStyle = '#a9a291';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d6cfbd';
  for (let row = 0; row < 4; row++) for (let x = 2; x < w - 2; x += 3) ctx.fillRect(x, 2 + row * 3, 2, 2);
  ctx.fillRect(14, 13, 20, 2);
}));

/** Draps et serviettes pliés, en piles de couleurs. */
export const linenTexture = () => cachedTexture('linen', () => canvasTexture(32, 32, (ctx, w, h) => {
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = pick(['#e8e4dc', '#d8d2c6', '#c9d4dd', '#ece6d2']);
    ctx.fillRect(0, y, w, 3);
    ctx.fillStyle = '#9a958a';
    ctx.fillRect(0, y + 3, w, 1);
  }
  for (let x = 0; x < w; x += 11) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, 0, 1, h);
  }
}));

// --- Plaques, panneaux, papiers ---------------------------------------------------------

/** Plaque de laiton ovale, numéro gravé (porte de chambre, étiquette de clé). */
export const brassNumberTexture = (number) => cachedTexture(`brass|${number}`, () => canvasTexture(64, 32, (ctx, w, h) => {
  ctx.fillStyle = '#1a120a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#b8913a';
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
}, { pixelated: false }));

/** Étiquette rouge d'une clé, son numéro au feutre. */
export const keyTagTexture = (number) => cachedTexture(`tag|${number}`, () => canvasTexture(64, 32, (ctx, w, h) => {
  ctx.fillStyle = '#9e2620';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f2ece0';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(number, w / 2, 24);
}, { pixelated: false }));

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
}, { pixelated: false }));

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
}, { pixelated: false }));

/** Bloc de secours vert « SORTIE », lumineux. */
export const exitSignTexture = () => cachedTexture('exit', () => canvasTexture(128, 48, (ctx, w, h) => {
  ctx.fillStyle = '#0d5a26';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e8ffe8';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('SORTIE', 46, 32);
  // Petit bonhomme qui court vers la porte.
  ctx.fillRect(18, 10, 6, 6);
  ctx.fillRect(16, 17, 8, 12);
  ctx.fillRect(10, 20, 6, 3);
  ctx.fillRect(24, 18, 7, 3);
  ctx.fillRect(14, 29, 4, 10);
  ctx.fillRect(22, 29, 4, 7);
  ctx.fillRect(26, 34, 5, 3);
}));

/** Numéro d'étage peint au pochoir sur le mur de la cage d'escalier. */
export const stencilTexture = (text) => cachedTexture(`stencil|${text}`, () => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(232, 226, 205, 0.9)';
  ctx.font = 'bold 96px Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, w / 2, 100);
  ctx.fillStyle = 'rgba(0,0,0,0)';
  for (let i = 0; i < 40; i++) ctx.clearRect(rand(0, w), rand(0, h), 2, 2);
}, { pixelated: false }));

/** Panneau « ASCENSEUR », barré d'une feuille scotchée « HORS SERVICE ». */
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
}, { pixelated: false }));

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
}, { pixelated: false }));

/** Feuille manuscrite, quelques lignes à l'encre. */
export const paperTexture = (lines, { ink = '#1d2a6a', paper = '#ebe5d5', size = 18 } = {}) => canvasTexture(256, 256, (ctx, w, h) => {
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 400, ['rgba(0,0,0,0.05)']);
  ctx.fillStyle = ink;
  ctx.font = `${size}px "Comic Sans MS", cursive`;
  wrapLines(ctx, lines, 14, 34, size * 1.4);
}, { pixelated: false });

export const postitTexture = (lines) => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.fillStyle = '#f5e663';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2a2a2a';
  ctx.font = 'bold 16px "Comic Sans MS", cursive';
  wrapLines(ctx, lines, 8, 28, 24);
}, { pixelated: false });

/** Registre de la réception ouvert : colonnes, noms griffonnés. */
export const ledgerTexture = () => cachedTexture('ledger', () => canvasTexture(128, 64, (ctx, w, h) => {
  ctx.fillStyle = '#e9e2cc';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#6a5a3a';
  ctx.fillRect(w / 2 - 1, 0, 2, h);
  ctx.fillStyle = 'rgba(40, 60, 140, 0.6)';
  for (let y = 8; y < h - 4; y += 5) {
    ctx.fillRect(6, y, rand(20, 50), 1);
    ctx.fillRect(w / 2 + 6, y, rand(20, 50), 1);
  }
}));

/** Tache sombre au sol (sang séché, café, autre chose), aux bords déchiquetés. */
export const stainTexture = () => cachedTexture(`stain|${Math.floor(Math.random() * 3)}`, () => canvasTexture(64, 64, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) blot(ctx, w / 2 + rand(-14, 14), h / 2 + rand(-14, 14), rand(5, 12), 'rgba(60, 6, 6, 0.55)');
  for (let i = 0; i < 6; i++) crawl(ctx, w / 2 + rand(-10, 10), h / 2, rand(8, 22), 'rgba(50, 4, 4, 0.7)', 1.4);
}));

/** Griffures sur un mur : quatre traînées parallèles. */
export const scratchesTexture = () => cachedTexture('scratches', () => canvasTexture(64, 64, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  for (let k = 0; k < 4; k++) crawl(ctx, 18 + k * 7, 6, 50, 'rgba(20, 8, 6, 0.85)', 0.5);
  for (let k = 0; k < 4; k++) crawl(ctx, 19 + k * 7, 8, 44, 'rgba(120, 100, 80, 0.5)', 0.4);
}));

/** Marbre blanc veiné des colonnes du hall. */
export const marbleTexture = () => cachedTexture('marble', () => canvasTexture(32, 64, (ctx, w, h) => {
  ctx.fillStyle = '#c9c3b5';
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 160, ['#d6d0c2', '#b8b2a4']);
  for (let i = 0; i < 4; i++) crawl(ctx, rand(0, w), rand(-10, h / 2), h, 'rgba(90, 85, 80, 0.45)', 1.2);
}));

/** Tapis de passage : rouge sombre, liseré doré sur les bords, motif répété le long. */
export const runnerTexture = () => cachedTexture('runner', () => canvasTexture(32, 48, (ctx, w, h) => {
  ctx.fillStyle = '#5a1418';
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, 0, 0, w, h, 120, ['#661a1f', '#4a1013']);
  ctx.fillStyle = '#a07a34';
  ctx.fillRect(2, 0, 2, h);
  ctx.fillRect(w - 4, 0, 2, h);
  for (let k = 0; k < 6; k++) {
    ctx.fillRect(w / 2 - k, 12 + k, 1 + 2 * k, 1);
    ctx.fillRect(w / 2 - k, 34 - k, 1 + 2 * k, 1);
  }
}, { repeat: [1, 1] }));

/** Ruban de chantier rouge et blanc. */
export const tapeTexture = () => cachedTexture('tape', () => canvasTexture(64, 8, (ctx, w, h) => {
  for (let x = -8; x < w; x += 16) {
    ctx.fillStyle = '#c41a14';
    ctx.beginPath();
    ctx.moveTo(x, h); ctx.lineTo(x + 8, 0); ctx.lineTo(x + 16, 0); ctx.lineTo(x + 8, h); ctx.fill();
  }
}, { repeat: [3, 1] }));

/** Marquage au sol du parking : places, numéros, flèche vers la sortie. */
export const parkingMarksTexture = () => cachedTexture('parkingMarks', () => canvasTexture(256, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(220, 210, 160, 0.75)';
  for (let x = 4; x < w; x += 42) ctx.fillRect(x, 0, 3, 46);
  for (let x = 4; x < w; x += 42) ctx.fillRect(x, h - 46, 3, 46);
  ctx.font = 'bold 12px sans-serif';
  for (let i = 0; i < 6; i++) ctx.fillText(String(12 + i), 18 + i * 42, 40);
}));

/** Tableau de chambre : paysage, marine ou portrait, peint grossièrement. */
export const paintingTexture = (variant) => cachedTexture(`painting|${variant}`, () => canvasTexture(48, 64, (ctx, w, h) => {
  const skies = [['#2b3a55', '#c98a5a'], ['#6b8bb0', '#d8cfa8'], ['#1a1420', '#5a2a3a']];
  const [top, bottom] = skies[variant % skies.length];
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.65);
  sky.addColorStop(0, top);
  sky.addColorStop(1, bottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  if (variant % 3 === 2) {
    // Portrait : un visage pâle dont les yeux ont été grattés.
    ctx.fillStyle = '#20181a';
    ctx.fillRect(0, h * 0.6, w, h * 0.4);
    ctx.fillStyle = '#c9b8a0';
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.42, 10, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a0606';
    ctx.fillRect(w / 2 - 6, h * 0.38, 4, 3);
    ctx.fillRect(w / 2 + 2, h * 0.38, 4, 3);
    crawl(ctx, w / 2 - 4, h * 0.41, 8, 'rgba(10,0,0,0.8)', 0.2);
    crawl(ctx, w / 2 + 4, h * 0.41, 6, 'rgba(10,0,0,0.8)', 0.2);
    return;
  }
  ctx.fillStyle = variant % 3 === 0 ? '#2f3a2a' : '#2d4a66';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.7);
  for (let x = 0; x <= w; x += 6) ctx.lineTo(x, h * (0.55 + Math.sin(x * 0.3 + variant) * 0.06));
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.fill();
  speckle(ctx, 0, 0, w, h, 200, ['rgba(255,255,255,0.06)', 'rgba(0,0,0,0.1)']);
}));

/** Façade d'en face, la nuit, sous la pluie : fenêtres éclairées çà et là. */
export const cityTexture = () => cachedTexture('city', () => canvasTexture(256, 128, (ctx, w, h) => {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#05070d');
  sky.addColorStop(1, '#141a28');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w;) {
    const bw = rand(18, 40);
    const top = rand(10, 60);
    ctx.fillStyle = css(0x0b0d14, rand(0.8, 1.4));
    ctx.fillRect(x, top, bw, h - top);
    for (let wy = top + 4; wy < h - 4; wy += 7) {
      for (let wx = x + 3; wx < x + bw - 3; wx += 6) {
        if (Math.random() < 0.12) {
          ctx.fillStyle = pick(['#e8c070', '#c9d8ff', '#ffb060']);
          ctx.fillRect(wx, wy, 3, 4);
        }
      }
    }
    x += bw + rand(0, 4);
  }
  ctx.fillStyle = 'rgba(160, 180, 220, 0.18)';
  for (let i = 0; i < 160; i++) ctx.fillRect(rand(0, w), rand(0, h), 1, rand(4, 10));
}));

/** Filets de pluie, transparents, qui défilent devant les fenêtres. */
export const rainTexture = () => canvasTexture(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(190, 210, 240, 0.9)';
  for (let i = 0; i < 220; i++) ctx.fillRect(rand(0, w), rand(0, h), 1, rand(3, 9));
}, { repeat: [12, 2] });

/** Armoire électrique ouverte : rangées de disjoncteurs, un logement de fusible vide. */
export const breakerTexture = () => cachedTexture('breaker', () => canvasTexture(64, 128, (ctx, w, h) => {
  ctx.fillStyle = '#8f938c';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#3a3d3a';
  ctx.fillRect(4, 4, w - 8, h - 8);
  for (let row = 0; row < 6; row++) {
    ctx.fillStyle = '#cfd2c8';
    ctx.fillRect(8, 12 + row * 15, w - 16, 10);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 3 ? '#2a2a2a' : '#1a4fa0';
      ctx.fillRect(10 + i * 8, 14 + row * 15, 5, 6);
    }
  }
  ctx.fillStyle = '#e8d020';
  ctx.fillRect(8, 104, w - 16, 14);
  ctx.fillStyle = '#111';
  ctx.font = 'bold 8px sans-serif';
  ctx.fillText('ASCENSEUR', 11, 114);
}));

/** Boîtier à digicode (local technique) ou à clé et récepteur (rideau du parking). */
export const keypadBoxTexture = (kind) => cachedTexture(`keypadBox|${kind}`, () => canvasTexture(32, 48, (ctx, w, h) => {
  ctx.fillStyle = '#6a6e72';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2a2d30';
  ctx.fillRect(3, 3, w - 6, h - 6);
  if (kind === 'code') {
    ctx.fillStyle = '#3cf070';
    ctx.fillRect(6, 7, w - 12, 6);
    ctx.fillStyle = '#c8ccd0';
    for (let i = 0; i < 12; i++) ctx.fillRect(7 + (i % 3) * 7, 17 + Math.floor(i / 3) * 7, 4, 4);
  } else {
    ctx.fillStyle = '#f0c020';
    ctx.fillRect(8, 8, w - 16, 10);
    ctx.fillStyle = '#c8ccd0';
    ctx.beginPath();
    ctx.arc(w / 2, 32, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e02020';
    ctx.fillRect(w / 2 - 2, 40, 4, 3);
  }
}));

/** Façade du téléphone de chambre : clavier à douze touches, étiquette de la réception. */
export const phoneFaceTexture = () => cachedTexture('phoneFace', () => canvasTexture(32, 32, (ctx, w, h) => {
  ctx.fillStyle = '#d9d2c0';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#5a5448';
  for (let i = 0; i < 12; i++) ctx.fillRect(6 + (i % 3) * 8, 8 + Math.floor(i / 3) * 6, 5, 4);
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
  ctx.fillStyle = '#5b6068';
  ctx.fillRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = '#d7dbe0';
  ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'center';
  if (inside) {
    ['5', '4', '3', '2', '1', '0', '-1'].forEach((label, i) => {
      ctx.beginPath();
      ctx.arc(w / 2, 18 + i * 15, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#222';
      ctx.fillText(label, w / 2, 22 + i * 15);
      ctx.fillStyle = '#d7dbe0';
    });
    ctx.fillStyle = '#f0c020';
    ctx.fillRect(w / 2 - 7, 118, 14, 4);
  } else {
    ctx.beginPath();
    ctx.arc(w / 2, 70, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222';
    ctx.fillText('▲▼', w / 2, 74);
  }
}));
