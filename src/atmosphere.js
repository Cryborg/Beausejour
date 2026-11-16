// Poussière en suspension autour du joueur. Les grains sont fixes dans le monde (ils dérivent
// et tombent lentement) et se replient dans un cube qui suit l'œil : il y en a toujours autour
// de lui. Ils ne brillent que là où il y a de la lumière : dans le faisceau de la torche, et
// près d'un plafonnier allumé de la même pièce (carte de zones de lighting.js). Ailleurs ils
// restent invisibles, comme dans une pièce noire. Murs et meubles les cachent (test de
// profondeur) ; ils n'écrivent pas la profondeur et s'ajoutent à l'image (mélange additif).
import * as THREE from 'three';
import { ATMOSPHERE, LIGHTS_PER_FLOOR } from './config.js';
import { zoneMapUniforms } from './lighting.js';

const { count, range, size, opacity, nearFade, drift, beamRange, lampRadius } = ATMOSPHERE.dust;

const VERTEX = `
uniform vec3 origin;
uniform float time;
uniform float pointScale;
uniform vec3 beamOrigin;
uniform vec3 beamDirection;
uniform vec2 beamCone;
uniform float beamOn;
uniform vec3 lampPositions[ ${LIGHTS_PER_FLOOR} ];
uniform float lampPowers[ ${LIGHTS_PER_FLOOR} ];
uniform float lampZones[ ${LIGHTS_PER_FLOOR} ];
uniform sampler2D zoneMap;
uniform vec2 zoneMapSize;
attribute float seed;
varying float vLight;

void main() {
  // Dérive : une chute lente et un léger tournoiement propre à chaque grain.
  vec3 drifted = position + vec3( sin( time * 0.21 + seed * 6.28 ) * 0.25, -time * ${drift.toFixed(3)}, cos( time * 0.17 + seed * 9.1 ) * 0.25 );
  vec3 local = mod( drifted - origin + ${(range / 2).toFixed(2)}, ${range.toFixed(2)} ) - ${(range / 2).toFixed(2)};
  vec3 world = origin + local;

  vec3 toGrain = world - beamOrigin;
  float beamDistance = length( toGrain );
  float inCone = smoothstep( beamCone.x, beamCone.y, dot( toGrain / max( beamDistance, 0.001 ), beamDirection ) );
  float beamFade = 1.0 - clamp( beamDistance / ${beamRange.toFixed(1)}, 0.0, 1.0 );
  float light = beamOn * inCone * beamFade * beamFade * 1.6;

  float zone = floor( texture2D( zoneMap, world.xz / zoneMapSize ).r * 255.0 + 0.5 );
  for ( int i = 0; i < ${LIGHTS_PER_FLOOR}; i++ ) {
    float reach = 1.0 - clamp( distance( world, lampPositions[ i ] ) / ${lampRadius.toFixed(1)}, 0.0, 1.0 );
    light += lampPowers[ i ] * reach * reach * step( abs( zone - lampZones[ i ] ), 0.5 );
  }
  // Pas de grain qui surgisse au bord du cube, ni de grain énorme collé à l'œil.
  float edge = 1.0 - smoothstep( ${(range * 0.3).toFixed(2)}, ${(range * 0.5).toFixed(2)}, length( local ) );
  float near = smoothstep( ${nearFade[0].toFixed(2)}, ${nearFade[1].toFixed(2)}, length( local ) );
  vLight = light * edge * near * ( 0.5 + seed * 0.5 );

  vec4 view = modelViewMatrix * vec4( world, 1.0 );
  gl_Position = projectionMatrix * view;
  gl_PointSize = pointScale * ( 0.6 + seed * 0.8 ) / -view.z;
}
`;

const FRAGMENT = `
varying float vLight;

void main() {
  float d = length( gl_PointCoord - 0.5 );
  float alpha = vLight * ( 1.0 - smoothstep( 0.1, 0.5, d ) ) * ${opacity.toFixed(2)};
  if ( alpha < 0.003 ) discard;
  // L'image est linéaire jusqu'à la sortie (postprocess.js) : l'éclat réglé pour l'écran s'y convertit.
  gl_FragColor = vec4( pow( vec3( 1.0, 0.92, 0.8 ) * alpha, vec3( 2.2 ) ), 1.0 );
}
`;

const beamOrigin = new THREE.Vector3();
const beamTarget = new THREE.Vector3();

export class Dust {
  constructor(scene) {
    const positions = new Float32Array(count * 3).map(() => Math.random() * range);
    const seeds = new Float32Array(count).map(() => Math.random());
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    this.uniforms = {
      ...zoneMapUniforms,
      origin: { value: new THREE.Vector3() },
      time: { value: 0 },
      pointScale: { value: size },
      beamOrigin: { value: new THREE.Vector3() },
      beamDirection: { value: new THREE.Vector3(0, 0, -1) },
      beamCone: { value: new THREE.Vector2(1, 1) },
      beamOn: { value: 0 },
      lampPositions: { value: Array.from({ length: LIGHTS_PER_FLOOR }, () => new THREE.Vector3()) },
      lampPowers: { value: new Array(LIGHTS_PER_FLOOR).fill(0) },
      lampZones: { value: new Array(LIGHTS_PER_FLOOR).fill(0) },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geometry, material);
    // Les grains se replacent dans le shader : la boîte englobante de la géométrie ne dit rien.
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /**
   * Suit l'œil (`camera`) et la lumière de l'étage affiché : ses plafonniers (`floor.lights`,
   * FlickerLight) et la torche (`flashlight`, un SpotLight, éteint à intensité nulle).
   * `viewHeight` : hauteur du rendu en pixels, pour la taille des grains.
   */
  update(dt, camera, floor, flashlight, viewHeight) {
    const u = this.uniforms;
    u.time.value += dt;
    u.origin.value.copy(camera.position);
    u.pointScale.value = size * viewHeight / 720;
    u.beamOn.value = flashlight.intensity > 0 ? 1 : 0;
    flashlight.getWorldPosition(beamOrigin);
    flashlight.target.getWorldPosition(beamTarget);
    u.beamOrigin.value.copy(beamOrigin);
    u.beamDirection.value.subVectors(beamTarget, beamOrigin).normalize();
    u.beamCone.value.set(Math.cos(flashlight.angle), Math.cos(flashlight.angle * (1 - flashlight.penumbra)));
    for (let i = 0; i < LIGHTS_PER_FLOOR; i++) {
      const light = floor.lights[i];
      u.lampPowers.value[i] = light ? light.glow : 0;
      if (!light) continue;
      u.lampPositions.value[i].copy(light.position);
      u.lampZones.value[i] = light.lamp.zone;
    }
  }

  /** Cachée pendant le rendu des caméras de surveillance : elle entoure l'œil du joueur. */
  set visible(on) { this.points.visible = on; }
}
