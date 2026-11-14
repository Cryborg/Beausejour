// Éclairage par pièce. Les lumières ponctuelles ne projettent pas d'ombre (six rendus
// chacune, trop coûteux) et traverseraient donc les murs : celle du couloir éclairerait les
// chambres. Chaque étage découpe sa carte en zones (pièces séparées par des murs ou des
// portes) ; une lumière n'éclaire que sa zone, et la lumière d'ambiance ne porte pas dans
// les pièces noires (`darkRooms` de levels.js). Le masque s'applique dans le shader de chaque
// matériau Lambert : il lit la zone de la case où tombe le point dessiné, un peu en avant de
// sa face (la face d'un mur appartient à la pièce qu'elle regarde). Seule la lampe torche,
// un projecteur, échappe au masque.
import * as THREE from 'three';
import { CELL, LIGHTS_PER_FLOOR } from './config.js';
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

/** Carte de zones de l'étage affiché, pour les shaders qui ne sont pas des matériaux Lambert (poussière). */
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
 * Lumières ponctuelles d'un groupe, dans l'ordre où le moteur de rendu les range (parcours en
 * profondeur, aucune ne projetant d'ombre) : c'est l'ordre de `pointLightZones` dans le shader.
 */
function pointLightsOf(group) {
  const lights = [];
  group.traverse((object) => { if (object.isPointLight) lights.push(object); });
  return lights;
}

/**
 * Active le masque de l'étage `floor` (sa carte de zones et ses lumières) pour les prochains
 * rendus. Chaque étage a exactement LIGHTS_PER_FLOOR lumières ponctuelles.
 */
export function useZones(floor) {
  const lights = pointLightsOf(floor.group);
  if (lights.length !== LIGHTS_PER_FLOOR) {
    throw new Error(`${floor.level.name} : ${lights.length} lumières ponctuelles, il en faut ${LIGHTS_PER_FLOOR}`);
  }
  uniforms.zoneMap.value = floor.zones.texture;
  uniforms.zoneMapSize.value.copy(floor.zones.size);
  lights.forEach((light, i) => { uniforms.pointLightZones.value[i] = light.userData.zone ?? 0; });
}

/** Retourne `source` où `search` est remplacé, ou échoue si three.js a changé ce code. */
function patch(source, search, replacement) {
  if (!source.includes(search)) throw new Error(`Shader three.js inattendu : « ${search} » introuvable`);
  return source.replace(search, () => replacement);
}

const POINT_LIGHT = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const LIGHTS_BEGIN = `${patch(THREE.ShaderChunk.lights_fragment_begin, POINT_LIGHT,
  `${POINT_LIGHT}\n\t\tdirectLight.color *= step( abs( zoneHere - pointLightZones[ i ] ), 0.5 );`)}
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
  shader.fragmentShader = patch(patch(shader.fragmentShader, '#include <common>', `#include <common>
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
${LIGHTS_BEGIN}`);
}

/** Soumet au masque tous les matériaux Lambert de `object` et de ses descendants. */
export function applyZones(object) {
  object.traverse((child) => {
    for (const material of [child.material ?? []].flat()) {
      if (material.isMeshLambertMaterial) material.onBeforeCompile = injectZones;
    }
  });
}
