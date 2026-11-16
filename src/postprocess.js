// Post-traitement. La scène n'est plus dessinée droit sur l'écran : elle l'est en haute
// dynamique dans une image hors écran (les lumières y dépassent le blanc), puis passe par
// l'occlusion ambiante (ombre de contact), le bloom (les ampoules rayonnent) et la sortie, qui
// comprime les hautes lumières au lieu de les brûler et convertit vers l'écran. Réglages :
// RENDER de config.js.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RENDER } from './config.js';

const isTransparent = (object) => [object.material ?? []].flat().some((material) => material.transparent);

/**
 * Occlusion ambiante. Elle se calcule sur la profondeur et les normales des objets pleins :
 * ce qui est transparent (vitres, pluie, décalcomanies, halos) et la poussière n'y comptent
 * pas, sinon une vitre projetterait une ombre de contact sur ce qu'on voit à travers elle.
 */
class OcclusionPass extends GTAOPass {
  overrideVisibility() {
    this.scene.traverse((object) => {
      this._visibilityCache.set(object, object.visible);
      if (object.isPoints || object.isLine || object.isSprite || isTransparent(object)) object.visible = false;
    });
  }
}

export class PostProcess {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = RENDER.exposure;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: RENDER.samples });
    this.composer = new EffectComposer(renderer, target);
    this.scenePass = new RenderPass(scene, camera);
    this.occlusion = new OcclusionPass(scene, camera, 1, 1, undefined, { radius: RENDER.occlusion.radius });
    this.occlusion.blendIntensity = RENDER.occlusion.intensity;
    const { strength, radius, threshold } = RENDER.bloom;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), strength, radius, threshold);
    for (const pass of [this.scenePass, this.occlusion, this.bloom, new OutputPass()]) this.composer.addPass(pass);
  }

  /**
   * Image où la scène est dessinée : les shaders se compilent pour elle (`renderer.compile`),
   * pas pour l'écran, dont l'espace de couleur diffère.
   */
  get sceneTarget() { return this.composer.readBuffer; }

  setSize(width, height, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  /**
   * Dessine la scène vue de `camera` à l'écran. `effects` à faux : sans occlusion ni bloom
   * (la vision nocturne des caméras de surveillance, où tout dépasse le blanc). Un effet réglé
   * à zéro dans RENDER ne coûte rien : sa passe est sautée.
   */
  render(camera, { effects = true } = {}) {
    // Les ombres se calculent une fois, au rendu de la scène ; l'occlusion, qui la redessine, les garde.
    this.renderer.shadowMap.needsUpdate = true;
    this.scenePass.camera = camera;
    this.occlusion.camera = camera;
    this.occlusion.enabled = effects && RENDER.occlusion.intensity > 0;
    this.bloom.enabled = effects && RENDER.bloom.strength > 0;
    this.composer.render();
  }
}
