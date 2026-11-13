// Cabine d'ascenseur (cases « E » de la carte), portes coulissantes côté nord.
import * as THREE from 'three';
import { CELL, WALL_HEIGHT } from './config.js';
import { wallFace } from './grid.js';
import * as P from './props.js';
import * as T from './textures.js';

const DOOR_SECONDS = 1.1;
const DOOR_HEIGHT = 2.6;
const LED = { locked: 0xff2020, ok: 0x20ff60 };

export class Elevator {
  constructor(grid, group) {
    const cells = grid.cellsOf('E');
    const xs = cells.map(([x]) => x);
    this.cellMinX = Math.min(...xs);
    this.cellMaxX = Math.max(...xs);
    this.cellZ = cells[0][1];
    const minX = this.cellMinX * CELL;
    const maxX = (this.cellMaxX + 1) * CELL;
    const minZ = this.cellZ * CELL;
    this.bounds = { minX, maxX, minZ, maxZ: minZ + CELL };
    this.center = { x: (minX + maxX) / 2, z: minZ + CELL / 2 };
    this.doorPosition = { x: this.center.x, y: 2, z: minZ };
    this.doorBox = { minX, maxX, minZ: minZ - 0.06, maxZ: minZ + 0.12 };
    this.openness = 0;
    this.target = 0;

    const metal = new THREE.MeshLambertMaterial({ map: T.metalTexture() });
    const cabinFloor = new THREE.Mesh(new THREE.PlaneGeometry(maxX - minX, CELL), metal);
    cabinFloor.rotation.x = -Math.PI / 2;
    cabinFloor.position.set(this.center.x, 0.01, this.center.z);
    group.add(cabinFloor);
    const lamp = new THREE.PointLight(0xfff4dd, 3, 5, 1.5);
    lamp.position.set(this.center.x, WALL_HEIGHT - 0.4, this.center.z);
    group.add(lamp, P.block(0.6, 0.04, 0.6, new THREE.MeshBasicMaterial({ color: 0xfff4dd }), this.center.x, WALL_HEIGHT - 0.03, this.center.z));

    // Portes logées dans l'épaisseur du mur, pour disparaître une fois ouvertes.
    this.halfWidth = (maxX - minX) / 2;
    const doorMaterial = P.lambert(0xffffff, { map: T.brushedTexture() });
    this.leftDoor = P.block(this.halfWidth, DOOR_HEIGHT, 0.08, doorMaterial, 0, DOOR_HEIGHT / 2, minZ + 0.06);
    this.rightDoor = P.block(this.halfWidth, DOOR_HEIGHT, 0.08, doorMaterial, 0, DOOR_HEIGHT / 2, minZ + 0.06);
    group.add(this.leftDoor, this.rightDoor);
    // Encadrement en inox côté palier : montants et linteau.
    const frame = P.lambert(0x6c727a);
    for (const x of [minX + 0.05, maxX - 0.05]) group.add(P.block(0.1, DOOR_HEIGHT + 0.1, 0.06, frame, x, (DOOR_HEIGHT + 0.1) / 2, minZ - 0.02));
    group.add(P.block(maxX - minX, 0.12, 0.06, frame, this.center.x, DOOR_HEIGHT + 0.06, minZ - 0.02));
    this.occluders = [this.leftDoor, this.rightDoor];

    this.insidePanel = this.#mountPanel(group, true, wallFace(this.cellMinX - 1, this.cellZ, 'E'));
    this.outsidePanel = this.#mountPanel(group, false, wallFace(this.cellMaxX + 1, this.cellZ, 'N'));
    this.#placeDoors();
  }

  #mountPanel(group, inside, { x, z, rotY }) {
    const panel = P.buildElevatorPanel(inside);
    panel.position.set(x, 1.3, z);
    panel.rotation.y = rotY;
    group.add(panel);
    return panel;
  }

  get isOpen() { return this.openness > 0.9; }

  containsCell(cx, cz) { return cz === this.cellZ && cx >= this.cellMinX && cx <= this.cellMaxX; }

  contains({ x, z }) {
    const b = this.bounds;
    return x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ;
  }

  open() { this.target = 1; }

  close() { this.target = 0; }

  /** Place les portes sans animation (arrivée à un étage). */
  snap(openness) {
    this.openness = openness;
    this.target = openness;
    this.#placeDoors();
  }

  setLed(state) { this.outsidePanel.userData.led.material.color.set(LED[state]); }

  /** Boîtes de collision actives : les portes tant qu'elles ne sont pas ouvertes. */
  blockers() { return this.isOpen ? [] : [this.doorBox]; }

  update(dt) {
    const delta = this.target - this.openness;
    if (delta === 0) return;
    this.openness += Math.sign(delta) * Math.min(Math.abs(delta), dt / DOOR_SECONDS);
    this.#placeDoors();
  }

  #placeDoors() {
    const slide = this.openness * this.halfWidth * 0.98;
    this.leftDoor.position.x = this.bounds.minX + this.halfWidth / 2 - slide;
    this.rightDoor.position.x = this.bounds.maxX - this.halfWidth / 2 + slide;
  }
}
