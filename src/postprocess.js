// Post-traitement. La scène n'est plus dessinée droit sur l'écran : elle l'est en haute
// dynamique dans une image hors écran (les lumières y dépassent le blanc), puis passe par
// l'occlusion ambiante (ombre de contact), le bloom (les ampoules rayonnent) et la sortie, qui
// comprime les hautes lumières au lieu de les brûler et convertit vers l'écran. Réglages :
// RENDER de config.js.
//
// La chaîne est tenue à la main, sans EffectComposer : la scène se dessine une seule fois,
// dans `sceneTarget` (anticrénelée), dont l'occlusion lit la profondeur. Rien d'autre ne s'y
// dessine : chaque rendu qui finit dans une cible multi-échantillonnée en fait résoudre de
// nouveau tous les échantillons, couleur et profondeur. Les effets travaillent donc dans
// `workTarget`, sans anticrénelage : l'occlusion y copie la scène et s'y mêle, le bloom s'y
// ajoute, puis la sortie l'envoie à l'écran.
import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RENDER } from './config.js';

export class PostProcess {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = RENDER.exposure;
    /**
     * Image où la scène est dessinée, anticrénelée. Sa profondeur est une texture (three.js la
     * résout de l'image multi-échantillonnée) : l'occlusion la lit. Les shaders se compilent
     * pour cette image (`renderer.compile`), pas pour l'écran, dont l'espace de couleur diffère.
     */
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: RENDER.samples,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    /** Image où travaillent les effets, sans anticrénelage ni profondeur. */
    this.workTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    const { radius, samples, denoise, intensity } = RENDER.occlusion;
    // Occlusion calculée sur la profondeur de la scène, normales reconstruites depuis elle. Ce
    // qui n'écrit pas la profondeur (vitres, décalcomanies, halos, poussière) n'y compte donc
    // pas. La passe est créée sans profondeur, puis branchée sur celle de la scène : passée au
    // constructeur, three r170 y lit une cible de normales qu'il n'a pas créée (`setGBuffer`).
    // Sa sortie par défaut copie la scène dans l'image de travail, puis l'y assombrit.
    this.occlusion = new GTAOPass(null, camera, 1, 1, undefined, { radius, samples }, { samples: denoise });
    this.occlusion.setGBuffer(this.sceneTarget.depthTexture);
    this.occlusion.blendIntensity = intensity;
    const { strength, radius: bloomRadius, threshold } = RENDER.bloom;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), strength, bloomRadius, threshold);
    this.output = new OutputPass();
    this.output.renderToScreen = true;
  }

  /** Taille de l'image, en pixels du rendu (ceux du canvas). L'occlusion se calcule à `RENDER.occlusion.scale`. */
  setSize(width, height) {
    this.sceneTarget.setSize(width, height);
    this.workTarget.setSize(width, height);
    const { scale } = RENDER.occlusion;
    this.occlusion.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    this.bloom.setSize(width, height);
  }

  /**
   * Dessine la scène vue de `camera` à l'écran. `effects` à faux : sans occlusion ni bloom
   * (la vision nocturne des caméras de surveillance, où tout dépasse le blanc). Un effet réglé
   * à zéro dans RENDER ne coûte rien : sa passe est sautée.
   */
  render(camera, { effects = true } = {}) {
    const { renderer, sceneTarget } = this;
    // Les ombres se calculent une fois par image, à ce rendu de la scène (lighting.js décide
    // lesquelles sont à refaire).
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(sceneTarget);
    renderer.render(this.scene, camera);
    const occlusion = effects && RENDER.occlusion.intensity > 0;
    const bloom = effects && RENDER.bloom.strength > 0;
    if (!occlusion && !bloom) {
      this.output.render(renderer, null, sceneTarget);
      return;
    }
    const { workTarget } = this;
    if (occlusion) {
      this.occlusion.camera = camera;
      this.occlusion.render(renderer, workTarget, sceneTarget);
    } else {
      this.#copy(sceneTarget, workTarget);
    }
    if (bloom) this.bloom.render(renderer, null, workTarget);
    this.output.render(renderer, null, workTarget);
  }

  /** Copie l'image de `source` dans `target`, sans mélange (le matériau de copie de l'occlusion). */
  #copy(source, target) {
    const { copyMaterial } = this.occlusion;
    copyMaterial.uniforms.tDiffuse.value = source.texture;
    copyMaterial.blending = THREE.NoBlending;
    this.occlusion.renderPass(this.renderer, copyMaterial, target);
  }
}
