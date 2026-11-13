// Lumières de plafond : stables, capricieuses ou mourantes, sur le secours électrique.
// Le retour du courant (`setPower`) les rend franches et stables.
import * as THREE from 'three';
import { WALL_HEIGHT } from './config.js';
import { cellCenter } from './grid.js';
import { neonTexture, shadeTexture } from './textures.js';

const rand = (a, b) => a + Math.random() * (b - a);
const OFF_COLOR = new THREE.Color(0x1d1d1f);
const POWER_BOOST = 1.6;

const FIXTURES = {
  /** Plafonnier d'hôtel : vasque de verre dépoli sous une platine de laiton. */
  globe: {
    geometry: new THREE.SphereGeometry(0.22, 10, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    texture: shadeTexture,
    housing: new THREE.CylinderGeometry(0.1, 0.1, 0.06, 10),
    housingColor: 0x8a6a28,
    drop: 0.05,
  },
  /** Réglette de néon du parking. */
  neon: {
    geometry: new THREE.BoxGeometry(1.2, 0.05, 0.25),
    texture: neonTexture,
    housing: new THREE.BoxGeometry(1.3, 0.06, 0.3),
    housingColor: 0x8a8c90,
    drop: 0.03,
  },
};
const housingMaterials = new Map();

/**
 * Modes : `steady` ne clignote jamais, `flicker` s'éteint par rafales, `dying` reste éteint
 * et ne s'allume que par rafales. `intensity` : puissance sur le secours électrique.
 */
export class FlickerLight {
  constructor({ cell, mode, color = 0xffe0b0, intensity = 7 }, group, style) {
    const c = cellCenter(...cell);
    const fixture = FIXTURES[style === 'parking' ? 'neon' : 'globe'];
    this.position = new THREE.Vector3(c.x, WALL_HEIGHT - 0.35, c.z);
    this.mode = mode;
    this.color = new THREE.Color(color);
    this.baseIntensity = intensity;
    this.powered = false;
    this.light = new THREE.PointLight(color, intensity, 12, 1.6);
    this.light.position.copy(this.position);
    this.bulbMaterial = new THREE.MeshBasicMaterial({ color, map: fixture.texture() });
    const bulb = new THREE.Mesh(fixture.geometry, this.bulbMaterial);
    bulb.position.set(c.x, WALL_HEIGHT - fixture.drop, c.z);
    if (!housingMaterials.has(fixture)) housingMaterials.set(fixture, new THREE.MeshLambertMaterial({ color: fixture.housingColor }));
    const housing = new THREE.Mesh(fixture.housing, housingMaterials.get(fixture));
    housing.position.set(c.x, WALL_HEIGHT - 0.02, c.z);
    group.add(this.light, bulb, housing);
    this.burst = 0;
    this.toggleIn = 0;
    this.nextBurst = rand(1, 6);
    this.setLit(mode !== 'dying');
  }

  setLit(on) {
    this.isLit = on;
    this.light.intensity = on ? this.baseIntensity * (this.powered ? POWER_BOOST : 1) : 0;
    this.bulbMaterial.color.copy(on ? this.color : OFF_COLOR);
  }

  /** Le courant revient : la lumière s'allume pour de bon, plus fort. */
  setPower(on) {
    this.powered = on;
    if (on) this.mode = 'steady';
    this.burst = 0;
    this.setLit(on || this.mode !== 'dying');
  }

  /** `onBurst` est appelé au début de chaque rafale (grésillement). */
  update(dt, onBurst) {
    if (this.mode === 'steady') return;
    if (this.burst > 0) {
      this.burst -= dt;
      this.toggleIn -= dt;
      if (this.toggleIn <= 0) {
        this.setLit(!this.isLit);
        this.toggleIn = rand(0.03, 0.12);
      }
      if (this.burst <= 0) this.setLit(this.mode !== 'dying');
      return;
    }
    this.nextBurst -= dt;
    if (this.nextBurst > 0) return;
    const dying = this.mode === 'dying';
    this.burst = dying ? rand(0.1, 0.5) : rand(0.15, 0.7);
    this.nextBurst = dying ? rand(1.5, 5) : rand(3, 10);
    onBurst(this);
  }
}
