// Boucle de jeu et machine à états : titre, jeu, fenêtre (note, clavier), caméra de
// surveillance, cinématique (ascenseur), pause, mort, victoire. Tous les étages vivent en
// même temps (leurs monstres rôdent et entendent les téléphones) ; seul celui du joueur
// est dessiné et s'entend.
import * as THREE from 'three';
import { ATMOSPHERE, FLASHLIGHT, GAIT, INVENTORY, NOISE, PHONE, PLAYER, RENDER, SHUTTER, THROW, WALL_HEIGHT } from './config.js';
import { Dust } from './atmosphere.js';
import { ITEMS, Inventory } from './inventory.js';
import { LEVELS, START_FLOOR } from './levels.js';
import { buildFloor, cullRooms, drawAlarmDial, updateClocks, updateRain } from './world.js';
import { Grid, cellCenter, toCell } from './grid.js';
import { THROWABLES, buildShards } from './props.js';
import { AudioEngine } from './audio.js';
import { Voice } from './voice.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Player } from './player.js';
import { Monster, catcherOf, emitNoise, gaitOf, phoneRing, updateMonsters } from './monster.js';
import { MonsterView } from './monster-view.js';
import { buildCharacter } from './characters.js';
import { Elevator } from './elevator.js';
import { SecurityCamera, FEED_ASPECT } from './security-camera.js';
import { installStory } from './story.js';
import { ALARM_TIME, TECH_CODE, drawPuzzle } from './puzzle.js';
import { clearSave, writeSave } from './save.js';
import { TitleMenu } from './title-menu.js';
import { applyZones, buildReflections, buildZoneMap, illuminate, installLights, setNightVision } from './lighting.js';
import { PostProcess } from './postprocess.js';
import { ResolutionRegulator, allowedPixelRatio } from './resolution.js';
import { GpuTimer } from './gpu-timer.js';
import { FrameRate } from './frame-rate.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const SCREEN_CENTER = new THREE.Vector2(0, 0);
const BACKGROUND = 0x020203;
/** États où le monde vit : les monstres bougent et peuvent attraper le joueur. */
const ACTIVE_STATES = new Set(['play', 'overlay', 'camera']);
/** États où un écran plein cadre attend un choix : la croix de la manette parcourt ses boutons. */
const MENU_STATES = new Set(['title', 'paused', 'dead', 'won']);
/** Vision nocturne des caméras : plus de lumière ambiante, brouillard repoussé. */
const NIGHT_VISION = { sky: new THREE.Color(0xffffff), ground: new THREE.Color(0x777777), intensity: 9, fogFar: 40 };
const CAMERA_TURN_SPEED = 0.9; // rad/s au clavier, sans zoom
const CAMERA_ZOOM_SPEED = 1.6; // au clavier : le zoom est multiplié par e^1,6 par seconde
const WHEEL_ZOOM = 0.003; // par pixel de molette (un cran grossit d'environ 35 %)
const MONITOR_RANGE = 7; // distance (m) sous laquelle l'écran de surveillance s'anime
const KEYPAD_DIGITS = '0123456789';

export class Game {
  /**
   * Quelque chose a changé dans le décor sans qu'on sache où (un objet pris, un levier, un
   * étage rechargé) : toutes les ombres des lampes sont à refaire au prochain rendu.
   */
  #sceneChanged = true;

  /** Ce qui bouge sur l'étage éclairé, pour les ombres des lampes (`illuminate`) : refait à chaque rendu. */
  #motion = { movers: [], all: true };

  /** Position de chaque monstre au dernier rendu de son étage ({ x, z }, créée une fois par monstre). */
  #monsterSeenAt = new Map();

  /** `models` : modèles 3D déjà chargés (models.js), posés dans les étages. */
  constructor(canvas, models) {
    // Pas d'anticrénelage du canvas : l'image y arrive déjà lissée par le post-traitement.
    // Sa résolution, elle, suit la machine (`#resize`, resolution.js).
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.regulator = new ResolutionRegulator();
    /** Temps de la carte graphique par image (`gpuTimer.last`, en secondes, ou null sans mesure). */
    this.gpuTimer = new GpuTimer(this.renderer.getContext());
    /** Cadence que le joueur peut afficher à l'écran (touche I). */
    this.frameRate = new FrameRate();
    this.renderer.shadowMap.enabled = true;
    // Une image peut compter plusieurs rendus de la scène (l'écran de surveillance) : les
    // ombres ne se recalculent qu'à la demande (`shadowMap.needsUpdate`), une fois par rendu,
    // et seulement celles qui en ont besoin (`illuminate`).
    this.renderer.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKGROUND);
    this.scene.fog = new THREE.Fog(BACKGROUND, 2, 22);
    this.scene.environment = buildReflections(this.renderer);
    this.scene.environmentIntensity = RENDER.reflections;
    this.ambient = new THREE.HemisphereLight(0x34405a, 0x0b0a08, 0.55);
    this.scene.add(this.ambient);
    installLights(this.scene);
    /** Point d'où une caméra de surveillance filme (vecteur de travail). */
    this.viewpoint = new THREE.Vector3();
    this.securityFeed = new THREE.WebGLRenderTarget(160, 120);
    // Plan proche à 10 cm (le joueur ne s'approche pas plus d'un mur) : la profondeur gagne en
    // précision, tapis et décalcomanies ne scintillent pas avec le sol.
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.1, 60);
    this.scene.add(this.camera);
    this.post = new PostProcess(this.renderer, this.scene, this.camera);
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = PLAYER.reach;
    this.forward = new THREE.Vector3();

    this.audio = new AudioEngine();
    this.hud = new Hud();
    this.voice = new Voice(this.audio, this.hud);
    this.input = new Input(canvas);
    this.input.onDeviceChange = (pad) => this.hud.setPadMode(pad);
    this.input.onPadChange = (pad) => this.#onPadChange(pad);
    this.hud.setPadNames(this.input.padNames);
    this.player = new Player(this.camera);
    this.dust = new Dust(this.scene);
    this.models = models;
    const grids = LEVELS.map((level) => new Grid(level.map));
    const labels = LEVELS.map((level) => level.label);
    this.floors = LEVELS.map((level, index) => this.#createFloor(level, { grids, labels, index }));
    this.security = this.#installSecurity();
    this.audio.occlusion = (pos) =>
      this.floor.grid.wallsBetween(this.camera.position.x, this.camera.position.z, pos.x, pos.z);

    this.state = 'title';
    this.resumeState = 'play';
    this.overlay = null;
    /** Ce que le joueur a sur lui, case par case (voir inventory.js). */
    this.inventory = new Inventory(INVENTORY.slots);
    this.projectiles = [];
    /** Animations en cours (`tween`). */
    this.tweens = [];
    this.noiseLevel = 0;
    /**
     * La lampe en charge : `{ socket, wasOn }`, la prise où elle est branchée (un objet de
     * `floor.sockets`) et si elle était allumée avant ; null quand elle ne charge pas.
     */
    this.charging = null;
    /** Vrai une fois le joueur prévenu que la batterie faiblit, jusqu'à la prochaine recharge. */
    this.lowBatteryWarned = false;
    this.powered = false;
    this.stats = { deaths: 0, thrown: 0, startedAt: 0 };
    /** Emplacement du profil qui joue (save.js), choisi à l'écran titre ; null sans stockage. */
    this.profile = null;
    this.#setFloor(this.floors[START_FLOOR]);
    this.story = installStory(this);
    this.#placeAtSpawn();
    this.#warmUp();
    this.#bindUi();
    this.#resize();
    window.addEventListener('resize', () => this.#resize());
  }

  start() {
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.#frame());
  }

  #createFloor(level, context) {
    const floor = buildFloor(level, this.models, context);
    floor.index = context.index;
    floor.elevator = new Elevator(floor.grid, floor.group);
    floor.occluders.push(...floor.elevator.occluders);
    floor.passable = (cx, cz) =>
      floor.grid.walkable(cx, cz) && (floor.elevator.isOpen || !floor.elevator.containsCell(cx, cz));
    const world = { grid: floor.grid, passable: floor.passable, beds: floor.beds, seats: floor.seats };
    /** Ce qu'on voit et entend des monstres de l'étage (MonsterView), un par monstre. */
    floor.monsterViews = level.monsters.map((def) => {
      // Le corps d'abord : il tire au hasard ses dents et ses mèches avant que le monstre ne
      // tire ses délais. À graine fixe (tools/comparer-rendu.mjs), chacun garde les siens.
      const body = buildCharacter(def.look, gaitOf(def));
      return new MonsterView(new Monster({ ...def, ...world }), body, { group: floor.group, audio: this.audio });
    });
    floor.monsters = floor.monsterViews.map((view) => view.monster);
    floor.zones = buildZoneMap(floor.grid, level.darkRooms);
    /** Tout ce qui éclaire l'étage (lighting.js) : ses plafonniers et la cabine de l'ascenseur. */
    floor.lamps = [...floor.lights.map((light) => light.lamp), floor.elevator.lamp];
    for (const lamp of floor.lamps) lamp.zone = floor.zones.zoneOf(toCell(lamp.position.x), toCell(lamp.position.z));
    applyZones(floor.group);
    const spawn = floor.spawnCell ? cellCenter(...floor.spawnCell) : floor.elevator.center;
    floor.spawn = { x: spawn.x, z: spawn.z, yaw: level.spawnYaw ?? 0 };
    floor.interactables = [];
    floor.triggers = [];
    this.scene.add(floor.group);
    return floor;
  }

  /**
   * Caméras de tous les étages, consultées depuis l'unique console du PC sécurité : son
   * écran affiche en direct la caméra choisie (`current`).
   */
  #installSecurity() {
    // Le libellé à l'écran dit l'étage filmé : « CAM 3 · 2E ÉTAGE · COULOIR ».
    const cameras = this.floors
      .flatMap((floor) => (floor.level.securityCameras ?? []).map((def) => ({ def, floor })))
      .map(({ def, floor }, i) => {
        const label = `CAM ${i + 1} · ${floor.level.name.toUpperCase()} · ${def.place}`;
        return Object.assign(new SecurityCamera({ ...def, label }, floor.group), { floor });
      });
    const home = this.floors.find((floor) => floor.props.has('monitor'));
    const screen = home.props.get('monitor').userData.screen;
    screen.material.map = this.securityFeed.texture;
    screen.material.color.set(0x9dffb0); // teinte de vision nocturne, comme en plein écran
    screen.material.needsUpdate = true;
    return {
      cameras,
      home,
      index: 0,
      monitorPosition: screen.getWorldPosition(new THREE.Vector3()),
      get current() { return this.cameras[this.index]; },
    };
  }

  /**
   * Prépare la carte graphique avant la partie : chaque étage est vraiment rendu une fois,
   * entier (pièces fermées et objets que le scénario montrera plus tard compris), ombres
   * comprises, dans l'image hors écran de la scène (postprocess.js), qui ne fait encore qu'un
   * pixel : le coût est dans la compilation et l'envoi, pas dans les pixels. Le test du champ
   * de vision est suspendu le temps du rendu : chaque passe, ombres comprises, dessine tout
   * l'étage, et chaque variante de programme sert au moins une fois (une ombre de torche ne
   * dessine sinon que ce qui est dans son cône). Chaque programme est ainsi compilé, chaque
   * géométrie et chaque texture envoyée, chaque matrice du monde calculée. Sans lui, tout cela
   * se ferait au premier regard, en pleine partie : des images de 40 à 100 ms en arrivant sur
   * un étage ou en ouvrant une pièce (`renderer.compile` ne suffit pas : il ne voit que ce qui
   * est visible, n'envoie aucune texture et ignore les ombres). Rien de l'état du jeu ne
   * change. Durée, en millisecondes : `warmUpMs`.
   */
  #warmUp() {
    const started = performance.now();
    const { renderer } = this;
    const current = this.floor;
    renderer.setRenderTarget(this.post.sceneTarget);
    for (const floor of this.floors) {
      this.#showOnly(floor);
      const hidden = [];
      const culled = [];
      floor.group.traverse((object) => {
        if (!object.visible) hidden.push(object);
        if (object.frustumCulled) culled.push(object);
      });
      for (const object of hidden) object.visible = true;
      for (const object of culled) object.frustumCulled = false;
      // Éteinte, la torche ne demande pas son ombre (`requestFlashlightShadow`) : sa passe
      // serait compilée en pleine partie.
      this.player.flashlight.shadow.needsUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.render(this.scene, this.camera);
      for (const object of hidden) object.visible = false;
      for (const object of culled) object.frustumCulled = true;
    }
    renderer.setRenderTarget(null);
    this.#showOnly(current);
    this.warmUpMs = performance.now() - started;
  }

  /**
   * Affiche l'étage `floor` seul, avec les seules pièces que voit `eye` (l'œil du joueur, à
   * défaut), et l'éclaire pour lui, torche comprise. `changed` : quelque chose a changé dans le
   * décor sans qu'on sache où, toutes les ombres des lampes sont à refaire. À appeler avant
   * chaque rendu de la scène : une image peut en compter deux, d'étages différents (l'écran de
   * surveillance), et l'ombre de la torche se refait à chacun.
   */
  #showOnly(floor, eye = this.camera.position, changed = true) {
    for (const f of this.floors) f.group.visible = f === floor;
    const roomsChanged = cullRooms(floor, eye);
    illuminate(floor, eye, this.#motionOf(floor, changed || roomsChanged));
    this.player.requestFlashlightShadow();
  }

  /**
   * Ce qui bouge sur l'étage `floor` (lighting.js) : ses monstres qui se sont déplacés depuis
   * le rendu précédent de l'étage, les portes qui pivotent, les vantaux de l'ascenseur qui
   * coulissent, le rideau qui monte, les objets lancés en vol. Un monstre sur place (aux
   * aguets, endormi) n'y compte pas : s'il remue les bras, son ombre reste figée, c'est
   * accepté. `all` : tout est à refaire. Le même objet sert à chaque rendu.
   */
  #motionOf(floor, all) {
    const motion = this.#motion;
    const { movers } = motion;
    motion.all = all;
    movers.length = 0;
    for (const monster of floor.monsters) {
      const { x, z } = monster.position;
      let seen = this.#monsterSeenAt.get(monster);
      if (!seen) this.#monsterSeenAt.set(monster, (seen = { x: NaN, z: NaN }));
      if (seen.x === x && seen.z === z) continue;
      seen.x = x;
      seen.z = z;
      movers.push(monster.position);
    }
    for (const door of floor.doors) {
      if (door.openness !== door.target) movers.push(door.position);
    }
    const { elevator, shutter } = floor;
    if (elevator.openness !== elevator.target) movers.push(elevator.doorPosition);
    if (shutter?.opening && shutter.openness < 1) movers.push(shutter.object.position);
    if (floor === this.floor) {
      for (const projectile of this.projectiles) movers.push(projectile.mesh.position);
    }
    return motion;
  }

  // --- API utilisée par le scénario ------------------------------------------

  addInteractable(floor, object, { label, use }) {
    const entry = { floor, object, label, use };
    object.traverse((child) => { child.userData.interactable = entry; });
    floor.interactables.push(entry);
    return entry;
  }

  removeInteractable(entry, { keepObject = false } = {}) {
    this.#sceneChanged = true;
    const list = entry.floor.interactables;
    list.splice(list.indexOf(entry), 1);
    if (!keepObject) entry.object.removeFromParent();
    else entry.object.traverse((child) => { delete child.userData.interactable; });
  }

  /** Appelle `fn` une seule fois quand le joueur entre dans le rectangle de cases. */
  addTrigger(floor, rect, fn) { floor.triggers.push({ rect, fn }); }

  /**
   * Un bruit de rayon `radius` (m) sur l'étage `floor` (celui du joueur par défaut). Ceux du
   * joueur (`fromPlayer`) alimentent la jauge de bruit, un bruit alarmant (`alarming`) fait
   * accourir les monstres qui l'entendent, `throughWalls` ignore les murs (sonnerie).
   */
  emitNoise(pos, radius, { floor = this.floor, fromPlayer = false, alarming = false, throughWalls = false } = {}) {
    if (fromPlayer) this.noiseLevel = Math.max(this.noiseLevel, clamp01(radius / GAIT.run.noise));
    emitNoise(floor.monsters, { x: pos.x, z: pos.z, radius, alarming, throughWalls });
  }

  /**
   * Le joueur ouvre ou ferme une porte : ça s'entend un peu. Le bruit part du battant, pas du
   * joueur : c'est vers la porte qu'accourt un monstre qui l'entend. Sur le plan du battant,
   * il s'entend sans mur des deux côtés (`Grid.wallsBetween`).
   */
  toggleDoor(door) {
    if (door.isOpen) door.close();
    else door.open();
    this.audio.door(door.isOpen);
    this.emitNoise(door.position, NOISE.door, { fromPlayer: true });
  }

  /**
   * Branche la lampe sur la prise `socket` (un objet de `floor.sockets`) : éteinte, elle se
   * recharge tant que le joueur reste à portée du cordon (FLASHLIGHT.cord). Le clic s'entend
   * un peu, comme celui de l'interrupteur.
   */
  plugFlashlight(socket) {
    this.#stopCharging();
    this.charging = { socket, wasOn: this.player.flashlightOn };
    this.player.setFlashlight(false);
    this.#clickFlashlight(socket.position);
  }

  /** Débranche la lampe, qui se rallume si elle était allumée quand on l'a branchée. */
  unplugFlashlight() {
    const { position } = this.charging.socket;
    this.#stopCharging();
    this.#clickFlashlight(position);
  }

  /** Fin de la charge, sans un bruit : la lampe redevient ce qu'elle était avant d'être branchée. */
  #stopCharging() {
    if (!this.charging) return;
    const { wasOn } = this.charging;
    this.charging = null;
    this.player.setFlashlight(wasOn);
  }

  /** Le clic de la lampe (interrupteur, prise), au point `at`. */
  #clickFlashlight(at) {
    this.audio.click();
    this.emitNoise(at, NOISE.flashlight, { fromPlayer: true });
  }

  /** Allume ou éteint la lampe ; en charge, la débranche allumée ; à plat, il n'y a que le clic. */
  #toggleFlashlight() {
    const { player } = this;
    if (this.charging) {
      this.charging.wasOn = true;
      this.unplugFlashlight();
      return;
    }
    if (player.battery === 0) this.hud.toast('La batterie de la lampe est à plat. Recharge-la sur une prise de courant.', 4);
    else player.setFlashlight(!player.flashlightOn);
    this.#clickFlashlight(player.position);
  }

  /**
   * La lampe s'use allumée et se recharge branchée ; pleine, ou le joueur parti trop loin de
   * la prise, elle se débranche.
   */
  #updateFlashlight(dt, time) {
    const { player, hud } = this;
    if (this.charging) {
      const { x, z } = this.charging.socket.position;
      if (Math.hypot(player.position.x - x, player.position.z - z) > FLASHLIGHT.cord) {
        this.unplugFlashlight();
        hud.toast('Tu t\'éloignes de la prise : la lampe se débranche.', 3);
      } else if (player.chargeFlashlight(dt)) {
        this.unplugFlashlight();
        hud.toast('La lampe est chargée.', 3);
      }
      if (player.battery > FLASHLIGHT.low) this.lowBatteryWarned = false;
      return;
    }
    if (player.drainFlashlight(dt, time)) {
      hud.toast('La lampe s\'éteint : batterie à plat. Recharge-la sur une prise de courant.', 5);
    } else if (player.flashlightOn && player.battery < FLASHLIGHT.low && !this.lowBatteryWarned) {
      this.lowBatteryWarned = true;
      hud.toast('La lampe faiblit. Recharge-la sur une prise de courant : il y en a dans chaque chambre.', 5);
    }
  }

  /** Prend la main sur les caméras de l'hôtel depuis la console, sur la dernière consultée. */
  enterCamera() {
    this.state = 'camera';
    this.hud.setPrompt('');
    this.hud.setCameraMode(true, this.security.cameras.length > 1);
    this.#controlCamera(this.security.index);
    this.audio.click();
  }

  openNote(title, body) {
    this.state = 'overlay';
    this.overlay = { kind: 'note' };
    this.hud.setPrompt('');
    this.hud.showNote(title, body);
  }

  /**
   * Clavier à chiffres (digicode, coffre, téléphone). `label` s'affiche au-dessus, `length`
   * chiffres au plus. Entrée appelle `submit(code)` : vrai ferme le clavier, faux le fait
   * clignoter en erreur et l'efface.
   */
  openKeypad({ label, length = 4, submit, onKey = null }) {
    this.state = 'overlay';
    // À la manette, on fait défiler les chiffres jusqu'à celui voulu (`pick`), puis on le tape.
    this.overlay = { kind: 'keypad', code: '', label, length, submit, onKey, pick: 0, error: false };
    this.hud.setPrompt('');
    this.#showKeypad();
  }

  /**
   * Rangée de boutons à choisir (panneau des étages de l'ascenseur), de haut en bas :
   * `options`, chacune `{ text, note, disabled }`, `note` disant pourquoi un bouton est
   * éteint. Haut et bas passent d'un bouton allumé à l'autre ; valider ferme la fenêtre et
   * appelle `choose(index)`.
   */
  openChoice({ label, options, choose }) {
    const pick = options.findIndex((option) => !option.disabled);
    if (pick < 0) throw new Error(`${label} : aucun choix possible`);
    this.state = 'overlay';
    this.overlay = { kind: 'choice', label, options, choose, pick };
    this.hud.setPrompt('');
    this.hud.showChoice(this.overlay);
  }

  /** Anime pendant `seconds` secondes de jeu : `step(t)` reçoit l'avancement, de 0 à 1. */
  tween(seconds, step) { this.tweens.push({ seconds, elapsed: 0, step }); }

  /** Fait sonner un téléphone (`rings` sonneries) ; `onAnswer` s'il est décroché, `onGiveUp` sinon. */
  ringPhone(phone, { rings = PHONE.rings, onAnswer = null, onGiveUp = null, answerAfter = null } = {}) {
    phone.ringing = { left: rings, next: 0, onAnswer, onGiveUp, answerAfter, rung: 0 };
  }

  /** Décroche un téléphone qui sonne : la sonnerie s'arrête, son appelant parle. */
  answerPhone(phone) {
    const ringing = phone.ringing;
    phone.ringing = null;
    phone.object.userData.handset.position.y = 0.09;
    ringing?.onAnswer?.();
  }

  /** Téléphones de tous les étages, chacun avec son étage. */
  get phones() { return this.floors.flatMap((floor) => floor.phones.map((phone) => ({ phone, floor }))); }

  /** Rend le courant à l'hôtel : lumières franches, ascenseur en service. Ça s'entend. */
  restorePower() {
    this.#power();
    this.audio.powerUp();
    this.emitNoise(this.player.position, NOISE.power, { alarming: true });
  }

  /** L'hôtel sous courant, sans bruit (aussi à la reprise d'une partie). */
  #power() {
    this.powered = true;
    for (const floor of this.floors) {
      floor.lights.forEach((light) => light.setPower(true));
      floor.outOfOrder.forEach((paper) => { paper.visible = false; });
      floor.elevator.setLed('ok');
    }
  }

  /** Ouvre le rideau du parking : il monte lentement, dans un vacarme qui fait accourir tout l'étage. */
  openShutter(floor) {
    const shutter = floor.shutter;
    if (shutter.opening) return;
    shutter.opening = true;
    const pos = { x: shutter.object.position.x, y: 1.5, z: shutter.object.position.z };
    if (floor === this.floor) this.audio.shutter(pos, SHUTTER.seconds);
    this.emitNoise(pos, NOISE.shutter, { floor, alarming: true });
  }

  async ride(destination) {
    this.#enterCutscene();
    const from = this.floor;
    from.elevator.close();
    await wait(1300);
    this.audio.motor(Math.abs(destination.index - from.index) * 1.2 + 3);
    await this.hud.fade(1, 900);
    const offsetX = this.player.position.x - from.elevator.center.x;
    const offsetZ = this.player.position.z - from.elevator.center.z;
    this.#setFloor(destination);
    const lift = destination.elevator;
    lift.snap(0);
    this.player.teleport(lift.center.x + offsetX, lift.center.z + offsetZ, this.player.yaw);
    await wait(1200 + Math.abs(destination.index - from.index) * 600);
    this.story.onFloorEnter(destination, 'elevator');
    await this.hud.fade(0, 900);
    this.audio.ding(lift.doorPosition);
    this.emitNoise(lift.doorPosition, NOISE.ding);
    lift.open();
    this.#saveCheckpoint();
    this.#autosave();
    await wait(800);
    this.#resumePlay();
  }

  /** La sortie : le joueur passe sous le rideau du parking. */
  async escape() {
    this.#enterCutscene();
    this.#silence();
    this.story.onEscape();
    await this.hud.fade(1, 2500);
    this.state = 'won';
    document.exitPointerLock();
    this.hud.showHud(false);
    const seconds = Math.round((performance.now() - this.stats.startedAt) / 1000);
    let stats = `Temps : ${Math.floor(seconds / 60)} min ${seconds % 60} s   ·   Morts : ${this.stats.deaths}   ·   Objets lancés : ${this.stats.thrown}`;
    // La partie est finie : plus rien à reprendre (le profil garde son nom).
    try {
      if (this.profile !== null) clearSave(this.profile);
    } catch (error) {
      console.error(error);
      stats += '   ·   Ta partie n\'a pas pu être effacée : l\'écran titre la proposera encore.';
    }
    this.hud.showWon(stats);
  }

  // --- Sauvegarde ---------------------------------------------------------------

  /**
   * Enregistre la partie là où se tient le joueur : étage, position, inventaire, lampe, portes,
   * courant, rideau, avancement du scénario et codes tirés pour cette partie. Les monstres
   * n'y sont pas : à la reprise, ils retournent à leur poste. Renvoie un message d'erreur, ou null.
   */
  saveGame() {
    if (this.profile === null) return 'Tu joues sans sauvegarde : rien n\'est enregistré.';
    const { x, z } = this.player.position;
    try {
      writeSave(this.profile, {
        puzzle: { techCode: TECH_CODE, alarmTime: ALARM_TIME },
        floor: this.floor.index,
        player: { x, z, yaw: this.player.yaw },
        inventory: this.inventory.save(),
        // Sauvée en charge, la lampe se retrouve débranchée, dans l'état d'avant.
        lamp: { battery: this.player.battery, on: this.charging ? this.charging.wasOn : this.player.flashlightOn },
        doors: this.floors.map((floor) => floor.doors.map((door) => ({ closed: !door.isOpen, locked: door.locked }))),
        powered: this.powered,
        shutters: this.floors.map((floor) => Boolean(floor.shutter?.opening)),
        story: this.story.save(),
        stats: { deaths: this.stats.deaths, thrown: this.stats.thrown, seconds: this.#playedSeconds },
      });
      return null;
    } catch (error) {
      console.error(error);
      return `Sauvegarde impossible : ${error.message}`;
    }
  }

  /** Sauvegarde automatique à chaque arrivée sur un étage ; un échec s'affiche, il n'arrête pas le jeu. */
  #autosave() {
    // Sans profil, le joueur a choisi de jouer sans sauvegarde : pas de message à chaque étage.
    if (this.profile === null) return;
    const error = this.saveGame();
    if (error) this.hud.toast(error, 5);
  }

  get #playedSeconds() { return (performance.now() - this.stats.startedAt) / 1000; }

  /** Reprend une partie sauvegardée (voir saveGame). */
  #restore(data) {
    const floor = this.floors[data.floor];
    this.#setFloor(floor);
    const { x, z, yaw } = data.player;
    this.player.teleport(x, z, yaw, floor.grid.heightAt(x, z));
    this.#saveCheckpoint();
    this.inventory.restore(data.inventory);
    const { battery, on } = data.lamp ?? {};
    if (!(battery >= 0 && battery <= 1)) throw new Error('charge de la lampe illisible dans la sauvegarde');
    this.player.battery = battery;
    this.player.setFlashlight(on === true && this.inventory.has(ITEMS.flashlight.id));
    data.doors.forEach((doors, i) => {
      if (doors.length !== this.floors[i].doors.length) throw new Error(`sauvegarde faite sur un autre plan du ${LEVELS[i].name}`);
      doors.forEach((state, j) => this.floors[i].doors[j].restore(state));
    });
    if (data.powered) this.#power();
    data.shutters.forEach((open, i) => {
      if (!open) return;
      const { shutter, grid } = this.floors[i];
      shutter.opening = true;
      shutter.openness = 1;
      shutter.curtain.position.y = shutter.height * 1.5;
      grid.shutterOpen = true;
    });
    this.story.restore(data.story);
    this.stats.deaths = data.stats.deaths;
    this.stats.thrown = data.stats.thrown;
    this.stats.startedAt = performance.now() - data.stats.seconds * 1000;
  }

  /**
   * Après une mort : le joueur reprend là où il est arrivé sur l'étage (escalier ou ascenseur),
   * avec ce qu'il porte ; les monstres de l'étage retournent à leur poste.
   */
  respawn() {
    if (this.state !== 'dead') return;
    this.hud.hide('dead');
    this.#clearProjectiles();
    const floor = this.floors[this.checkpoint.floor];
    floor.monsterViews.forEach((view) => view.reset());
    floor.phones.forEach((phone) => { phone.ringing = null; });
    this.#setFloor(floor);
    const { x, z, yaw } = this.checkpoint;
    this.player.teleport(x, z, yaw, floor.grid.heightAt(x, z));
    if (floor.elevator.contains(this.player.position)) floor.elevator.snap(1);
    this.state = 'play';
    this.input.lock();
    this.hud.fade(0, 800);
  }

  // --- Boucle -----------------------------------------------------------------

  #frame() {
    // Temps réel écoulé depuis l'image précédente : la cadence, que suit le régulateur.
    const elapsed = this.clock.getDelta();
    const dt = Math.min(elapsed, 0.05);
    this.input.pollPad();
    if (this.input.consumePressed('PadStart')) this.#togglePause();
    if (MENU_STATES.has(this.state)) this.#navigateMenu();
    if (this.state !== 'title' && this.state !== 'paused') this.#update(dt, this.clock.elapsedTime);
    this.input.endFrame();
    // Une animation du scénario bouge on ne sait quoi : toutes les ombres sont à refaire.
    const changed = this.#sceneChanged || this.tweens.length > 0;
    this.#sceneChanged = false;
    this.gpuTimer.begin();
    if (this.state === 'camera') {
      this.#renderSecurityView(null, window.innerWidth / window.innerHeight, changed);
    } else {
      if (this.floor === this.security.home && this.security.monitorPosition.distanceTo(this.camera.position) < MONITOR_RANGE) {
        this.#renderSecurityView(this.securityFeed, FEED_ASPECT, changed);
      }
      this.#showOnly(this.floor, this.camera.position, changed);
      this.post.render(this.camera);
    }
    this.gpuTimer.end();
    this.#regulate(elapsed);
    if (this.frameRate.count(elapsed)) {
      const { width, height } = this.renderer.domElement;
      this.hud.setFrameRate(this.frameRate.value, width, height, this.regulator.scale);
    }
  }

  /**
   * Le régulateur de résolution compte les images où le monde vit, avec le temps de la carte
   * graphique quand il arrive, et peut changer de cran.
   */
  #regulate(elapsed) {
    const gpuSeconds = this.gpuTimer.read();
    if (!ACTIVE_STATES.has(this.state)) this.regulator.idle();
    else if (this.regulator.update(elapsed, gpuSeconds)) this.#resize();
  }

  /**
   * Rendu depuis la caméra choisie, en vision nocturne, vers l'écran (`target` null) ou le
   * moniteur. La caméra peut filmer un autre étage : on l'affiche le temps du rendu (le
   * rendu suivant affiche le sien). `changed` : voir `#showOnly`.
   */
  #renderSecurityView(target, aspect, changed) {
    const { ambient, scene, renderer } = this;
    const view = this.security.current;
    view.setAspect(aspect);
    this.#showOnly(view.floor, view.camera.getWorldPosition(this.viewpoint), changed);
    const saved = { sky: ambient.color.clone(), ground: ambient.groundColor.clone(), intensity: ambient.intensity, fogFar: scene.fog.far };
    ambient.color.copy(NIGHT_VISION.sky);
    ambient.groundColor.copy(NIGHT_VISION.ground);
    ambient.intensity = NIGHT_VISION.intensity;
    scene.fog.far = NIGHT_VISION.fogFar;
    setNightVision(true);
    this.dust.visible = false;
    if (target) {
      renderer.shadowMap.needsUpdate = true;
      renderer.setRenderTarget(target);
      renderer.render(scene, view.camera);
      renderer.setRenderTarget(null);
    } else {
      this.post.render(view.camera, { effects: false });
    }
    this.dust.visible = true;
    setNightVision(false);
    ambient.color.copy(saved.sky);
    ambient.groundColor.copy(saved.ground);
    ambient.intensity = saved.intensity;
    scene.fog.far = saved.fogFar;
  }

  #update(dt, time) {
    const floor = this.floor;
    const active = ACTIVE_STATES.has(this.state);
    // Dans tous les états de la partie, pas à l'écran titre : on y tape son nom.
    if (this.input.consumePressed('KeyI', 'PadBack')) this.hud.toggleFrameRate();
    for (const light of floor.lights) {
      light.update(dt, (l) => this.#onLightBurst(l));
      // Un monstre qui passe sous une lampe la fait grésiller : il ne la voit pas, mais on le voit venir.
      const near = floor.monsters.some((m) => m.walker.distanceTo(light.position) < ATMOSPHERE.monsterFlicker.distance);
      if (near && light.disturb()) this.#onLightBurst(light);
    }
    this.dust.update(dt, this.camera, floor, this.player.flashlight, this.renderer.domElement.height);
    updateClocks(time);
    updateRain(dt);
    for (const f of this.floors) {
      f.elevator.update(dt);
      for (const door of f.doors) door.update(dt);
    }
    this.security.cameras.forEach((camera) => camera.update(dt, time));
    this.#updateShutters(dt);
    this.tweens = this.tweens.filter((tween) => {
      tween.elapsed = Math.min(tween.seconds, tween.elapsed + dt);
      tween.step(tween.elapsed / tween.seconds);
      return tween.elapsed < tween.seconds;
    });

    const look = this.input.consumeLook(dt);
    if (this.state === 'play') this.#updatePlayer(dt, look);
    else if (this.state === 'overlay') this.#updateOverlay();
    else if (this.state === 'camera') this.#updateCamera(dt, look);

    if (active) {
      for (const f of this.floors) {
        for (const view of f.monsterViews) view.audible = f === floor;
        for (const cell of updateMonsters(f.monsters, f.grid, dt)) this.#bashDoor(f, cell);
        for (const view of f.monsterViews) view.update(dt, time);
      }
      this.#updatePhones(dt, time);
      this.#updateFlashlight(dt, time);
      this.#updateProjectiles(dt);
      this.#checkTriggers();
      this.story.update(dt);
      const catcher = catcherOf(floor.monsters, floor.grid, this.player.position, this.player.ground);
      if (catcher) this.#die(catcher, floor);
    }
    this.#updateAudio(dt, active);
    this.voice.update();

    this.noiseLevel = Math.max(0, this.noiseLevel - dt * 0.8);
    this.hud.setNoise(this.noiseLevel);
    this.hud.setObjective(this.story.objective());
    this.hud.setInventory(this.inventory);
    this.hud.setBattery(this.inventory.has(ITEMS.flashlight.id) ? this.player.battery : null, this.charging !== null, FLASHLIGHT.low);
  }

  #updatePlayer(dt, look) {
    const { input } = this;
    const { grid, elevator } = this.floor;
    const before = grid.char(toCell(this.player.position.x), toCell(this.player.position.z));
    this.player.look(look);
    this.player.update(dt, input, grid, elevator.blockers(), (gait, pace) => this.#footstep(gait, pace));
    this.#takeStairs(before);
    if (input.consumePressed('KeyF', 'PadX') && this.inventory.has(ITEMS.flashlight.id)) this.#toggleFlashlight();
    this.#browseInventory();
    if (input.consumePressed('Mouse2', 'KeyG', 'PadRT')) this.#throw();
    if (input.consumePressed('KeyH', 'PadY')) this.hud.toggleHelp();
    const target = this.#findInteractable();
    this.hud.setPrompt(target ? `[${input.label('interact')}] ${target.label}` : '');
    if (target && input.consumePressed('KeyE', 'PadA')) {
      // Le scénario peut y déplacer, montrer ou retirer n'importe quoi (story.js).
      this.#sceneChanged = true;
      target.entry.use();
    }
  }

  /**
   * En haut de la volée montante, le joueur passe sur la carte de l'étage du dessus (son
   * palier intermédiaire est à la même hauteur) ; en redescendant, sur celle du dessous.
   */
  #takeStairs(before) {
    const { x, z } = this.player.position;
    const after = this.floor.grid.char(toCell(x), toCell(z));
    const step = before === 'A' && after === 'M' ? 1 : before === 'M' && after === 'A' ? -1 : 0;
    const next = this.floors[this.floor.index + step];
    if (step === 0 || !next) return;
    this.#setFloor(next);
    this.player.ground = next.grid.heightAt(x, z);
    this.player.syncCamera();
    this.#saveCheckpoint();
    this.story.onFloorEnter(next, 'stairs');
    this.#autosave();
  }

  /** Un monstre vient de défoncer la porte de la case `[cx, cz]` (bashDoors) : elle s'ouvre d'un coup, avec fracas. */
  #bashDoor(floor, [cx, cz]) {
    const door = floor.doors.find(({ cell }) => cell[0] === cx && cell[1] === cz);
    door.bash();
    if (floor === this.floor) this.audio.doorBash(door.position);
  }

  /** Sonneries : chaque coup attire les monstres de l'étage à 20 m à la ronde, murs ou pas. */
  #updatePhones(dt, time) {
    for (const { phone, floor } of this.phones) {
      const ringing = phone.ringing;
      const handset = phone.object.userData.handset;
      if (!ringing) continue;
      handset.position.y = 0.09 + Math.max(0, Math.sin(time * 60)) * 0.008;
      ringing.next -= dt;
      if (ringing.next > 0) continue;
      if (ringing.answerAfter !== null && ringing.rung >= ringing.answerAfter) {
        this.answerPhone(phone);
        continue;
      }
      if (ringing.left === 0) {
        phone.ringing = null;
        handset.position.y = 0.09;
        ringing.onGiveUp?.();
        continue;
      }
      ringing.left--;
      ringing.rung++;
      ringing.next = PHONE.interval;
      const pos = phone.object.getWorldPosition(new THREE.Vector3());
      if (floor === this.floor) this.audio.phoneRing(pos);
      emitNoise(floor.monsters, phoneRing(pos));
    }
  }

  #updateShutters(dt) {
    for (const floor of this.floors) {
      const shutter = floor.shutter;
      if (!shutter?.opening || shutter.openness >= 1) continue;
      shutter.openness = Math.min(1, shutter.openness + dt / SHUTTER.seconds);
      shutter.curtain.position.y = shutter.height / 2 + shutter.openness * shutter.height;
      if (shutter.openness >= SHUTTER.passable) floor.grid.shutterOpen = true;
    }
  }

  /**
   * Une foulée du joueur, à `pace` (0 à 1) de la vitesse de son allure : son bruit est
   * proportionnel à la vitesse, à ses oreilles comme à celles des monstres (un stick à peine
   * poussé ne s'entend pas).
   */
  #footstep(gait, pace) {
    this.audio.footstep(GAIT[gait].volume * pace);
    this.emitNoise(this.player.position, GAIT[gait].noise * pace, { fromPlayer: true });
  }

  /**
   * Premier objet interactif sous le réticule, sans traverser les murs ni les vitres. Le rayon
   * lit les matrices du monde, que les groupes cachés ne tiennent pas (`SleepingGroup` de
   * world.js) : celles d'un objet d'une pièce fermée datent de son dernier rendu, au pire du
   * préchauffage (`#warmUp`), et la porte fermée arrête le rayon avant lui.
   */
  #findInteractable() {
    const { interactables, occluders } = this.floor;
    this.raycaster.setFromCamera(SCREEN_CENTER, this.camera);
    const targets = [...interactables.map((e) => e.object), ...occluders];
    for (const hit of this.raycaster.intersectObjects(targets, true)) {
      const entry = hit.object.userData.interactable;
      if (!entry) return null;
      const label = entry.label();
      if (label) return { entry, label };
    }
    return null;
  }

  #updateOverlay() {
    const { input, overlay } = this;
    // Seules ses touches ferment une fenêtre, jamais un clic (règle des modales du projet).
    if (input.consumePressed('KeyE', 'PadB')) {
      this.#closeOverlay();
      return;
    }
    if (overlay.kind === 'note') {
      if (input.consumePressed('Space', 'PadA')) this.#closeOverlay();
      return;
    }
    if (overlay.kind === 'choice') {
      this.#updateChoice();
      return;
    }
    // Manette : haut et bas font défiler le chiffre proposé, A le tape.
    const scroll = Number(input.consumePressed('PadUp')) - Number(input.consumePressed('PadDown'));
    overlay.pick = (overlay.pick + scroll + KEYPAD_DIGITS.length) % KEYPAD_DIGITS.length;
    const typed = input.consumeDigits() + (input.consumePressed('PadA') ? KEYPAD_DIGITS[overlay.pick] : '');
    const erase = input.consumePressed('Backspace', 'PadX');
    // Un code refusé reste affiché en rouge jusqu'à la touche suivante, qui repart de zéro.
    if (overlay.error && (typed || erase)) {
      overlay.code = '';
      overlay.error = false;
    }
    if (typed && overlay.code.length < overlay.length) {
      overlay.code = (overlay.code + typed).slice(0, overlay.length);
      if (overlay.onKey) overlay.onKey(typed.at(-1));
      else this.audio.beep();
    }
    if (erase) overlay.code = overlay.code.slice(0, -1);
    if (input.consumePressed('Enter', 'NumpadEnter', 'PadY') && overlay.code.length > 0 && !overlay.error) {
      if (overlay.submit(overlay.code)) {
        this.#closeOverlay();
        return;
      }
      overlay.error = true;
    }
    this.#showKeypad();
  }

  /** Flèches (ou Z / S, ou la croix) pour passer d'un bouton allumé à l'autre ; Entrée, Espace ou A pour valider. */
  #updateChoice() {
    const { input, overlay } = this;
    const step = Number(input.consumePressed('ArrowDown', 'KeyS', 'PadDown')) - Number(input.consumePressed('ArrowUp', 'KeyW', 'PadUp'));
    if (step !== 0) {
      const { options } = overlay;
      let pick = overlay.pick;
      do pick = (pick + step + options.length) % options.length;
      while (options[pick].disabled);
      if (pick !== overlay.pick) this.audio.click();
      overlay.pick = pick;
    }
    if (input.consumePressed('Enter', 'NumpadEnter', 'Space', 'PadA')) {
      const { choose, pick } = overlay;
      this.#closeOverlay();
      choose(pick);
      return;
    }
    this.hud.showChoice(overlay);
  }

  /** Affiche le clavier ouvert ; à la manette, avec le chiffre proposé dans la case suivante. */
  #showKeypad() {
    const { label, code, length, pick, error } = this.overlay;
    this.hud.showKeypad({ label, code, length, pick: this.input.usingPad ? KEYPAD_DIGITS[pick] : null }, error);
  }

  /**
   * Pilotage : souris, flèches ou stick droit pour viser ; molette, Z / S ou gâchettes pour
   * zoomer ; clic, Espace ou A pour changer de caméra.
   */
  #updateCamera(dt, look) {
    const { input, security } = this;
    const held = (...codes) => codes.some((code) => input.isDown(code));
    const axis = (plus, minus) => Number(held(...plus)) - Number(held(...minus));
    const camera = security.current;
    // Plus le champ est serré, plus la visée ralentit, pour cadrer finement au zoom.
    const keys = CAMERA_TURN_SPEED * camera.fovRatio * dt;
    camera.aim(
      -look.x * camera.fovRatio + axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) * keys,
      -look.y * camera.fovRatio + axis(['ArrowUp'], ['ArrowDown']) * keys,
    );
    const zoom = axis(['KeyW'], ['KeyS']) + input.triggers.right - input.triggers.left;
    camera.zoom(Math.exp(zoom * CAMERA_ZOOM_SPEED * dt - input.consumeWheel() * WHEEL_ZOOM));
    if (input.consumePressed('Space', 'Mouse0', 'PadA') && security.cameras.length > 1) {
      this.#controlCamera((security.index + 1) % security.cameras.length);
      this.audio.click();
    }
    this.hud.setCameraZoom(security.current.magnification);
    this.hud.setCameraClock(this.clock.elapsedTime);
    if (input.consumePressed('KeyE', 'PadB')) {
      this.#leaveCamera();
      this.state = 'play';
    }
  }

  /** Passe la main à la caméra `index` ; la précédente reprend son balayage. */
  #controlCamera(index) {
    const { security } = this;
    security.current.release();
    security.index = index;
    security.current.controlled = true;
    this.hud.setCameraLabel(security.current.label);
  }

  /** Rend la caméra à son balayage automatique et retire la vue caméra. */
  #leaveCamera() {
    this.security.current.release();
    this.hud.setCameraMode(false);
  }

  #closeOverlay() {
    // Un code accepté, un choix fait : le scénario a pu changer le décor.
    this.#sceneChanged = true;
    this.overlay = null;
    this.hud.hideOverlays();
    if (this.state === 'overlay') this.state = 'play';
  }

  /**
   * Ramasse un objet (voir inventory.js) : toujours un objet du scénario, un objet à lancer
   * s'il reste une case libre. Renvoie vrai si c'est fait ; sinon l'objet reste où il est.
   */
  carry(item) {
    if (!this.inventory.add(item)) {
      this.hud.toast(`Tes poches sont pleines (${this.inventory.slots} objets à lancer). Lances-en un pour faire de la place.`, 4);
      return false;
    }
    this.audio.pickup();
    return true;
  }

  /** Molette, touches 1 à 0, LB et RB ou la croix : choisir la case de l'inventaire. */
  #browseInventory() {
    const { input } = this;
    const step = Math.sign(input.consumeWheel())
      + Number(input.consumePressed('PadRB', 'PadRight')) - Number(input.consumePressed('PadLB', 'PadLeft'));
    if (step !== 0) this.inventory.scroll(Math.sign(step));
    const digit = this.input.consumeDigits().at(-1);
    if (digit !== undefined) this.inventory.select((Number(digit) + 9) % 10);
  }

  #throw() {
    const kind = this.inventory.takeSelected();
    if (!kind) {
      this.hud.toast(this.inventory.throwables.length === 0
        ? 'Tu n\'as rien à lancer.'
        : `Cette case est vide. ${this.input.label('browse')} : choisir l'objet à lancer.`);
      return;
    }
    this.stats.thrown++;
    const direction = this.camera.getWorldDirection(new THREE.Vector3());
    const mesh = THROWABLES[kind].build();
    applyZones(mesh);
    mesh.position.copy(this.camera.position).addScaledVector(direction, 0.4);
    this.floor.group.add(mesh);
    const velocity = direction.multiplyScalar(THROW.speed);
    velocity.y += THROW.lift;
    this.projectiles.push({ mesh, kind, velocity, spin: Math.random() * 10 + 6 });
    this.audio.whoosh();
    if (this.stats.thrown === 1) this.story.onFirstThrow();
  }

  #updateProjectiles(dt) {
    const { grid } = this.floor;
    this.projectiles = this.projectiles.filter((p) => {
      const previous = p.mesh.position.clone();
      p.velocity.y -= THROW.gravity * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.mesh.rotation.x += p.spin * dt;
      p.mesh.rotation.z += p.spin * 0.6 * dt;
      const pos = p.mesh.position;
      const ground = grid.heightAt(pos.x, pos.z);
      if (pos.y > ground + WALL_HEIGHT - 0.1) p.velocity.y = -Math.abs(p.velocity.y) * 0.3;
      const box = grid.boxAt(pos);
      if (box) {
        const landedOnTop = previous.y >= box.top;
        this.#shatter(p, landedOnTop ? pos : previous, landedOnTop ? box.top : grid.heightAt(previous.x, previous.z));
        return false;
      }
      if (pos.y <= ground + 0.03) {
        this.#shatter(p, pos, ground);
        return false;
      }
      return true;
    });
  }

  #shatter(projectile, at, groundY) {
    projectile.mesh.removeFromParent();
    const shards = buildShards(projectile.kind);
    applyZones(shards);
    shards.position.set(at.x, groundY, at.z);
    this.floor.group.add(shards);
    const sound = { x: at.x, y: groundY + 0.2, z: at.z };
    if (THROWABLES[projectile.kind].sound === 'glass') this.audio.glassShatter(sound);
    else this.audio.mugShatter(sound);
    this.emitNoise(sound, NOISE.throwable);
  }

  #clearProjectiles() {
    for (const p of this.projectiles) p.mesh.removeFromParent();
    this.projectiles = [];
  }

  #checkTriggers() {
    const cx = toCell(this.player.position.x);
    const cz = toCell(this.player.position.z);
    this.floor.triggers = this.floor.triggers.filter(({ rect, fn }) => {
      const inside = cx >= rect.x[0] && cx <= rect.x[1] && cz >= rect.z[0] && cz <= rect.z[1];
      if (inside) fn();
      return !inside;
    });
  }

  #updateAudio(dt, active) {
    this.camera.getWorldDirection(this.forward);
    this.audio.setListener(this.camera, this.forward);
    const { monsters, lights } = this.floor;
    let fear = 0;
    if (active) {
      for (const monster of monsters) {
        const distance = monster.walker.distanceTo(this.player.position);
        fear = Math.max(fear, clamp01((14 - distance) / 12) * (monster.state === 'chase' ? 1 : 0.55));
      }
    }
    let hum = 0;
    for (const light of lights) {
      if (light.isLit) hum = Math.max(hum, clamp01(1 - light.position.distanceTo(this.camera.position) / 7));
    }
    this.audio.update(dt, { fear, hum, distant: active && this.voice.silentFor > 0 });
    this.hud.setFear(fear);
    this.player.fear = fear;
  }

  #onLightBurst(light) {
    if (light.position.distanceTo(this.camera.position) < 12) this.audio.crackle(light.position);
  }

  // --- Transitions ------------------------------------------------------------

  /**
   * Le monstre `monster` de l'étage `floor` attrape le joueur. Cet étage peut ne plus être
   * `this.floor` : le joueur vient de prendre l'escalier dans la même image.
   */
  async #die(monster, floor) {
    this.state = 'dead';
    this.#stopCharging();
    this.#leaveCamera();
    this.overlay = null;
    this.hud.hideOverlays();
    this.hud.setPrompt('');
    this.stats.deaths++;
    this.player.faceTowards(monster.position.x, monster.position.z);
    this.#silence();
    this.audio.screech(floor.monsterViews.find((view) => view.monster === monster).soundPosition);
    this.audio.scream();
    this.input.rumble();
    this.hud.flash();
    this.story.onDeath();
    await this.hud.fade(1, 900);
    document.exitPointerLock();
    this.hud.show('dead');
  }

  /**
   * La partie prend fin (mort ou sortie) : tout ce qui jouait se tait, voix comprises, avant
   * les sons de la fin elle-même (cri, réplique du gérant).
   */
  #silence() {
    this.audio.cut();
    this.voice.stop();
  }

  #enterCutscene() {
    this.state = 'cutscene';
    this.hud.setPrompt('');
  }

  #setFloor(floor) {
    this.floor = floor;
    // La prise où chargeait la lampe est restée sur l'étage qu'on quitte.
    this.#stopCharging();
    // Toutes les ombres de l'étage seront refaites au prochain rendu (`changed` par défaut).
    this.#showOnly(floor);
    this.#clearProjectiles();
  }

  /** Mémorise où reprendre après une mort : l'endroit où l'on vient d'arriver sur l'étage. */
  #saveCheckpoint() {
    const { x, z } = this.player.position;
    this.checkpoint = { floor: this.floor.index, x, z, yaw: this.player.yaw };
  }

  #placeAtSpawn() {
    const { x, z, yaw } = this.floor.spawn;
    this.player.teleport(x, z, yaw, this.floor.grid.heightAt(x, z));
    this.#saveCheckpoint();
  }

  #resumePlay() {
    this.state = 'play';
    if (!this.input.playable) this.#pause();
  }

  /**
   * Met en pause depuis le jeu : en rendant la souris si elle est capturée (l'événement de
   * perte de capture fait la pause), directement sinon (on joue à la manette).
   */
  #requestPause() {
    if (this.input.locked) document.exitPointerLock();
    else if (ACTIVE_STATES.has(this.state)) this.#pause();
  }

  /** Start : pause en jeu, reprise depuis l'écran de pause, sans capturer la souris. */
  #togglePause() {
    if (this.state !== 'paused') {
      if (ACTIVE_STATES.has(this.state)) this.#requestPause();
      return;
    }
    this.#unpause();
    // Sans geste du joueur, le navigateur refuse la capture : on joue alors à la manette.
    this.input.lock();
  }

  /**
   * Écrans plein cadre : la croix ou les flèches haut et bas choisissent un bouton, A le presse
   * (au clavier, Entrée, comme sur tout bouton de la page ; Tab est pris par le jeu).
   */
  #navigateMenu() {
    const { input, hud } = this;
    // Dans le champ du nom, les flèches déplacent le curseur du texte.
    const arrow = (code) => (document.activeElement instanceof HTMLInputElement ? [] : [code]);
    const step = Number(input.consumePressed('PadDown', 'PadRight', ...arrow('ArrowDown')))
      - Number(input.consumePressed('PadUp', 'PadLeft', ...arrow('ArrowUp')));
    if (step !== 0) hud.moveFocus(step);
    if (!input.consumePressed('PadA')) return;
    // Le son et la capture de la souris exigent un premier geste du joueur sur la page, que
    // tous les navigateurs n'accordent pas à la manette.
    if (this.state === 'title' && navigator.userActivation?.hasBeenActive === false) {
      hud.setPadStatus('Ton navigateur attend un premier clic ou une touche du clavier avant d\'autoriser le son. Ensuite, tout se joue à la manette.');
      return;
    }
    hud.pressFocused();
  }

  /** Une manette arrive ou part ; si elle part en pleine partie sans souris capturée, pause. */
  #onPadChange(pad) {
    this.hud.setPadNames(this.input.padNames);
    if (pad) {
      const name = pad.id.replace(/\s*\(.*\)\s*$/, '') || 'manette';
      const warning = pad.mapping === 'standard' ? '' : ' Sa disposition n\'est pas reconnue : ses boutons risquent d\'être mélangés.';
      this.hud.setPadStatus(`Manette connectée : ${name}.${warning}`);
      if (warning) this.hud.toast(warning.trim(), 6);
      return;
    }
    this.hud.setPadStatus('');
    this.hud.toast('Manette déconnectée.', 4);
    if (!this.input.locked && ACTIVE_STATES.has(this.state)) this.#pause();
  }

  #pause() {
    this.resumeState = this.state;
    this.state = 'paused';
    document.getElementById('save-status').textContent = '';
    this.hud.show('pause');
    this.audio.suspend();
    this.voice.pause();
  }

  #unpause() {
    this.state = this.resumeState;
    this.hud.hide('pause');
    this.audio.resume();
    this.voice.resume();
  }

  /**
   * Entre dans l'hôtel avec le profil `profile` : une nouvelle partie, ou la reprise de `saved`
   * (voir saveGame). Les codes de l'énigme sont tirés ici, ou repris de la sauvegarde.
   */
  async #begin(profile, saved) {
    this.profile = profile;
    this.hud.hide('title');
    this.hud.showHud(true);
    this.input.lock();
    try {
      drawPuzzle(saved ? saved.puzzle : null);
      drawAlarmDial();
      await this.audio.start();
      // Pas d'attente : une réplique jouée avant la fin du chargement passe par la synthèse du navigateur.
      this.voice.preload().catch((error) => console.warn('Voix enregistrées non chargées :', error));
      this.stats.startedAt = performance.now();
      if (saved) this.#restore(saved);
      else this.story.onStart();
    } catch (error) {
      // Retour à l'écran titre, qui dit l'erreur (TitleMenu) ; l'état est resté `title`.
      this.hud.showHud(false);
      document.exitPointerLock();
      this.audio.suspend();
      this.hud.show('title');
      throw error;
    }
    this.state = 'play';
    this.hud.fade(0, 1500);
  }

  #bindUi() {
    this.titleMenu = new TitleMenu(document.getElementById('profiles'), {
      onBegin: (profile, saved) => this.#begin(profile, saved),
      usingPad: () => this.input.usingPad,
    });
    document.getElementById('btn-save').addEventListener('click', (event) => {
      // Le clic ne doit pas reprendre la partie (l'écran de pause entier le fait).
      event.stopPropagation();
      document.getElementById('save-status').textContent = this.saveGame() ?? 'Partie sauvegardée.';
    });
    document.getElementById('btn-retry').addEventListener('click', () => this.respawn());
    document.getElementById('btn-restart').addEventListener('click', () => window.location.reload());
    document.getElementById('btn-replay').addEventListener('click', () => window.location.reload());
    this.hud.screens.pause.addEventListener('click', () => this.input.lock());
    this.renderer.domElement.addEventListener('click', () => {
      if (this.state === 'play' && !this.input.locked) this.input.lock();
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.input.locked) {
        if (this.state === 'paused') this.#unpause();
      } else if (ACTIVE_STATES.has(this.state)) {
        this.#pause();
      }
    });
    // À la manette, la souris n'est pas capturée : quitter la fenêtre doit quand même mettre en pause.
    window.addEventListener('blur', () => this.#requestPause());
  }

  /**
   * Taille du rendu : la fenêtre, à la densité de pixels permise (budget de pixels, écran,
   * MAX_PIXEL_RATIO) réduite du cran choisi par le régulateur. À chaque redimensionnement de
   * la fenêtre et à chaque changement de cran.
   */
  #resize() {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setPixelRatio(allowedPixelRatio(w, h, window.devicePixelRatio) * this.regulator.scale);
    this.renderer.setSize(w, h);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.setSize(size.x, size.y);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
