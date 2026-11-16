// Lecture et écriture de PNG, et écart entre deux images, dans Node seul (zlib) : de quoi
// comparer deux captures de Chrome sans dépendance ni navigateur. Ne lit que ce que Chrome
// écrit : 8 bits par composante, RVB ou RVBA, sans entrelacement.
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Composantes par pixel selon le type de couleur du PNG. */
const CHANNELS = { 2: 3, 6: 4 };

/** Décode un PNG : `{ width, height, data }`, `data` en RVBA (4 octets par pixel). */
export function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('pas un PNG');
  let header = null;
  const compressed = [];
  for (let at = 8; at < buffer.length;) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    } else if (type === 'IDAT') {
      compressed.push(body);
    } else if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }
  if (!header) throw new Error('PNG sans en-tête');
  const { width, height, depth, color, interlace } = header;
  const channels = CHANNELS[color];
  if (depth !== 8 || !channels || interlace !== 0) {
    throw new Error(`PNG non pris en charge (profondeur ${depth}, couleur ${color}, entrelacement ${interlace})`);
  }
  const raw = inflateSync(Buffer.concat(compressed));
  const stride = width * channels;
  if (raw.length !== height * (stride + 1)) throw new Error('PNG tronqué');
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) unfilter(raw, y * (stride + 1), rows, y * stride, stride, channels);
  if (channels === 4) return { width, height, data: rows };
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < rows.length; i += 3, j += 4) {
    data[j] = rows[i];
    data[j + 1] = rows[i + 1];
    data[j + 2] = rows[i + 2];
    data[j + 3] = 255;
  }
  return { width, height, data };
}

/** Défait le filtre d'une ligne (`raw[from]` : son type) dans `out[to…]`, la ligne précédente déjà défaite. */
function unfilter(raw, from, out, to, stride, bpp) {
  const filter = raw[from];
  const prior = to - stride;
  for (let i = 0; i < stride; i++) {
    const x = raw[from + 1 + i];
    const a = i >= bpp ? out[to + i - bpp] : 0;
    const b = prior >= 0 ? out[prior + i] : 0;
    const c = i >= bpp && prior >= 0 ? out[prior + i - bpp] : 0;
    let value;
    switch (filter) {
      case 0: value = x; break;
      case 1: value = x + a; break;
      case 2: value = x + b; break;
      case 3: value = x + ((a + b) >> 1); break;
      case 4: value = x + paeth(a, b, c); break;
      default: throw new Error(`filtre PNG inconnu : ${filter}`);
    }
    out[to + i] = value & 0xff;
  }
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes) {
  let c = -1;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Encode une image RVBA (`{ width, height, data }`) en PNG, sans filtre. */
export function encodePng({ width, height, data }) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Écart entre deux images de même taille. L'écart d'un pixel est le plus grand de ses écarts
 * en rouge, vert et bleu (0 à 255). Renvoie l'écart maximal, l'écart moyen, la part des pixels
 * dont l'écart dépasse `threshold`, et une image des différences : l'image `after` assombrie,
 * en gris, et l'écart de chaque pixel en rouge, amplifié ×8 pour que le moindre se voie.
 */
export function comparePngs(before, after, threshold) {
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error(`tailles différentes : ${before.width}×${before.height} et ${after.width}×${after.height}`);
  }
  const pixels = before.width * before.height;
  const diff = Buffer.alloc(pixels * 4);
  let max = 0;
  let sum = 0;
  let over = 0;
  for (let p = 0, i = 0; p < pixels; p++, i += 4) {
    const delta = Math.max(
      Math.abs(before.data[i] - after.data[i]),
      Math.abs(before.data[i + 1] - after.data[i + 1]),
      Math.abs(before.data[i + 2] - after.data[i + 2]),
    );
    if (delta > max) max = delta;
    sum += delta;
    if (delta > threshold) over++;
    const grey = (after.data[i] * 0.3 + after.data[i + 1] * 0.59 + after.data[i + 2] * 0.11) * 0.35;
    diff[i] = Math.min(255, grey + delta * 8);
    diff[i + 1] = delta > 0 ? 0 : grey;
    diff[i + 2] = delta > 0 ? 0 : grey;
    diff[i + 3] = 255;
  }
  return { max, mean: sum / pixels, over: over / pixels, image: { width: before.width, height: before.height, data: diff } };
}
