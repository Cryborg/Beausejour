// Cabine d'ascenseur (cases « E » de la carte), portes coulissantes côté nord.
import * as THREE from 'three';
import { CELL, DOOR_HEIGHT, WALL_HEIGHT } from './config.js';
import { wallFace } from './grid.js';
import { Lamp } from './lighting.js';
import { flat, material } from './materials.js';
import * as P from './props.js';
import * as T from './textures.js';

const DOOR_SECONDS = 1.1;
/**
 * Baie des portes (m), centrée sur la cabine. Assez large pour qu'un personnage passe de
 * centre de case à centre de case sans frôler les piédroits (grid.canStep, WALKER_RADIUS).
 */
const OPENING = 2.8;
/** Recouvrement d'un vantail fermé derrière son piédroit. */
const OVERLAP = 0.05;
/** Faces des portes : la façade côté palier, les vantaux juste derrière, côté cabine. */
const FACADE = { back: -0.04, front: 0.02 };
/** Vantail : position, épaisseur, et largeur du joint de caoutchouc, prise sur l'inox. */
const LEAF = { at: 0.05, thickness: 0.05, seal: 0.02 };
/**
 * Plancher de la cabine, au-dessus de la moquette et de sa frise que world.js pose sur les cases
 * de l'ascenseur comme sur un couloir : à la même hauteur, elles scintilleraient.
 * Le seuil d'aluminium dépasse d'un centimètre.
 */
const CABIN_FLOOR_Y = 0.02;
const SILL_HEIGHT = CABIN_FLOOR_Y + 0.01;
/** Voyant du bouton d'appel, rouge tant que le courant n'est pas revenu (buildElevatorPanel). */
const LED = { ok: 0x20ff60 };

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
    const half = OPENING / 2;
    this.doorBox = { minX: this.center.x - half, maxX: this.center.x + half, minZ: minZ - 0.06, maxZ: minZ + 0.12 };
    this.openness = 0;
    this.target = 0;

    const metal = material({ map: T.metalTexture() });
    const cabinFloor = new THREE.Mesh(new THREE.PlaneGeometry(maxX - minX, CELL), metal);
    cabinFloor.rotation.x = -Math.PI / 2;
    cabinFloor.position.set(this.center.x, CABIN_FLOOR_Y, this.center.z);
    group.add(cabinFloor);
    /** Plafonnier de la cabine, toujours allumé. */
    this.lamp = new Lamp(new THREE.Vector3(this.center.x, WALL_HEIGHT - 0.4, this.center.z), 0xfff4dd, { distance: 5, decay: 1.5, intensity: 3 });
    group.add(P.block(0.6, 0.04, 0.6, new THREE.MeshBasicMaterial({ color: 0xfff4dd }), this.center.x, WALL_HEIGHT - 0.03, this.center.z));

    // Façade inox côté palier : deux piédroits pleins et un bandeau au-dessus de la baie.
    const facade = flat(0x5d636b, 'steel');
    const depth = FACADE.front - FACADE.back;
    const facadeZ = minZ + (FACADE.back + FACADE.front) / 2;
    const jambWidth = (maxX - minX - OPENING) / 2;
    const jambs = [minX + jambWidth / 2, maxX - jambWidth / 2].map((x) => P.block(jambWidth, WALL_HEIGHT, depth, facade, x, WALL_HEIGHT / 2, facadeZ));
    const header = P.block(OPENING, WALL_HEIGHT - DOOR_HEIGHT, depth, facade, this.center.x, (WALL_HEIGHT + DOOR_HEIGHT) / 2, facadeZ);
    group.add(...jambs, header);
    // Les piédroits arrêtent tout le monde, portes ouvertes ou non.
    for (const x of [minX, maxX - jambWidth]) {
      grid.addObstacle({ minX: x, maxX: x + jambWidth, minZ: minZ + FACADE.back, maxZ: minZ + FACADE.front, top: Infinity });
    }
    // Encadrement de la baie et seuil d'aluminium.
    const trim = flat(0x9aa1aa, 'steel');
    for (const side of [-1, 1]) group.add(P.block(0.06, DOOR_HEIGHT, 0.03, trim, this.center.x + side * (half + 0.03), DOOR_HEIGHT / 2, minZ + FACADE.back - 0.01));
    group.add(P.block(OPENING + 0.12, 0.06, 0.03, trim, this.center.x, DOOR_HEIGHT + 0.03, minZ + FACADE.back - 0.01));
    group.add(P.block(OPENING, SILL_HEIGHT, 0.16, trim, this.center.x, SILL_HEIGHT / 2, minZ + 0.03));

    // Deux vantaux qui se rejoignent au milieu et s'effacent derrière les piédroits (et dans
    // le mur au-delà, la baie étant plus large que les piédroits).
    this.leafWidth = half + OVERLAP;
    const leafMaterials = { steel: material({ map: T.brushedTexture() }), rubber: flat(0x151515, 'matte'), kick: flat(0x6f757d, 'steel') };
    this.leftDoor = this.#leaf(1, leafMaterials);
    this.rightDoor = this.#leaf(-1, leafMaterials);
    group.add(this.leftDoor, this.rightDoor);
    this.occluders = [this.leftDoor, this.rightDoor, ...jambs, header];

    // Les deux panneaux sur le mur à l'ouest de la cabine : face est dedans, face nord sur le palier.
    this.insidePanel = this.#mountPanel(group, true, wallFace(this.cellMinX - 1, this.cellZ, 'E'));
    this.outsidePanel = this.#mountPanel(group, false, wallFace(this.cellMinX - 1, this.cellZ, 'N'));
    this.#placeDoors();
  }

  /**
   * Vantail inox : joint de caoutchouc sur son chant de fermeture (côté `seam` : +1 à droite),
   * plinthe côté palier. L'inox s'arrête au joint : un chant commun aux deux scintillerait.
   */
  #leaf(seam, { steel, rubber, kick }) {
    const leaf = new THREE.Group();
    leaf.add(P.block(this.leafWidth - LEAF.seal, DOOR_HEIGHT, LEAF.thickness, steel, -seam * LEAF.seal / 2, DOOR_HEIGHT / 2, 0));
    leaf.add(P.block(LEAF.seal, DOOR_HEIGHT, LEAF.thickness + 0.006, rubber, seam * (this.leafWidth - LEAF.seal) / 2, DOOR_HEIGHT / 2, 0));
    leaf.add(P.block(this.leafWidth - 0.04, 0.22, 0.004, kick, 0, 0.14, -LEAF.thickness / 2 - 0.002));
    leaf.position.z = this.bounds.minZ + LEAF.at + LEAF.thickness / 2;
    return leaf;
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
    const slide = this.openness * (OPENING / 2);
    this.leftDoor.position.x = this.center.x - this.leafWidth / 2 - slide;
    this.rightDoor.position.x = this.center.x + this.leafWidth / 2 + slide;
  }
}
