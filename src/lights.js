// Lumières de plafond : stables, capricieuses ou mourantes, sur le secours électrique.
// Le retour du courant (`setPower`) les rend franches et stables ; un monstre qui passe
// dessous les fait encore grésiller (`disturb`).
import * as THREE from 'three';
import { ATMOSPHERE, RENDER, WALL_HEIGHT } from './config.js';
import { cellCenter } from './grid.js';
import { Lamp } from './lighting.js';
import { flat } from './materials.js';
import { PLASTER_COLOR, haloTexture, neonTexture, shadeTexture } from './textures.js';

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
    housingFinish: 'brass',
    /** Rosace de plâtre au plafond, autour de la platine : deux disques en gradin. */
    rose: [new THREE.CylinderGeometry(0.34, 0.38, 0.02, 32), new THREE.CylinderGeometry(0.2, 0.24, 0.045, 32)],
    drop: 0.05,
    /** Taille du halo, relative à ATMOSPHERE.halo.size. */
    halo: [1, 1],
  },
  /** Réglette de néon du parking. */
  neon: {
    geometry: new THREE.BoxGeometry(1.2, 0.05, 0.25),
    texture: neonTexture,
    housing: new THREE.BoxGeometry(1.3, 0.06, 0.3),
    housingColor: 0x8a8c90,
    housingFinish: 'steel',
    drop: 0.03,
    halo: [2, 0.7],
  },
};
const housingMaterials = new Map();
const PLASTER = flat(PLASTER_COLOR, 'matte');

/**
 * Modes : `steady` ne clignote jamais de lui-même, `flicker` s'éteint par rafales, `dying`
 * reste éteint et ne s'allume que par rafales. `intensity` : puissance sur le secours électrique.
 */
export class FlickerLight {
  constructor({ cell, mode, color = 0xffe0b0, intensity = 9 }, group, style) {
    const c = cellCenter(...cell);
    const fixture = FIXTURES[style === 'parking' ? 'neon' : 'globe'];
    this.position = new THREE.Vector3(c.x, WALL_HEIGHT - 0.35, c.z);
    this.mode = mode;
    this.color = new THREE.Color(color);
    this.baseIntensity = intensity;
    this.powered = false;
    this.lamp = new Lamp(this.position, color, { distance: 12, decay: 1.6 });
    this.bulbMaterial = new THREE.MeshBasicMaterial({ color, map: fixture.texture() });
    const bulb = new THREE.Mesh(fixture.geometry, this.bulbMaterial);
    bulb.position.set(c.x, WALL_HEIGHT - fixture.drop, c.z);
    if (!housingMaterials.has(fixture)) housingMaterials.set(fixture, flat(fixture.housingColor, fixture.housingFinish));
    const housing = new THREE.Mesh(fixture.housing, housingMaterials.get(fixture));
    housing.position.set(c.x, WALL_HEIGHT - 0.02, c.z);
    // Halo : additif et sans écrire la profondeur, il ne cache rien ; murs et meubles le cachent.
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTexture(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    this.halo.position.set(c.x, WALL_HEIGHT - fixture.drop - 0.08, c.z);
    this.halo.scale.set(fixture.halo[0] * ATMOSPHERE.halo.size, fixture.halo[1] * ATMOSPHERE.halo.size, 1);
    group.add(bulb, housing, this.halo);
    for (const disc of fixture.rose ?? []) {
      const rose = new THREE.Mesh(disc, PLASTER);
      rose.position.set(c.x, WALL_HEIGHT - disc.parameters.height / 2, c.z);
      group.add(rose);
    }
    this.burst = 0;
    this.toggleIn = 0;
    this.nextBurst = rand(1, 6);
    this.calm = 0;
    this.setLit(mode !== 'dying');
  }

  /** Part de sa pleine puissance (sous courant) que la lampe donne en ce moment, de 0 à 1. */
  get glow() { return this.lamp.intensity / (this.baseIntensity * POWER_BOOST); }

  setLit(on) {
    this.isLit = on;
    this.lamp.intensity = on ? this.baseIntensity * (this.powered ? POWER_BOOST : 1) : 0;
    // Allumée, l'ampoule dépasse le blanc de l'écran : c'est ce qui la fait rayonner (bloom).
    if (on) this.bulbMaterial.color.copy(this.color).multiplyScalar(RENDER.bulbGlow * (this.powered ? 1 : 1 / POWER_BOOST));
    else this.bulbMaterial.color.copy(OFF_COLOR);
    const { opacity, emergencyOpacity } = ATMOSPHERE.halo;
    this.halo.material.opacity = on ? (this.powered ? opacity : emergencyOpacity) : 0;
  }

  /** Le courant revient : la lampe s'allume pour de bon, plus fort. */
  setPower(on) {
    this.powered = on;
    if (on) this.mode = 'steady';
    this.burst = 0;
    this.setLit(on || this.mode !== 'dying');
  }

  /**
   * Un monstre passe dessous : la lampe grésille, même sous courant, puis se calme un moment.
   * Renvoie vrai si une rafale commence (pour le grésillement).
   */
  disturb() {
    if (this.burst > 0 || this.calm > 0) return false;
    this.burst = rand(0.3, 0.8);
    this.calm = ATMOSPHERE.monsterFlicker.cooldown;
    return true;
  }

  /** `onBurst` est appelé au début de chaque rafale qu'elle déclenche d'elle-même (grésillement). */
  update(dt, onBurst) {
    this.calm -= dt;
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
    if (this.mode === 'steady') return;
    this.nextBurst -= dt;
    if (this.nextBurst > 0) return;
    const dying = this.mode === 'dying';
    this.burst = dying ? rand(0.1, 0.5) : rand(0.15, 0.7);
    this.nextBurst = dying ? rand(1.5, 5) : rand(3, 10);
    onBurst(this);
  }
}
