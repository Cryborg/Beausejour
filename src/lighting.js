// Éclairage par pièce. Seules les lampes les plus proches de l'œil projettent des ombres
// (six rendus chacune) ; les autres traverseraient donc les murs : celle du couloir
// éclairerait les chambres. Chaque étage découpe sa carte en zones (pièces séparées par des
// murs ou des portes) ; une lampe n'éclaire que sa zone, et la lumière d'ambiance (reflets d'ambiance
// compris) ne porte pas dans les pièces noires (`darkRooms` de levels.js). Le masque
// s'applique dans le shader de chaque matériau éclairé (materials.js) : il lit la zone de la
// case où tombe le point dessiné, un peu en avant de sa face (la face d'un mur appartient à
// la pièce qu'elle regarde). Seule la lampe torche, un projecteur, échappe au masque.
import * as THREE from 'three';
import { CELL, LIGHTS_PER_FLOOR, RENDER } from './config.js';
import { NEIGHBORS } from './grid.js';

/** Cases qui séparent deux zones : murs, fenêtres, rideau, et les portes (rattachées ensuite). */
const SEPARATORS = new Set(['#', 'W', 'R', 'D', 'F', 'X']);
const DOORS = new Set(['D', 'F', 'X']);

const uniforms = {
  zoneMap: { value: null },
  zoneMapSize: { value: new THREE.Vector2(1, 1) },
  pointLightZones: { value: new Array(LIGHTS_PER_FLOOR).fill(0) },
  /** 1 pendant le rendu des caméras : la vision nocturne voit aussi dans les pièces noires. */
  nightVision: { value: 0 },
};

/** Carte de zones de l'étage affiché, pour les shaders écrits à la main (poussière). */
export const zoneMapUniforms = { zoneMap: uniforms.zoneMap, zoneMapSize: uniforms.zoneMapSize };

/** La vision nocturne des caméras éclaire aussi les pièces noires. */
export function setNightVision(on) { uniforms.nightVision.value = on ? 1 : 0; }

/**
 * Découpe la carte en zones. Renvoie `zoneOf(cx, cz)` (0 pour un mur) et la texture lue par
 * le shader : rouge = zone, vert = lumière d'ambiance (0 dans une pièce noire).
 * Une porte appartient à la plus grande des zones qu'elle relie (le couloir, en général).
 */
export function buildZoneMap(grid, darkRooms = []) {
  const zones = new Int32Array(grid.w * grid.h);
  const sizes = [0];
  for (let z = 0; z < grid.h; z++) {
    for (let x = 0; x < grid.w; x++) {
      if (zones[grid.key(x, z)] || SEPARATORS.has(grid.char(x, z))) continue;
      const id = sizes.length;
      if (id > 255) throw new Error('Trop de zones sur un étage (255 au plus)');
      sizes.push(flood(grid, zones, x, z, id));
    }
  }
  for (const [x, z] of grid.doorCells()) {
    const neighbours = NEIGHBORS.slice(0, 4).map(([dx, dz]) => zones[grid.key(x + dx, z + dz)] ?? 0).filter(Boolean);
    zones[grid.key(x, z)] = neighbours.reduce((best, id) => (sizes[id] > sizes[best] ? id : best), 0);
  }
  const data = new Uint8Array(grid.w * grid.h * 4);
  const inDark = (x, z) => darkRooms.some((r) => x >= r.x[0] && x <= r.x[1] && z >= r.z[0] && z <= r.z[1]);
  for (let z = 0; z < grid.h; z++) {
    for (let x = 0; x < grid.w; x++) {
      const i = grid.key(x, z);
      data.set([zones[i], inDark(x, z) ? 0 : 255, 0, 255], i * 4);
    }
  }
  const texture = new THREE.DataTexture(data, grid.w, grid.h, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return {
    texture,
    size: new THREE.Vector2(grid.w * CELL, grid.h * CELL),
    zoneOf: (cx, cz) => (cx < 0 || cz < 0 || cx >= grid.w || cz >= grid.h ? 0 : zones[grid.key(cx, cz)]),
  };
}

function flood(grid, zones, x0, z0, id) {
  const stack = [[x0, z0]];
  zones[grid.key(x0, z0)] = id;
  let size = 0;
  while (stack.length) {
    const [x, z] = stack.pop();
    size++;
    for (const [dx, dz] of NEIGHBORS.slice(0, 4)) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= grid.w || nz >= grid.h) continue;
      const k = grid.key(nx, nz);
      if (zones[k] || SEPARATORS.has(grid.char(nx, nz))) continue;
      zones[k] = id;
      stack.push([nx, nz]);
    }
  }
  return size;
}

/**
 * Lampe d'un étage (plafonnier, cabine d'ascenseur) : ce qu'elle éclaire, sans lumière du
 * moteur de rendu à elle. `intensity` l'allume ou l'éteint ; `zone` : la pièce où elle se
 * trouve, la seule qu'elle éclaire (posée par le jeu, une fois la carte de zones construite).
 * `distance` (m) et `decay` : sa portée et son affaiblissement, ceux d'une PointLight.
 */
export class Lamp {
  constructor(position, color, { distance, decay, intensity = 0 }) {
    this.position = position;
    this.color = new THREE.Color(color);
    this.distance = distance;
    this.decay = decay;
    this.intensity = intensity;
    this.zone = 0;
  }
}

/**
 * Lumières ponctuelles de la scène : LIGHTS_PER_FLOOR, ni plus ni moins, quel que soit
 * l'étage affiché, dont les `RENDER.lampShadows.count` premières projettent des ombres. Leur
 * nombre ne change jamais (aucun shader à recompiler en changeant d'étage) : `illuminate`
 * leur fait jouer les lampes de l'étage. Le moteur de rendu range les lumières à ombre en
 * tête, puis les autres, dans l'ordre de la scène : c'est l'ordre de ce tableau, et celui de
 * `pointLightZones` dans le shader.
 */
const pointLights = [];

/** Pose dans `scene` les lumières ponctuelles que les lampes des étages se partagent. */
export function installLights(scene) {
  const { count, size } = RENDER.lampShadows;
  for (let i = 0; i < LIGHTS_PER_FLOOR; i++) {
    const light = new THREE.PointLight(0x000000, 0);
    if (i < count) {
      light.castShadow = true;
      // Refaite à la demande seulement (`illuminate`) : six rendus de l'étage par ombre.
      light.shadow.autoUpdate = false;
      light.shadow.mapSize.setScalar(size);
      light.shadow.camera.near = 0.1;
      light.shadow.bias = -0.004;
      light.shadow.normalBias = 0.03;
      light.shadow.radius = 2;
    }
    pointLights.push(light);
    scene.add(light);
  }
}

/**
 * Ombres des lampes, recalculées à la demande (`shadow.autoUpdate` coupé, `installLights`) :
 * pour chaque lumière à ombre, la lampe dont sa carte d'ombre tient l'image (`undefined` tant
 * qu'elle n'en tient aucune), et si un objet mobile était à sa portée au dernier appel
 * d'`illuminate` (son ombre est à effacer quand il s'en va).
 */
const shadowLamps = [];
const moversWereNear = [];

/** Lampes de l'étage éclairé, de la plus proche de l'œil à la plus lointaine ; entrées réutilisées d'une image à l'autre. */
const ranked = [];
const rankPool = [];
const byDistance = (a, b) => a.distance - b.distance;

/** Rien ne bouge, mais rien ne garantit les ombres : tout est à refaire (valeur par défaut d'`illuminate`). */
const UNKNOWN_MOTION = Object.freeze({ movers: Object.freeze([]), all: true });

/** Vrai si l'un des `movers` ({ x, z }) est à portée de `lamp` (à plat ; une portée nulle est infinie). */
function inReach(lamp, movers) {
  if (lamp.distance === 0) return movers.length > 0;
  for (const mover of movers) {
    if (Math.hypot(mover.x - lamp.position.x, mover.z - lamp.position.z) < lamp.distance) return true;
  }
  return false;
}

/**
 * Éclaire les prochains rendus comme l'étage `floor` vu de `eye` : sa carte de zones, et ses
 * lampes (`floor.lamps`), jouées par les lumières de la scène. Les plus proches de l'œil
 * prennent les lumières à ombre ; leur ombre s'efface avec la distance (`RENDER.lampShadows.fade`),
 * si bien qu'elle est déjà presque partie quand une lampe plus proche prend sa place. Une
 * lampe garde sa lumière à ombre même éteinte : une lampe qui grésille ne fait pas sauter les
 * ombres de ses voisines. À rappeler avant chaque rendu : les lampes clignotent.
 *
 * `motion` dit ce qui bouge sur cet étage, pour ne refaire une ombre (six rendus de l'étage)
 * que s'il le faut : `movers`, les positions ({ x, z }) des objets mobiles (monstres, portes
 * qui pivotent, vantaux qui coulissent, objets en vol, rideau qui monte) ; `all`, quelque
 * chose a bougé ou changé sans qu'on sache où. L'ombre d'une lampe est refaite quand sa
 * lumière vient de prendre cette lampe (autre étage, autre œil), quand un objet mobile est à
 * sa portée ou l'était à l'appel précédent (pour effacer son ombre), ou quand `all` le dit.
 */
export function illuminate(floor, eye, motion = UNKNOWN_MOTION) {
  const { lamps } = floor;
  if (lamps.length > pointLights.length) {
    throw new Error(`étage ${floor.level.label} : ${lamps.length} lampes, ${pointLights.length} au plus (LIGHTS_PER_FLOOR)`);
  }
  uniforms.zoneMap.value = floor.zones.texture;
  uniforms.zoneMapSize.value.copy(floor.zones.size);
  ranked.length = 0;
  for (let i = 0; i < lamps.length; i++) {
    const entry = rankPool[i] ?? (rankPool[i] = { lamp: null, distance: 0 });
    entry.lamp = lamps[i];
    entry.distance = lamps[i].position.distanceTo(eye);
    ranked.push(entry);
  }
  ranked.sort(byDistance);
  const [fadeFrom, fadeTo] = RENDER.lampShadows.fade;
  for (let i = 0; i < pointLights.length; i++) {
    const light = pointLights[i];
    const lamp = ranked[i]?.lamp ?? null;
    uniforms.pointLightZones.value[i] = lamp?.zone ?? 0;
    light.intensity = lamp?.intensity ?? 0;
    if (lamp) {
      light.position.copy(lamp.position);
      light.color.copy(lamp.color);
      light.distance = lamp.distance;
      light.decay = lamp.decay;
    }
    if (!light.castShadow) continue;
    if (lamp) light.shadow.intensity = 1 - THREE.MathUtils.smoothstep(ranked[i].distance, fadeFrom, fadeTo);
    const near = lamp !== null && inReach(lamp, motion.movers);
    // Jamais remis à faux ici : c'est le rendu des ombres qui le consomme (WebGLShadowMap).
    if (motion.all || lamp !== shadowLamps[i] || near || moversWereNear[i]) light.shadow.needsUpdate = true;
    shadowLamps[i] = lamp;
    moversWereNear[i] = near;
  }
}

/** Retourne `source` où `search` est remplacé, ou échoue si three.js a changé ce code. */
function patch(source, search, replacement) {
  if (!source.includes(search)) throw new Error(`Shader three.js inattendu : « ${search} » introuvable`);
  return source.replace(search, () => replacement);
}

/**
 * Boucle des lumières ponctuelles : une lumière d'une autre zone que le point dessiné, ou hors
 * de portée (`getPointLightInfo` la dit alors invisible), ne coûte ni lecture d'ombre ni
 * modèle physique (`RE_Direct`). La boucle est déroulée par three.js : chaque lumière garde
 * son propre test.
 */
const POINT_LIGHT = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const POINT_LIGHT_END = `pointLightShadow.shadowCameraFar ) : 1.0;
\t\t#endif
\t\tRE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );`;
const LIGHTS_BEGIN = `${patch(patch(THREE.ShaderChunk.lights_fragment_begin, POINT_LIGHT, `${POINT_LIGHT}
\t\tdirectLight.visible = directLight.visible && abs( zoneHere - pointLightZones[ i ] ) < 0.5;
\t\tif ( directLight.visible ) {`), POINT_LIGHT_END, `${POINT_LIGHT_END}
\t\t}`)}
#if defined( RE_IndirectDiffuse )
	irradiance *= zoneAmbient;
#endif`;

function injectZones(shader) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = patch(patch(shader.vertexShader, '#include <common>', `#include <common>
varying vec3 vZoneWorld;
varying vec3 vZoneNormal;`), '#include <worldpos_vertex>', `#include <worldpos_vertex>
	vec4 zoneWorld = vec4( transformed, 1.0 );
	vec3 zoneNormal = objectNormal;
	#ifdef USE_INSTANCING
		zoneWorld = instanceMatrix * zoneWorld;
		zoneNormal = mat3( instanceMatrix ) * zoneNormal;
	#endif
	vZoneWorld = ( modelMatrix * zoneWorld ).xyz;
	vZoneNormal = mat3( modelMatrix ) * zoneNormal;`);
  shader.fragmentShader = patch(patch(patch(shader.fragmentShader, '#include <common>', `#include <common>
varying vec3 vZoneWorld;
varying vec3 vZoneNormal;
uniform sampler2D zoneMap;
uniform vec2 zoneMapSize;
uniform float nightVision;
#if NUM_POINT_LIGHTS > 0
	uniform float pointLightZones[ NUM_POINT_LIGHTS ];
#endif`), '#include <lights_fragment_begin>', `vec2 zoneFlat = vZoneNormal.xz;
	float zoneLean = length( zoneFlat );
	vec2 zonePoint = vZoneWorld.xz + ( zoneLean > 0.3 ? zoneFlat / zoneLean * 0.15 : vec2( 0.0 ) );
	vec4 zoneTexel = texture2D( zoneMap, zonePoint / zoneMapSize );
	float zoneHere = floor( zoneTexel.r * 255.0 + 0.5 );
	float zoneAmbient = max( zoneTexel.g, nightVision );
${LIGHTS_BEGIN}`), '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && defined( RE_IndirectDiffuse )
	radiance *= zoneAmbient;
	iblIrradiance = vec3( 0.0 );
#endif`);
}

/** Couleurs des reflets d'ambiance, du sol au plafond (linéaires) : un intérieur sombre sous un plafond clair. */
const REFLECTED = [new THREE.Color(0.02, 0.016, 0.014), new THREE.Color(0.07, 0.055, 0.045), new THREE.Color(0.3, 0.26, 0.2)];

/**
 * Reflets d'ambiance (`scene.environment`) : ce que renvoient le marbre, le vernis et le métal
 * quand aucune lampe ne s'y reflète, un plafond clair au-dessus de murs sombres, très flou.
 * C'est le pendant brillant de la lumière d'ambiance : le masque l'éteint avec elle dans les
 * pièces noires, et n'en garde que les reflets (l'éclairage diffus reste celui de la scène).
 */
export function buildReflections(renderer) {
  const geometry = new THREE.SphereGeometry(10, 24, 12);
  const { position } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const up = position.getY(i) / 10;
    if (up < 0) color.lerpColors(REFLECTED[1], REFLECTED[0], -up);
    else color.lerpColors(REFLECTED[1], REFLECTED[2], up * up);
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(new THREE.Scene().add(new THREE.Mesh(geometry, material)));
  generator.dispose();
  geometry.dispose();
  material.dispose();
  return texture;
}

/** Soumet au masque tous les matériaux éclairés (materials.js) de `object` et de ses descendants. */
export function applyZones(object) {
  object.traverse((child) => {
    for (const material of [child.material ?? []].flat()) {
      if (material.isMeshStandardMaterial) material.onBeforeCompile = injectZones;
    }
  });
}
