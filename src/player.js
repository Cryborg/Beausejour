// Joueur à la première personne : déplacement, allure, foulées et lampe torche.
import * as THREE from 'three';
import { ATMOSPHERE, FLASHLIGHT, GAIT, PLAYER } from './config.js';

export class Player {
  constructor(camera) {
    this.camera = camera;
    camera.rotation.order = 'YXZ';
    this.position = new THREE.Vector3();
    /** Hauteur du sol sous les pieds (m) : elle varie dans l'escalier. */
    this.ground = 0;
    this.velocity = new THREE.Vector2();
    this.yaw = 0;
    this.pitch = 0;
    this.crouch = 0; // hauteur des yeux, de 0 (debout) à 1 (accroupi), lissée
    this.crouching = false;
    this.gait = 'walk';
    this.strideLeft = GAIT.walk.stride / 2;
    this.bobPhase = 0;
    this.bobAmount = 0;
    /** Peur du moment, de 0 à 1 (game.js) : elle accélère et amplifie le souffle. */
    this.fear = 0;
    this.breathPhase = 0;

    // Lampe torche : intensité à zéro plutôt que masquée, pour ne pas recompiler les shaders.
    // Éteinte au départ : le joueur la ramasse sur le bureau de sa chambre (story.js).
    this.flashlight = new THREE.SpotLight(0xfff1d6, 0, 20, 0.45, 0.55, 1.4);
    this.flashlight.position.set(0.2, -0.15, 0.1);
    this.flashlight.target.position.set(0.05, -0.1, -1);
    // Toujours projetée (changer `castShadow` recompilerait tous les shaders), mais refaite à
    // la demande seulement (`requestFlashlightShadow`).
    this.flashlight.castShadow = true;
    this.flashlight.shadow.autoUpdate = false;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.shadow.camera.near = 0.1;
    this.flashlight.shadow.camera.far = 20;
    this.flashlight.shadow.bias = -0.002;
    camera.add(this.flashlight, this.flashlight.target);
    this.flashlightOn = false;
    /** Charge de la batterie de la lampe, de 0 (à plat) à 1. */
    this.battery = 1;
  }

  teleport(x, z, yaw = this.yaw, ground = 0) {
    this.position.set(x, 0, z);
    this.ground = ground;
    this.velocity.set(0, 0);
    this.crouching = false;
    this.yaw = yaw;
    this.pitch = 0;
    this.syncCamera();
  }

  /** Tourne le regard de `x` rad vers la droite et `y` rad vers le bas (Input.consumeLook). */
  look({ x, y }) {
    this.yaw -= x;
    this.pitch = THREE.MathUtils.clamp(this.pitch - y, -1.4, 1.4);
  }

  faceTowards(x, z) {
    this.yaw = Math.atan2(-(x - this.position.x), -(z - this.position.z));
    this.pitch = 0.1;
    this.syncCamera();
  }

  /** Allume ou éteint la lampe ; à plat, elle reste éteinte. */
  setFlashlight(on) {
    this.flashlightOn = on && this.battery > 0;
    this.#lightBeam();
  }

  /**
   * Demande l'ombre de la torche au prochain rendu de la scène, si elle éclaire : éteinte, son
   * ombre ne se voit pas, et la refaire coûterait un rendu de l'étage pour rien.
   */
  requestFlashlightShadow() {
    if (this.flashlight.intensity > 0) this.flashlight.shadow.needsUpdate = true;
  }

  /**
   * Allumée, la lampe use sa batterie pendant `dt` s (`time` : l'horloge du jeu, qui rythme le
   * vacillement d'une batterie faible). Renvoie vrai à l'instant où elle s'éteint, à plat.
   */
  drainFlashlight(dt, time) {
    if (!this.flashlightOn) return false;
    this.battery = Math.max(0, this.battery - dt / FLASHLIGHT.autonomy);
    this.flashlightOn = this.battery > 0;
    this.#lightBeam(time);
    return !this.flashlightOn;
  }

  /** Recharge la batterie pendant `dt` s (sur une prise). Renvoie vrai quand elle est pleine. */
  chargeFlashlight(dt) {
    this.battery = Math.min(1, this.battery + dt / FLASHLIGHT.charge);
    return this.battery === 1;
  }

  /**
   * Force du faisceau : pleine, puis, sous FLASHLIGHT.low, de plus en plus faible, avec des
   * baisses brèves de plus en plus fréquentes à mesure que la batterie se vide.
   */
  #lightBeam(time = 0) {
    const { intensity, low, dim } = FLASHLIGHT;
    if (!this.flashlightOn) {
      this.flashlight.intensity = 0;
      return;
    }
    const strength = Math.min(1, this.battery / low);
    const dip = strength < 1 && Math.sin(time * 31) * Math.sin(time * 4.3) > 0.55 + 0.4 * strength;
    this.flashlight.intensity = intensity * THREE.MathUtils.lerp(dim, 1, strength) * (dip ? 0.45 : 1);
  }

  /**
   * `onStep(gait, pace)` est appelé à chaque foulée : c'est elle qui fait du bruit. `pace` :
   * la vitesse réelle rapportée à celle de l'allure, de 0 à 1.
   */
  update(dt, input, grid, blockers, onStep) {
    // C (ou B) accroupit, un nouvel appui relève ; courir relève aussi, pour fuir sans y penser.
    if (input.consumePressed('KeyC', 'PadB')) this.crouching = !this.crouching;
    const running = input.isDown('ShiftLeft') || input.isDown('ShiftRight') || input.isDown('PadLT');
    if (running) this.crouching = false;
    this.gait = this.crouching ? 'crouch' : running ? 'run' : 'walk';

    // Jamais plus vite que l'allure, même en diagonale au clavier ; moins vite si le stick
    // n'est qu'à moitié poussé.
    const { forward, side } = input.move();
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let mx = -sin * forward + cos * side;
    let mz = -cos * forward - sin * side;
    const length = Math.hypot(mx, mz);
    if (length > 1) {
      mx /= length;
      mz /= length;
    }

    const { speed, stride } = GAIT[this.gait];
    const k = 1 - Math.exp(-14 * dt);
    this.velocity.x += (mx * speed - this.velocity.x) * k;
    this.velocity.y += (mz * speed - this.velocity.y) * k;

    const beforeX = this.position.x;
    const beforeZ = this.position.z;
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.y * dt;
    grid.resolveCircle(this.position, PLAYER.radius, blockers);
    this.ground = grid.heightAt(this.position.x, this.position.z);
    const moved = Math.hypot(this.position.x - beforeX, this.position.z - beforeZ);

    if (length > 0 && moved > 1e-4) {
      this.strideLeft -= moved;
      if (this.strideLeft <= 0) {
        // Plafonné : en quittant la course, on va un instant plus vite que la nouvelle allure.
        onStep(this.gait, Math.min(1, moved / dt / speed));
        this.strideLeft = stride;
      }
      this.bobPhase += (moved * Math.PI) / stride;
    }
    const smoothing = 1 - Math.exp(-10 * dt);
    this.crouch += (Number(this.crouching) - this.crouch) * smoothing;
    this.bobAmount += (Number(length > 0 && moved > 1e-4) - this.bobAmount) * smoothing;
    const { period, fearFactor } = ATMOSPHERE.breath;
    this.breathPhase += (dt * Math.PI * 2 * (1 + this.fear * (fearFactor - 1))) / period;
    this.syncCamera();
  }

  syncCamera() {
    const eye = THREE.MathUtils.lerp(PLAYER.eyeHeight, PLAYER.crouchEyeHeight, this.crouch);
    const bob = Math.abs(Math.sin(this.bobPhase)) * 0.045 * this.bobAmount;
    // Le souffle, à l'arrêt seulement : en marche, la foulée le couvre.
    const { height, fearFactor } = ATMOSPHERE.breath;
    const breath = Math.sin(this.breathPhase) * height * (1 + this.fear * (fearFactor - 1)) * (1 - this.bobAmount);
    this.camera.position.set(this.position.x, this.ground + eye + bob + breath, this.position.z);
    this.camera.rotation.set(this.pitch + breath * 0.15, this.yaw, Math.sin(this.bobPhase) * 0.004 * this.bobAmount);
  }
}
