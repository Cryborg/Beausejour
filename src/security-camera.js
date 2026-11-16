// Caméra de surveillance murale. Elle balaie seule d'un repère à l'autre ;
// prise en main depuis un ordinateur, elle pivote entre ces deux repères, s'incline et zoome.
import * as THREE from 'three';
import { cellCenter, wallFace } from './grid.js';
import { flat } from './materials.js';
import { block } from './props.js';

const SWEEP_SPEED = 0.18; // rad/s quand personne ne la pilote
const HOME_PITCH = -0.22;
const PITCH_RANGE = [-0.75, 0.15]; // inclinaison permise (rad)
const PAN_MARGIN = 0.12; // un peu de marge au-delà des deux repères (rad)
/** Champ vertical (degrés) : grand angle au repos, téléobjectif au zoom maximal. */
const WIDE_FOV = 70;
const NARROW_FOV = 7;
/** Format de l'image affichée sur l'écran de l'ordinateur. */
export const FEED_ASPECT = 4 / 3;

/** Écart angulaire signé le plus court de `from` vers `to`. */
function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class SecurityCamera {
  /** `from` et `to` : cases visées aux deux extrémités du pivotement ; `from` est la vue de départ. */
  constructor({ label, cell, face, y, from, to }, group) {
    this.label = label;
    const mount = wallFace(...cell, face);
    // Décollée du mur, dans la direction où regarde la face.
    const position = new THREE.Vector3(
      mount.x + Math.sin(mount.rotY) * 0.3, y, mount.z + Math.cos(mount.rotY) * 0.3);

    // Plan proche au-delà de la tête de la caméra, pour ne pas filmer son propre objectif.
    this.camera = new THREE.PerspectiveCamera(WIDE_FOV, FEED_ASPECT, 0.4, 60);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(position);

    const yawTo = ([cx, cz]) => {
      const c = cellCenter(cx, cz);
      return Math.atan2(-(c.x - position.x), -(c.z - position.z));
    };
    const start = yawTo(from);
    const span = angleDelta(start, yawTo(to));
    this.minYaw = Math.min(start, start + span) - PAN_MARGIN;
    this.maxYaw = Math.max(start, start + span) + PAN_MARGIN;
    this.yaw = start;
    this.pitch = HOME_PITCH;
    this.sweep = Math.sign(span);
    this.controlled = false;

    this.model = this.#buildModel(position, mount.rotY);
    group.add(this.model.root);
  }

  #buildModel(position, wallYaw) {
    const root = new THREE.Group();
    const dark = flat(0x2a2c30, 'steel');
    // Support fixé au mur, puis tête orientable.
    const arm = block(0.06, 0.06, 0.3, dark, -Math.sin(wallYaw) * 0.15, 0.05, -Math.cos(wallYaw) * 0.15);
    arm.rotation.y = wallYaw;
    root.add(arm);
    const head = new THREE.Group();
    head.add(block(0.18, 0.16, 0.34, flat(0xd8d6cf)));
    head.add(block(0.1, 0.1, 0.06, dark, 0, 0, -0.2));
    const led = block(0.03, 0.03, 0.03, new THREE.MeshBasicMaterial({ color: 0xff2020 }), 0.06, 0.06, -0.17);
    led.castShadow = false;
    head.add(led);
    head.rotation.order = 'YXZ';
    root.add(head);
    root.position.copy(position);
    return { root, head, led };
  }

  /** Grossissement par rapport au grand angle (1 au repos). */
  get magnification() {
    return Math.tan(THREE.MathUtils.degToRad(WIDE_FOV / 2)) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
  }

  /** Rapport du champ actuel au grand angle : ralentit la visée quand on zoome. */
  get fovRatio() { return this.camera.fov / WIDE_FOV; }

  /** Rend la main au balayage automatique, sans zoom, à l'inclinaison de départ. */
  release() {
    this.controlled = false;
    this.pitch = HOME_PITCH;
    this.#setFov(WIDE_FOV);
  }

  /** Pivote (`yaw`) et incline (`pitch`) de ces angles (rad), dans les limites du support. */
  aim(yaw, pitch) {
    this.yaw = THREE.MathUtils.clamp(this.yaw + yaw, this.minYaw, this.maxYaw);
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitch, ...PITCH_RANGE);
  }

  /** `factor` > 1 resserre le champ (zoom avant), < 1 l'élargit. */
  zoom(factor) {
    this.#setFov(THREE.MathUtils.clamp(this.camera.fov / factor, NARROW_FOV, WIDE_FOV));
  }

  update(dt, time) {
    if (!this.controlled) {
      this.yaw += this.sweep * SWEEP_SPEED * dt;
      if (this.yaw > this.maxYaw || this.yaw < this.minYaw) {
        this.sweep = -this.sweep;
        this.yaw = THREE.MathUtils.clamp(this.yaw, this.minYaw, this.maxYaw);
      }
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.model.head.rotation.set(this.pitch, this.yaw, 0);
    this.model.led.visible = Math.floor(time * 1.5) % 2 === 0;
  }

  /** Règle le cadrage pour l'écran de l'ordinateur ou pour le plein écran. */
  setAspect(aspect) {
    if (this.camera.aspect === aspect) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  #setFov(fov) {
    if (this.camera.fov === fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }
}
