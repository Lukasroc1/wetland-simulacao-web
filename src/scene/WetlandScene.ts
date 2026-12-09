import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { WetlandSimulationEngine } from '../simulation/WetlandModel';

export type CameraPreset =
  | 'iso'
  | 'top'
  | 'side'
  | 'aeration'
  | 'orifice'
  | 'purge'
  | 'spray'
  | 'conventional';

export type StreamColorMode = 'velocity' | 'bod' | 'do';

export interface SceneVisualOptions {
  showConventional3D: boolean;
  mediaOpacity: number; // 0 .. 1
  wallCutaway: boolean;
  showMacrophytes: boolean;
  showStreamlines: boolean;
  showAeration: boolean;
  showPurge: boolean;
  showSpray: boolean;
  colorMode: StreamColorMode;
  highlightPart: string | null;
}

interface StreamTrack {
  curve: THREE.CatmullRomCurve3;
  tubeMesh: THREE.Mesh;
}

interface BubbleParticle {
  baseX: number;
  baseY: number;
  baseZ: number;
  dirZ: number; // +1 or -1 for 45° outward jet
  phase: number;
  speed: number;
  size: number;
  wobbleSeed: number;
}

interface SprayDrop {
  nozzleX: number;
  nozzleY: number;
  nozzleZ: number;
  phase: number;
  angle: number;
  spread: number;
  speed: number;
}

interface PurgeJetParticle {
  origin: THREE.Vector3;
  phase: number;
  spreadY: number;
  spreadX: number;
}

const CHANNEL_X = [-0.655, 0.0, 0.655];
const BAFFLE_Z = [-0.7, 0.0, 0.7];

export class WetlandScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;

  // Camera smooth animation
  private camTargetPos: THREE.Vector3 | null = null;
  private camTargetLook: THREE.Vector3 | null = null;

  // Groups
  private tankOuterGroup = new THREE.Group();
  private frontSideWallsGroup = new THREE.Group();
  private serpentineBafflesGroup = new THREE.Group();
  private conventionalDeadZonesGroup = new THREE.Group();
  private mediaGroup = new THREE.Group();
  private macrophytesGroup = new THREE.Group();
  private aerationGroup = new THREE.Group();
  private purgeGroup = new THREE.Group();
  private sprayGroup = new THREE.Group();
  private recircGroup = new THREE.Group();
  private inletOutletGroup = new THREE.Group();
  private propStreamGroup = new THREE.Group();
  private convStreamGroup = new THREE.Group();

  // Dynamic materials & meshes
  private frontWallMat!: THREE.MeshStandardMaterial;
  private gravelMainMat!: THREE.MeshStandardMaterial;
  private gravelCoarseMat!: THREE.MeshStandardMaterial;
  private waterMesh!: THREE.Mesh;
  private waterMat!: THREE.MeshPhysicalMaterial;
  private outletStreamMat!: THREE.MeshStandardMaterial;
  private clogOverlayMeshes: THREE.Mesh[] = [];
  private valveHandles: THREE.Group[] = [];
  private valveOpenAngle = 0;

  // Animated InstancedMeshes
  private bubbleInstanced!: THREE.InstancedMesh;
  private bubbles: BubbleParticle[] = [];
  private sprayInstanced!: THREE.InstancedMesh;
  private sprayDrops: SprayDrop[] = [];
  private sprayCones: THREE.Mesh[] = [];
  private purgeJetInstanced!: THREE.InstancedMesh;
  private purgeJets: PurgeJetParticle[] = [];
  private recircPulseMeshes: { mesh: THREE.Mesh; t: number }[] = [];
  private recircCurve!: THREE.CatmullRomCurve3;
  private h2sParticlesInstanced!: THREE.InstancedMesh;
  private h2sSeeds: { x: number; z: number; phase: number }[] = [];

  // Streamlines & tracer beads
  private propTracks: StreamTrack[] = [];
  private convTracks: StreamTrack[] = [];
  private propTracerInstanced!: THREE.InstancedMesh;
  private convTracerInstanced!: THREE.InstancedMesh;
  private propTracerMeta: { trackIdx: number; t: number; speed: number }[] = [];
  private convTracerMeta: { trackIdx: number; t: number; speed: number }[] = [];

  // Highlightable material groups
  private partMaterials: Record<string, THREE.MeshStandardMaterial[]> = {
    aeration: [],
    purge: [],
    spray: [],
    recirc: [],
    inlet: [],
  };

  // Macrophyte sway refs
  private reedGroup = new THREE.Group();
  private rolHalos: THREE.Mesh[] = [];

  // Reusable dummy
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private elapsed = 0;
  private disposed = false;

  public options: SceneVisualOptions = {
    showConventional3D: false,
    mediaOpacity: 0.35,
    wallCutaway: false,
    showMacrophytes: true,
    showStreamlines: true,
    showAeration: true,
    showPurge: true,
    showSpray: true,
    colorMode: 'velocity',
    highlightPart: null,
  };

  constructor(container: HTMLElement) {
    this.container = container;

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b121a);
    this.scene.fog = new THREE.FogExp2(0x0b121a, 0.055);

    // Camera
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 40);
    this.camera.position.set(3.25, 2.35, 3.15);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 0.45;
    this.controls.maxDistance = 9.5;
    this.controls.target.set(0, 0.42, 0);
    this.controls.addEventListener('start', () => {
      // Cancel preset flight if user grabs the camera manually
      this.camTargetPos = null;
      this.camTargetLook = null;
    });

    this.setupLightingAndFloor();
    this.buildTankAndBaffles();
    this.buildMediaAndWater();
    this.buildMacrophytes();
    this.buildInletOutlet();
    this.buildAerationAndPurgeNetwork();
    this.buildSprayAndRecirculation();
    this.buildStreamlines();
    this.buildConventionalDeadZones();

    this.scene.add(
      this.tankOuterGroup,
      this.frontSideWallsGroup,
      this.serpentineBafflesGroup,
      this.conventionalDeadZonesGroup,
      this.mediaGroup,
      this.macrophytesGroup,
      this.inletOutletGroup,
      this.aerationGroup,
      this.purgeGroup,
      this.sprayGroup,
      this.recircGroup,
      this.propStreamGroup,
      this.convStreamGroup
    );

    this.applyVisualOptions();
  }

  private setupLightingAndFloor(): void {
    const hemi = new THREE.HemisphereLight(0xdff0ff, 0x1b2634, 0.9);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfffaf0, 1.55);
    dir.position.set(4.5, 6.5, 3.8);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 16;
    const d = 3.2;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    dir.shadow.bias = -0.0005;
    this.scene.add(dir);

    const fill = new THREE.DirectionalLight(0x60b6ff, 0.55);
    fill.position.set(-4, 3, -3.5);
    this.scene.add(fill);

    // Lab engineering grid floor
    const floorGeo = new THREE.PlaneGeometry(18, 18);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0e1722,
      roughness: 0.9,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(12, 24, 0x26415c, 0x172636);
    grid.position.y = 0.001;
    this.scene.add(grid);
  }

  private createGravelTexture(baseHex: string, speckLight: string, speckDark: string, grainScale: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 256);

    const count = Math.floor(900 / grainScale);
    for (let i = 0; i < count; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const r = (2 + Math.random() * 4.5) * grainScale;
      ctx.fillStyle = Math.random() > 0.48 ? speckLight : speckDark;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.65 + Math.random() * 0.5), Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    return tex;
  }

  private addBoxWithEdges(
    parent: THREE.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    edgeColor = 0x455669
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edges = new THREE.EdgesGeometry(geo);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.45 })
    );
    mesh.add(line);
    parent.add(mesh);
    return mesh;
  }

  private buildTankAndBaffles(): void {
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4ae,
      roughness: 0.78,
      metalness: 0.06,
    });
    this.frontWallMat = new THREE.MeshStandardMaterial({
      color: 0xa2acb6,
      roughness: 0.75,
      metalness: 0.06,
      transparent: true,
      opacity: 1.0,
    });
    const baffleMat = new THREE.MeshStandardMaterial({
      color: 0x8a97a6,
      roughness: 0.72,
      metalness: 0.08,
      transparent: true,
      opacity: 0.92,
    });

    const W = 2.1;
    const L = 3.0;
    const H = 0.85;
    const T = 0.09;
    const floorH = 0.06;

    // Floor slab
    this.addBoxWithEdges(this.tankOuterGroup, W, floorH, L, 0, floorH / 2, 0, concreteMat);

    // Back wall (+Z) and Left wall (-X) — always solid
    this.addBoxWithEdges(this.tankOuterGroup, W, H, T, 0, H / 2, L / 2 - T / 2, concreteMat);
    this.addBoxWithEdges(this.tankOuterGroup, T, H, L - 2 * T, -W / 2 + T / 2, H / 2, 0, concreteMat);

    // Front wall (-Z) and Right wall (+X) — toggleable transparent cutaway for Fig 13 side view!
    this.addBoxWithEdges(this.frontSideWallsGroup, W, H, T, 0, H / 2, -L / 2 + T / 2, this.frontWallMat);
    this.addBoxWithEdges(this.frontSideWallsGroup, T, H, L - 2 * T, W / 2 - T / 2, H / 2, 0, this.frontWallMat);

    // 2 Longitudinal Partition Walls creating 3 interconnected channels (Fig. 4)
    const wallThick = 0.06;
    const innerH = H - floorH;
    // Wall 1 (X = -0.32): runs from Z = -1.41 to Z = +0.92 (gap at +Z for Ch1 -> Ch2)
    const len1 = 2.33;
    this.addBoxWithEdges(
      this.serpentineBafflesGroup,
      wallThick,
      innerH,
      len1,
      -0.32,
      floorH + innerH / 2,
      -1.41 + len1 / 2,
      baffleMat
    );
    // Wall 2 (X = +0.32): runs from Z = -0.92 to Z = +1.41 (gap at -Z for Ch2 -> Ch3)
    const len2 = 2.33;
    this.addBoxWithEdges(
      this.serpentineBafflesGroup,
      wallThick,
      innerH,
      len2,
      0.32,
      floorH + innerH / 2,
      1.41 - len2 / 2,
      baffleMat
    );

    // Transverse Baffles (Chicanas superiores e inferiores em caminho de "S", Fig 4, 12, 13)
    const bThick = 0.045;
    const chWidths = [0.61, 0.58, 0.61];
    const baffleConfigs: Array<{ ch: number; z: number; bottomAnchored: boolean }> = [
      // Channel 1 (-Z -> +Z)
      { ch: 0, z: -0.7, bottomAnchored: true },
      { ch: 0, z: 0.0, bottomAnchored: false },
      { ch: 0, z: 0.7, bottomAnchored: true },
      // Channel 2 (+Z -> -Z)
      { ch: 1, z: 0.7, bottomAnchored: false },
      { ch: 1, z: 0.0, bottomAnchored: true },
      { ch: 1, z: -0.7, bottomAnchored: false },
      // Channel 3 (-Z -> +Z)
      { ch: 2, z: -0.7, bottomAnchored: true },
      { ch: 2, z: 0.0, bottomAnchored: false },
      { ch: 2, z: 0.7, bottomAnchored: true },
    ];

    for (const cfg of baffleConfigs) {
      const cx = CHANNEL_X[cfg.ch];
      const cw = chWidths[cfg.ch];
      if (cfg.bottomAnchored) {
        // Attached to bottom slab (Y=0.06..0.55) -> water flows OVER top
        const bh = 0.49;
        this.addBoxWithEdges(
          this.serpentineBafflesGroup,
          cw,
          bh,
          bThick,
          cx,
          floorH + bh / 2,
          cfg.z,
          baffleMat,
          0x526b82
        );
      } else {
        // Hanging from upper rim (Y=0.29..0.82) -> water flows UNDER bottom gap
        const bh = 0.53;
        this.addBoxWithEdges(
          this.serpentineBafflesGroup,
          cw,
          bh,
          bThick,
          cx,
          0.29 + bh / 2,
          cfg.z,
          baffleMat,
          0x526b82
        );
      }
    }
  }

  private buildMediaAndWater(): void {
    // Bottom coarse gravel bed (Berço de Brita Grossa / Brita 4: Y=0.06..0.21)
    const coarseTex = this.createGravelTexture('#454c54', '#636c77', '#2b3036', 1.6);
    this.gravelCoarseMat = new THREE.MeshStandardMaterial({
      map: coarseTex,
      roughness: 0.92,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const coarseMesh = new THREE.Mesh(new THREE.BoxGeometry(1.90, 0.15, 2.80), this.gravelCoarseMat);
    coarseMesh.position.set(0, 0.06 + 0.075, 0);
    this.mediaGroup.add(coarseMesh);

    // Main granular basaltic filter layer (Brita 1 / Brita 2: Y=0.21..0.75)
    const mainTex = this.createGravelTexture('#666d74', '#868f98', '#464d54', 0.95);
    this.gravelMainMat = new THREE.MeshStandardMaterial({
      map: mainTex,
      roughness: 0.88,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const mainMesh = new THREE.Mesh(new THREE.BoxGeometry(1.90, 0.54, 2.80), this.gravelMainMat);
    mainMesh.position.set(0, 0.21 + 0.27, 0);
    this.mediaGroup.add(mainMesh);

    // Dynamic Water Level Plane (subsurface normally; rises above Y=0.75 if ponding!)
    this.waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x1ca3c8,
      roughness: 0.22,
      metalness: 0.05,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.waterMesh = new THREE.Mesh(new THREE.BoxGeometry(1.90, 0.04, 2.80), this.waterMat);
    this.waterMesh.position.set(0, 0.62, 0);
    this.mediaGroup.add(this.waterMesh);

    // Biofilm / Clogging zone blobs (strongest near inlet in Channel 1)
    const clogPositions = [
      { x: -0.655, z: -1.05, sx: 0.56, sz: 0.65 },
      { x: -0.655, z: -0.35, sx: 0.56, sz: 0.65 },
      { x: 0.0, z: 0.35, sx: 0.52, sz: 0.65 },
      { x: 0.655, z: -0.35, sx: 0.56, sz: 0.65 },
    ];
    for (const cp of clogPositions) {
      const cMat = new THREE.MeshStandardMaterial({
        color: 0x7c4a1a,
        emissive: 0x3b1d05,
        emissiveIntensity: 0.35,
        roughness: 0.9,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(new THREE.BoxGeometry(cp.sx, 0.46, cp.sz), cMat);
      m.position.set(cp.x, 0.45, cp.z);
      this.clogOverlayMeshes.push(m);
      this.mediaGroup.add(m);
    }

    // H2S odor wisps (visible only during ponding / severe anaerobiosis)
    const h2sGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const h2sMat = new THREE.MeshBasicMaterial({
      color: 0xb6e635,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.h2sParticlesInstanced = new THREE.InstancedMesh(h2sGeo, h2sMat, 48);
    for (let i = 0; i < 48; i++) {
      this.h2sSeeds.push({
        x: (Math.random() - 0.5) * 1.7,
        z: (Math.random() - 0.5) * 2.5,
        phase: Math.random(),
      });
    }
    this.h2sParticlesInstanced.visible = false;
    this.mediaGroup.add(this.h2sParticlesInstanced);
  }

  private buildMacrophytes(): void {
    // Typha domingensis (Taboa) & Phragmites australis (Junco) stalks + roots + ROL halos
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x2f8a4c,
      roughness: 0.7,
      side: THREE.DoubleSide,
    });
    const cattailMat = new THREE.MeshStandardMaterial({ color: 0x5c361c, roughness: 0.85 });
    const rootMat = new THREE.MeshStandardMaterial({
      color: 0x9b8665,
      roughness: 0.9,
      transparent: true,
      opacity: 0.65,
    });
    const rolMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });

    const clusters: Array<[number, number]> = [];
    for (const cx of CHANNEL_X) {
      for (const cz of [-1.05, -0.35, 0.35, 1.05]) {
        clusters.push([cx + (Math.random() - 0.5) * 0.16, cz + (Math.random() - 0.5) * 0.18]);
      }
    }

    const bladeGeo = new THREE.ConeGeometry(0.016, 0.58, 4);
    bladeGeo.translate(0, 0.29, 0);
    const headGeo = new THREE.CapsuleGeometry(0.014, 0.085, 4, 6);
    const rootGeo = new THREE.CylinderGeometry(0.005, 0.001, 0.26, 4);
    rootGeo.translate(0, -0.13, 0);
    const rolGeo = new THREE.SphereGeometry(0.11, 10, 10);

    for (const [x, z] of clusters) {
      const tuft = new THREE.Group();
      tuft.position.set(x, 0.74, z);

      // 6 reed blades per tuft
      for (let b = 0; b < 6; b++) {
        const blade = new THREE.Mesh(bladeGeo, leafMat);
        const ang = (b / 6) * Math.PI * 2 + Math.random() * 0.4;
        blade.rotation.z = Math.cos(ang) * (0.12 + Math.random() * 0.2);
        blade.rotation.x = Math.sin(ang) * (0.12 + Math.random() * 0.2);
        const sc = 0.75 + Math.random() * 0.5;
        blade.scale.set(1, sc, 1);
        tuft.add(blade);
      }

      // Cattail stem (Taboa)
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.007, 0.62, 5), leafMat);
      stem.position.y = 0.31;
      tuft.add(stem);
      const head = new THREE.Mesh(headGeo, cattailMat);
      head.position.y = 0.56;
      tuft.add(head);

      // Subsurface roots + ROL micro-aerobic glow
      for (let r = 0; r < 4; r++) {
        const root = new THREE.Mesh(rootGeo, rootMat);
        root.rotation.z = (Math.random() - 0.5) * 0.7;
        root.rotation.x = (Math.random() - 0.5) * 0.7;
        tuft.add(root);
      }
      const rol = new THREE.Mesh(rolGeo, rolMat);
      rol.position.y = -0.14;
      tuft.add(rol);
      this.rolHalos.push(rol);

      this.reedGroup.add(tuft);
    }

    this.macrophytesGroup.add(this.reedGroup);
  }

  private buildInletOutlet(): void {
    const pvcPipeMat = new THREE.MeshStandardMaterial({
      color: 0xd0d8e0,
      roughness: 0.4,
      metalness: 0.15,
    });
    this.partMaterials.inlet.push(pvcPipeMat);

    // Subsurface Base Inlet Pipe DN 50 (Fig 10: enters bottom of Channel 1 at -Z)
    const inletPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 14), pvcPipeMat);
    inletPipe.rotation.x = Math.PI / 2;
    inletPipe.position.set(CHANNEL_X[0], 0.22, -1.60);
    this.inletOutletGroup.add(inletPipe);

    // Inlet collar flange
    const flangeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16);
    const inFlange = new THREE.Mesh(flangeGeo, pvcPipeMat);
    inFlange.rotation.x = Math.PI / 2;
    inFlange.position.set(CHANNEL_X[0], 0.22, -1.50);
    this.inletOutletGroup.add(inFlange);

    // Influent arrow indicator (amber-brown)
    const inArrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.045, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x78350f, emissiveIntensity: 0.4 })
    );
    inArrow.rotation.x = Math.PI / 2;
    inArrow.position.set(CHANNEL_X[0], 0.22, -1.86);
    this.inletOutletGroup.add(inArrow);

    // Outlet Pipe DN 50 (exits Channel 3 at +Z)
    const outletPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 14), pvcPipeMat);
    outletPipe.rotation.x = Math.PI / 2;
    outletPipe.position.set(CHANNEL_X[2], 0.46, 1.60);
    this.inletOutletGroup.add(outletPipe);

    const outFlange = new THREE.Mesh(flangeGeo, pvcPipeMat);
    outFlange.rotation.x = Math.PI / 2;
    outFlange.position.set(CHANNEL_X[2], 0.46, 1.50);
    this.inletOutletGroup.add(outFlange);

    // Dynamic treated effluent discharge jet
    this.outletStreamMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0e7490,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.85,
    });
    const outArrow = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.12, 12), this.outletStreamMat);
    outArrow.rotation.x = Math.PI / 2;
    outArrow.position.set(CHANNEL_X[2], 0.46, 1.88);
    this.inletOutletGroup.add(outArrow);
  }

  private buildAerationAndPurgeNetwork(): void {
    // PVC rigid pipes (Fig 6, 7, 8)
    const mainAirMat = new THREE.MeshStandardMaterial({
      color: 0xbec8d2,
      roughness: 0.35,
      metalness: 0.18,
    });
    const branchMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ec,
      roughness: 0.32,
      metalness: 0.15,
    });
    const purgePipeMat = new THREE.MeshStandardMaterial({
      color: 0xaab7c4,
      roughness: 0.36,
      metalness: 0.2,
    });
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x090f15 });

    this.partMaterials.aeration.push(mainAirMat, branchMat);
    this.partMaterials.purge.push(purgePipeMat);

    const yBase = 0.175;
    const yPurgeHeader = 1.02;

    // 3 Longitudinal Main Air Collectors (DN 50/32) — 1 per channel
    for (const cx of CHANNEL_X) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.52, 12), mainAirMat);
      col.rotation.x = Math.PI / 2;
      col.position.set(cx, yBase, 0);
      this.aerationGroup.add(col);
    }

    // Front Air Manifold connecting the 3 longitudinal collectors + Compressor Supply Riser
    const frontManifold = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.38, 12), mainAirMat);
    frontManifold.rotation.z = Math.PI / 2;
    frontManifold.position.set(0, yBase, -1.26);
    this.aerationGroup.add(frontManifold);

    // Compressor inlet riser on left-front corner
    const compRiser = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.92, 12), mainAirMat);
    compRiser.position.set(CHANNEL_X[0], yBase + 0.46, -1.26);
    this.aerationGroup.add(compRiser);

    // Compact Blower / Compressor Unit outside left-front
    const blowerMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4, metalness: 0.45 });
    const blower = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.22, 16), blowerMat);
    blower.rotation.z = Math.PI / 2;
    blower.position.set(-1.32, 0.20, -1.26);
    this.aerationGroup.add(blower);
    const blowerBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.70, 10), mainAirMat);
    blowerBridge.rotation.z = Math.PI / 2;
    blowerBridge.position.set(-1.00, 1.08, -1.26);
    this.aerationGroup.add(blowerBridge);
    const blowerDown = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.88, 10), mainAirMat);
    blowerDown.position.set(-1.32, 0.64, -1.26);
    this.aerationGroup.add(blowerDown);

    // 6 Lateral Branch Stations per channel = 18 Cruzetas DN 20 (exact match to BOM Section 5.6!)
    const branchZs = [-1.08, -0.52, -0.22, 0.22, 0.52, 1.08];
    const halfSpan = 0.245;
    const crossGeo = new THREE.BoxGeometry(0.056, 0.042, 0.056);
    const holeGeo = new THREE.SphereGeometry(0.0042, 6, 6);

    // Purge Header X coordinates (4 overhead purge collector rails along channel edges -> 4 Registros DN 20!)
    const purgeHeaderXs = [-0.90, -0.35, 0.35, 0.90];

    for (let chIdx = 0; chIdx < 3; chIdx++) {
      const cx = CHANNEL_X[chIdx];
      for (const bz of branchZs) {
        // Cruzeta DN 20 junction
        const cross = new THREE.Mesh(crossGeo, mainAirMat);
        cross.position.set(cx, yBase, bz);
        this.aerationGroup.add(cross);

        // Bilateral 90° lateral pipe (DN 20)
        const latPipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.011, 0.011, halfSpan * 2, 10),
          branchMat
        );
        latPipe.rotation.z = Math.PI / 2;
        latPipe.position.set(cx, yBase, bz);
        this.aerationGroup.add(latPipe);

        // 45° Downward Orifices spaced along each lateral branch (Fig 7: 27 mm spacing visually represented)
        for (const side of [-1, 1]) {
          for (let h = 1; h <= 4; h++) {
            const hx = cx + side * (h * 0.052);
            for (const dirZ of [-1, 1]) {
              const hole = new THREE.Mesh(holeGeo, holeMat);
              hole.position.set(hx, yBase - 0.009, bz + dirZ * 0.009);
              this.aerationGroup.add(hole);

              // Register bubble emitters from each 45° orifice!
              for (let b = 0; b < 2; b++) {
                this.bubbles.push({
                  baseX: hx,
                  baseY: yBase - 0.01,
                  baseZ: bz + dirZ * 0.01,
                  dirZ,
                  phase: Math.random(),
                  speed: 0.42 + Math.random() * 0.28,
                  size: 0.0075 + Math.random() * 0.006,
                  wobbleSeed: Math.random() * Math.PI * 2,
                });
              }
            }
          }

          // Vertical Purge Columns (Colunas de Purga / Risers, Fig 6 & 8) at outer ends of branches
          const riserX = cx + side * halfSpan;
          const riserH = yPurgeHeader - yBase;
          const riser = new THREE.Mesh(
            new THREE.CylinderGeometry(0.0095, 0.0095, riserH, 8),
            purgePipeMat
          );
          riser.position.set(riserX, yBase + riserH / 2, bz);
          this.purgeGroup.add(riser);

          // 90° smooth elbow visual collar at bottom & top
          const elbowBot = new THREE.Mesh(new THREE.SphereGeometry(0.0125, 8, 8), purgePipeMat);
          elbowBot.position.set(riserX, yBase, bz);
          this.purgeGroup.add(elbowBot);

          // Connect top of riser horizontally to nearest purge collector header rail
          const nearestRailX = purgeHeaderXs.reduce((best, cand) =>
            Math.abs(cand - riserX) < Math.abs(best - riserX) ? cand : best
          );
          const spanToRail = Math.abs(nearestRailX - riserX);
          if (spanToRail > 0.01) {
            const bridge = new THREE.Mesh(
              new THREE.CylinderGeometry(0.009, 0.009, spanToRail, 8),
              purgePipeMat
            );
            bridge.rotation.z = Math.PI / 2;
            bridge.position.set((riserX + nearestRailX) / 2, yPurgeHeader, bz);
            this.purgeGroup.add(bridge);
          }
        }
      }
    }

    // 4 Overhead Purge Collector Rails + 4 PVC Ball Valves DN 20 (Registros de Esfera, Fig 8 & 9!)
    const valveBodyMat = new THREE.MeshStandardMaterial({ color: 0x6b7785, roughness: 0.35, metalness: 0.22 });
    const valveNutMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.25 });
    const valveHandleMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.3, metalness: 0.1 });
    this.partMaterials.purge.push(valveBodyMat);

    for (const rx of purgeHeaderXs) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.72, 10), purgePipeMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(rx, yPurgeHeader, 0.14);
      this.purgeGroup.add(rail);

      // Detailed PVC Ball Valve (Figura 9) at the +Z extremity of each rail
      const valveGroup = new THREE.Group();
      valveGroup.position.set(rx, yPurgeHeader, 1.54);

      const sphereBody = new THREE.Mesh(new THREE.SphereGeometry(0.027, 14, 14), valveBodyMat);
      valveGroup.add(sphereBody);

      const nut1 = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.022, 8), valveNutMat);
      nut1.rotation.x = Math.PI / 2;
      nut1.position.z = -0.028;
      valveGroup.add(nut1);

      const nut2 = nut1.clone();
      nut2.position.z = 0.028;
      valveGroup.add(nut2);

      // Rotatable T-handle (rotates 90° between Closed/Open)
      const handlePivot = new THREE.Group();
      handlePivot.position.y = 0.028;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.024, 8), valveHandleMat);
      stem.position.y = 0.01;
      handlePivot.add(stem);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.013, 0.018), valveHandleMat);
      lever.position.y = 0.024;
      handlePivot.add(lever);
      valveGroup.add(handlePivot);
      this.valveHandles.push(handlePivot);

      this.purgeGroup.add(valveGroup);

      // Purge discharge jet particles from valve outlet when OPEN
      for (let j = 0; j < 18; j++) {
        this.purgeJets.push({
          origin: new THREE.Vector3(rx, yPurgeHeader, 1.59),
          phase: Math.random(),
          spreadX: (Math.random() - 0.5) * 0.08,
          spreadY: (Math.random() - 0.5) * 0.08,
        });
      }
    }

    // Instanced Air Bubbles (from 45° downward orifices)
    const bubbleGeo = new THREE.SphereGeometry(1, 8, 8);
    const bubbleMat = new THREE.MeshPhysicalMaterial({
      color: 0xa5f3fc,
      emissive: 0x22d3ee,
      emissiveIntensity: 0.45,
      roughness: 0.1,
      transparent: true,
      opacity: 0.78,
    });
    this.bubbleInstanced = new THREE.InstancedMesh(bubbleGeo, bubbleMat, this.bubbles.length);
    this.aerationGroup.add(this.bubbleInstanced);

    // Instanced Purge Jets
    const jetGeo = new THREE.SphereGeometry(0.016, 6, 6);
    const jetMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.75,
    });
    this.purgeJetInstanced = new THREE.InstancedMesh(jetGeo, jetMat, this.purgeJets.length);
    this.purgeJetInstanced.visible = false;
    this.purgeGroup.add(this.purgeJetInstanced);
  }

  private buildSprayAndRecirculation(): void {
    const sprayPipeMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.35,
      metalness: 0.25,
    });
    const nozzleMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.25,
      metalness: 0.72,
    });
    const recircBlueMat = new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.25,
      roughness: 0.3,
      metalness: 0.2,
    });

    this.partMaterials.spray.push(sprayPipeMat, nozzleMat);
    this.partMaterials.recirc.push(recircBlueMat);

    const yTop = 1.15;

    // 3 Suspended Overhead Spray Distribution Pipes (1 per channel, Fig 11)
    for (const cx of CHANNEL_X) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 2.75, 10), sprayPipeMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(cx, yTop, 0);
      this.sprayGroup.add(pipe);
    }

    // Front & Rear Overhead Cross Headers
    const frontHeader = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 1.38, 10), sprayPipeMat);
    frontHeader.rotation.z = Math.PI / 2;
    frontHeader.position.set(0, yTop, -1.36);
    this.sprayGroup.add(frontHeader);

    const rearHeader = frontHeader.clone();
    rearHeader.position.set(0, yTop, 1.36);
    this.sprayGroup.add(rearHeader);

    // Supply vertical riser from inlet base to overhead spray manifold
    const sprayFeed = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.94, 10), sprayPipeMat);
    sprayFeed.position.set(CHANNEL_X[0], 0.22 + 0.47, -1.36);
    this.sprayGroup.add(sprayFeed);

    // 15 Two-Fluid Atomizing Nozzles (5 per channel, Fig 11!)
    const nozzleZs = [-1.02, -0.51, 0.0, 0.51, 1.02];
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    for (const cx of CHANNEL_X) {
      for (const nz of nozzleZs) {
        // Nozzle body (Fig 11)
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.010, 0.048, 8), nozzleMat);
        body.position.set(cx, yTop - 0.032, nz);
        this.sprayGroup.add(body);

        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.010, 8, 8), nozzleMat);
        tip.position.set(cx, yTop - 0.056, nz);
        this.sprayGroup.add(tip);

        // Atomized mist cone
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.36, 12, 1, true), coneMat);
        cone.position.set(cx, yTop - 0.24, nz);
        this.sprayGroup.add(cone);
        this.sprayCones.push(cone);

        // Droplet particles per nozzle
        for (let d = 0; d < 26; d++) {
          this.sprayDrops.push({
            nozzleX: cx,
            nozzleY: yTop - 0.06,
            nozzleZ: nz,
            phase: Math.random(),
            angle: Math.random() * Math.PI * 2,
            spread: 0.03 + Math.random() * 0.16,
            speed: 0.85 + Math.random() * 0.5,
          });
        }
      }
    }

    const dropGeo = new THREE.SphereGeometry(0.0055, 5, 5);
    const dropMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.82,
    });
    this.sprayInstanced = new THREE.InstancedMesh(dropGeo, dropMat, this.sprayDrops.length);
    this.sprayGroup.add(this.sprayInstanced);

    // Blue External Recirculation Loop (Figura 11 — blue pipe around exterior perimeter!)
    const pts = [
      new THREE.Vector3(CHANNEL_X[2], yTop, 1.36),
      new THREE.Vector3(1.16, yTop, 1.36),
      new THREE.Vector3(1.16, yTop, 1.59),
      new THREE.Vector3(1.16, 0.14, 1.59),
      new THREE.Vector3(1.16, 0.14, -1.62),
      new THREE.Vector3(CHANNEL_X[0], 0.14, -1.62),
      new THREE.Vector3(CHANNEL_X[0], 0.22, -1.62),
    ];
    this.recircCurve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.08);
    const recircTube = new THREE.Mesh(
      new THREE.TubeGeometry(this.recircCurve, 96, 0.018, 10, false),
      recircBlueMat
    );
    this.recircGroup.add(recircTube);

    // Animated cyan flow beads inside/along blue recirculation line
    const pulseMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const pulseGeo = new THREE.SphereGeometry(0.027, 8, 8);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(pulseGeo, pulseMat);
      this.recircGroup.add(m);
      this.recircPulseMeshes.push({ mesh: m, t: i / 10 });
    }
  }

  private buildStreamlines(): void {
    // 1. PROPOSED SERPENTINE 3D FLOW (Matches SolidWorks Flow Simulation Fig 12, 13, 14!)
    const laneOffsets = [-0.17, -0.06, 0.06, 0.17];
    const yHigh = 0.65;
    const yMid = 0.42;
    const yLow = 0.19;

    for (let i = 0; i < laneOffsets.length; i++) {
      const off = laneOffsets[i];
      const vOff = (i % 2 === 0 ? -1 : 1) * 0.03;
      const pts: THREE.Vector3[] = [
        // Channel 1: enters bottom-left (-Z), goes OVER -0.7, UNDER 0.0, OVER +0.7
        new THREE.Vector3(CHANNEL_X[0] + off * 0.3, 0.22, -1.36),
        new THREE.Vector3(CHANNEL_X[0] + off, yLow + vOff, -1.05),
        new THREE.Vector3(CHANNEL_X[0] + off, yHigh + vOff, -0.70), // over baffle 1
        new THREE.Vector3(CHANNEL_X[0] + off, yMid + vOff, -0.35),
        new THREE.Vector3(CHANNEL_X[0] + off, yLow + vOff, 0.0),   // under baffle 2
        new THREE.Vector3(CHANNEL_X[0] + off, yMid + vOff, 0.35),
        new THREE.Vector3(CHANNEL_X[0] + off, yHigh + vOff, 0.70), // over baffle 3
        new THREE.Vector3(CHANNEL_X[0] + off, yMid, 1.16),
        // U-turn around longitudinal wall 1 into Channel 2
        new THREE.Vector3(-0.32, yMid, 1.24 + off * 0.35),
        new THREE.Vector3(CHANNEL_X[1] - off, yMid, 1.16),
        // Channel 2: flows +Z -> -Z, goes UNDER +0.7, OVER 0.0, UNDER -0.7
        new THREE.Vector3(CHANNEL_X[1] - off, yLow + vOff, 0.70),  // under baffle
        new THREE.Vector3(CHANNEL_X[1] - off, yMid + vOff, 0.35),
        new THREE.Vector3(CHANNEL_X[1] - off, yHigh + vOff, 0.0),  // over baffle
        new THREE.Vector3(CHANNEL_X[1] - off, yMid + vOff, -0.35),
        new THREE.Vector3(CHANNEL_X[1] - off, yLow + vOff, -0.70), // under baffle
        new THREE.Vector3(CHANNEL_X[1] - off, yMid, -1.16),
        // U-turn around longitudinal wall 2 into Channel 3
        new THREE.Vector3(0.32, yMid, -1.24 - off * 0.35),
        new THREE.Vector3(CHANNEL_X[2] + off, yMid, -1.16),
        // Channel 3: flows -Z -> +Z, goes OVER -0.7, UNDER 0.0, OVER +0.7, exits +Z
        new THREE.Vector3(CHANNEL_X[2] + off, yHigh + vOff, -0.70),
        new THREE.Vector3(CHANNEL_X[2] + off, yMid + vOff, -0.35),
        new THREE.Vector3(CHANNEL_X[2] + off, yLow + vOff, 0.0),
        new THREE.Vector3(CHANNEL_X[2] + off, yMid + vOff, 0.35),
        new THREE.Vector3(CHANNEL_X[2] + off, yHigh + vOff, 0.70),
        new THREE.Vector3(CHANNEL_X[2] + off * 0.5, 0.48, 1.12),
        new THREE.Vector3(CHANNEL_X[2], 0.46, 1.38),
      ];

      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.42);
      const tubeGeo = new THREE.TubeGeometry(curve, 220, 0.0085, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
      });
      this.colorizeStreamTube(tubeGeo, curve, 'velocity', 1.0);
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      this.propStreamGroup.add(tubeMesh);
      this.propTracks.push({ curve, tubeMesh });
    }

    // Proposed tracer particles (smooth glowing beads racing along the serpentine streamlines)
    const tracerGeo = new THREE.SphereGeometry(0.017, 7, 7);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const propCount = 160;
    this.propTracerInstanced = new THREE.InstancedMesh(tracerGeo, tracerMat, propCount);
    for (let i = 0; i < propCount; i++) {
      this.propTracerMeta.push({
        trackIdx: i % this.propTracks.length,
        t: Math.random(),
        speed: 0.055 + Math.random() * 0.018,
      });
    }
    this.propStreamGroup.add(this.propTracerInstanced);

    // 2. CONVENTIONAL HSSF SHORT-CIRCUITING STREAMLINES (Diagonal preferential path!)
    for (let i = 0; i < 4; i++) {
      const spread = (i - 1.5) * 0.14;
      const pts = [
        new THREE.Vector3(CHANNEL_X[0], 0.24, -1.36),
        new THREE.Vector3(-0.35 + spread * 0.7, 0.40 + spread * 0.12, -0.65),
        new THREE.Vector3(0.02 + spread, 0.52 + spread * 0.15, 0.05),
        new THREE.Vector3(0.36 + spread * 0.6, 0.50 + spread * 0.1, 0.75),
        new THREE.Vector3(CHANNEL_X[2], 0.46, 1.38),
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const tubeGeo = new THREE.TubeGeometry(curve, 90, 0.012, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
      });
      this.colorizeStreamTube(tubeGeo, curve, 'velocity', 0.5);
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      this.convStreamGroup.add(tubeMesh);
      this.convTracks.push({ curve, tubeMesh });
    }

    const convCount = 90;
    this.convTracerInstanced = new THREE.InstancedMesh(tracerGeo, tracerMat, convCount);
    for (let i = 0; i < convCount; i++) {
      this.convTracerMeta.push({
        trackIdx: i % this.convTracks.length,
        t: Math.random(),
        speed: 0.15 + Math.random() * 0.04, // faster short-circuit!
      });
    }
    this.convStreamGroup.add(this.convTracerInstanced);
  }

  private buildConventionalDeadZones(): void {
    // Visual red/amber stagnant dead zones in corners of a conventional unbaffled wetland
    const deadMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x7f1d1d,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const dz1 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.50, 1.35), deadMat);
    dz1.position.set(-0.52, 0.44, 0.65);
    this.conventionalDeadZonesGroup.add(dz1);

    const dz2 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.50, 1.35), deadMat);
    dz2.position.set(0.52, 0.44, -0.65);
    this.conventionalDeadZonesGroup.add(dz2);
  }

  private getStreamColor(
    curve: THREE.CatmullRomCurve3,
    t: number,
    mode: StreamColorMode,
    doFactor: number,
    out: THREE.Color
  ): THREE.Color {
    if (mode === 'velocity') {
      // Matches SolidWorks Flow Simulation Velocity (Y) legend: -0.002 (blue) -> 0 (green) -> +0.002 (yellow/red)
      const tan = curve.getTangentAt(Math.min(0.999, Math.max(0.001, t)));
      const vyNorm = Math.max(-1, Math.min(1, tan.y * 1.45)); // -1..+1
      // SolidWorks rainbow scale: blue (0.64) -> cyan (0.5) -> green (0.33) -> yellow (0.16) -> red (0.0)
      const hue = 0.33 - vyNorm * 0.31;
      out.setHSL(Math.max(0, Math.min(0.66, hue)), 0.92, 0.52);
    } else if (mode === 'bod') {
      // Influent high BOD (amber/red-orange) -> treated effluent (emerald/cyan)
      const hue = 0.07 + t * 0.44; // orange -> yellow -> green -> cyan
      out.setHSL(hue, 0.88, 0.50);
    } else {
      // Dissolved oxygen: anoxic deep blue/violet -> oxygenated cyan-emerald
      const ox = Math.min(1, 0.15 + doFactor * (0.45 + 0.45 * Math.sin(t * Math.PI * 5) * 0.25 + t * 0.4));
      const hue = 0.68 - ox * 0.22; // violet-blue -> bright cyan
      out.setHSL(hue, 0.9, 0.42 + ox * 0.18);
    }
    return out;
  }

  private colorizeStreamTube(
    geo: THREE.TubeGeometry,
    curve: THREE.CatmullRomCurve3,
    mode: StreamColorMode,
    doFactor: number
  ): void {
    const pos = geo.attributes.position;
    const count = pos.count;
    const colors = new Float32Array(count * 3);
    const tubularSegments = geo.parameters.tubularSegments;
    const radialSegments = geo.parameters.radialSegments;
    const ringVerts = radialSegments + 1;
    const c = new THREE.Color();

    for (let i = 0; i <= tubularSegments; i++) {
      const t = i / tubularSegments;
      this.getStreamColor(curve, t, mode, doFactor, c);
      for (let j = 0; j < ringVerts; j++) {
        const idx = i * ringVerts + j;
        if (idx < count) {
          colors[idx * 3] = c.r;
          colors[idx * 3 + 1] = c.g;
          colors[idx * 3 + 2] = c.b;
        }
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  public recolorStreamlines(doFactor: number): void {
    for (const tr of this.propTracks) {
      this.colorizeStreamTube(
        tr.tubeMesh.geometry as THREE.TubeGeometry,
        tr.curve,
        this.options.colorMode,
        doFactor
      );
    }
    for (const tr of this.convTracks) {
      this.colorizeStreamTube(
        tr.tubeMesh.geometry as THREE.TubeGeometry,
        tr.curve,
        this.options.colorMode,
        0.15
      );
    }
  }

  public applyVisualOptions(): void {
    const o = this.options;
    const isConv = o.showConventional3D;

    this.serpentineBafflesGroup.visible = !isConv;
    this.conventionalDeadZonesGroup.visible = isConv;

    this.propStreamGroup.visible = o.showStreamlines && !isConv;
    this.convStreamGroup.visible = o.showStreamlines && isConv;

    this.aerationGroup.visible = o.showAeration && !isConv;
    this.purgeGroup.visible = o.showPurge && !isConv;
    this.sprayGroup.visible = o.showSpray && !isConv;
    this.recircGroup.visible = o.showSpray && !isConv;
    this.macrophytesGroup.visible = o.showMacrophytes;

    // Gravel opacity / cutaway
    this.gravelMainMat.opacity = o.mediaOpacity;
    this.gravelCoarseMat.opacity = Math.min(0.65, o.mediaOpacity * 1.15);
    this.mediaGroup.visible = true;

    // Front/right wall cutaway for clear SolidWorks Side View (Fig 13)
    this.frontWallMat.opacity = o.wallCutaway ? 0.14 : 1.0;
    this.frontWallMat.depthWrite = !o.wallCutaway;

    // Highlight BOM subsystem on hover/click
    for (const [key, mats] of Object.entries(this.partMaterials)) {
      const active = o.highlightPart === key;
      for (const m of mats) {
        m.emissive.setHex(active ? 0x38bdf8 : key === 'recirc' ? 0x1d4ed8 : 0x000000);
        m.emissiveIntensity = active ? 0.75 : key === 'recirc' ? 0.25 : 0;
      }
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    const presets: Record<CameraPreset, { pos: [number, number, number]; look: [number, number, number]; cutaway?: boolean }> = {
      iso: { pos: [3.2, 2.3, 3.1], look: [0, 0.42, 0], cutaway: false },
      top: { pos: [0.01, 4.3, 0.02], look: [0, 0.35, 0], cutaway: false },
      side: { pos: [3.65, 0.65, 0.0], look: [0, 0.45, 0], cutaway: true },
      aeration: { pos: [2.15, 1.35, -2.25], look: [0, 0.25, -0.2], cutaway: true },
      orifice: { pos: [0.42, 0.40, -0.78], look: [0.0, 0.18, -0.52], cutaway: true },
      purge: { pos: [1.55, 1.55, 2.45], look: [0.1, 0.98, 1.35], cutaway: false },
      spray: { pos: [2.5, 1.85, 2.35], look: [0, 0.9, 0.1], cutaway: false },
      conventional: { pos: [2.85, 2.45, 2.55], look: [0, 0.42, 0], cutaway: false },
    };

    const p = presets[preset];
    this.camTargetPos = new THREE.Vector3(...p.pos);
    this.camTargetLook = new THREE.Vector3(...p.look);
    if (p.cutaway !== undefined) {
      this.options.wallCutaway = p.cutaway;
      this.applyVisualOptions();
    }
  }

  public resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  public update(dtSec: number, engine: WetlandSimulationEngine): void {
    if (this.disposed) return;
    this.elapsed += dtSec;

    // Smooth camera preset transition
    if (this.camTargetPos && this.camTargetLook) {
      const k = Math.min(1, dtSec * 4.5);
      this.camera.position.lerp(this.camTargetPos, k);
      this.controls.target.lerp(this.camTargetLook, k);
      if (
        this.camera.position.distanceTo(this.camTargetPos) < 0.02 &&
        this.controls.target.distanceTo(this.camTargetLook) < 0.02
      ) {
        this.camTargetPos = null;
        this.camTargetLook = null;
      }
    }

    const activeMetrics = this.options.showConventional3D ? engine.conventional : engine.proposed;

    // 1. Update water table height & ponding visual
    const waterY = 0.08 + activeMetrics.waterLevelRatio * 0.67; // 0.75 = gravel top
    this.waterMesh.position.y = Math.min(0.83, waterY);
    if (activeMetrics.ponding) {
      this.waterMat.color.setHex(0x6b7c2d); // stagnant greenish-amber ponded water
      this.waterMat.opacity = 0.56;
    } else {
      const cleanFactor = Math.min(1, activeMetrics.bodRemovalPct / 95);
      this.tmpColor.setRGB(
        0.18 - cleanFactor * 0.1,
        0.52 + cleanFactor * 0.18,
        0.65 + cleanFactor * 0.2
      );
      this.waterMat.color.copy(this.tmpColor);
      this.waterMat.opacity = 0.30;
    }

    // Outlet effluent color matches BOD removal quality
    const effQuality = Math.max(0, Math.min(1, (activeMetrics.bodRemovalPct - 45) / 50));
    this.outletStreamMat.color.setHSL(0.08 + effQuality * 0.44, 0.85, 0.52);

    // 2. Biofilm / Clogging overlay opacity
    for (let i = 0; i < this.clogOverlayMeshes.length; i++) {
      const mat = this.clogOverlayMeshes[i].material as THREE.MeshStandardMaterial;
      const inletWeight = i === 0 ? 1.35 : i === 1 ? 1.0 : 0.65;
      const clogVis = Math.max(0, (activeMetrics.totalClogging - 0.06) * 1.15 * inletWeight);
      mat.opacity = Math.min(0.62, clogVis);
    }

    // 3. H2S Odor Wisps during ponding / high H2S risk
    const showH2s = activeMetrics.h2sRiskPct > 45;
    this.h2sParticlesInstanced.visible = showH2s;
    if (showH2s) {
      const mat = this.h2sParticlesInstanced.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(0.6, (activeMetrics.h2sRiskPct - 40) / 100);
      for (let i = 0; i < this.h2sSeeds.length; i++) {
        const s = this.h2sSeeds[i];
        const p = (s.phase + this.elapsed * 0.32) % 1;
        this.dummy.position.set(
          s.x + Math.sin(this.elapsed * 2 + i) * 0.05,
          0.76 + p * 0.55,
          s.z
        );
        const sc = Math.sin(p * Math.PI) * 1.25;
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        this.h2sParticlesInstanced.setMatrixAt(i, this.dummy.matrix);
      }
      this.h2sParticlesInstanced.instanceMatrix.needsUpdate = true;
    }

    // 4. Macrophyte gentle wind sway + ROL glow pulse
    if (this.macrophytesGroup.visible) {
      this.reedGroup.children.forEach((tuft, idx) => {
        tuft.rotation.z = Math.sin(this.elapsed * 1.6 + idx * 0.7) * 0.035;
        tuft.rotation.x = Math.cos(this.elapsed * 1.2 + idx * 0.5) * 0.025;
      });
      const rolPulse = 0.1 + Math.sin(this.elapsed * 2.5) * 0.04;
      this.rolHalos.forEach((h) => {
        (h.material as THREE.MeshBasicMaterial).opacity = rolPulse;
      });
    }

    // 5. Animate 4 PVC Ball Valve handles (smooth 90° turn) + Purge Discharge Jets
    const targetValveAngle = engine.params.purgeValvesOpen ? Math.PI / 2 : 0;
    this.valveOpenAngle += (targetValveAngle - this.valveOpenAngle) * Math.min(1, dtSec * 8);
    for (const h of this.valveHandles) {
      h.rotation.y = this.valveOpenAngle;
      // Color green when open (purge), red when closed (sealed operation)
      const leverMesh = h.children[1] as THREE.Mesh;
      const lm = leverMesh.material as THREE.MeshStandardMaterial;
      lm.color.setHex(engine.params.purgeValvesOpen ? 0x22c55e : 0xef4444);
    }

    const purgeFlowActive =
      !this.options.showConventional3D &&
      this.options.showPurge &&
      engine.params.purgeValvesOpen &&
      (engine.aerationActiveNow || engine.pulseIntensity > 0.05);
    this.purgeJetInstanced.visible = purgeFlowActive;
    if (purgeFlowActive) {
      for (let i = 0; i < this.purgeJets.length; i++) {
        const j = this.purgeJets[i];
        const p = (j.phase + this.elapsed * 2.4) % 1;
        this.dummy.position.set(
          j.origin.x + j.spreadX * p * 2.2,
          j.origin.y + j.spreadY * p * 2.0 - p * p * 0.18,
          j.origin.z + p * 0.52
        );
        this.dummy.scale.setScalar(0.6 + p * 1.5);
        this.dummy.updateMatrix();
        this.purgeJetInstanced.setMatrixAt(i, this.dummy.matrix);
      }
      this.purgeJetInstanced.instanceMatrix.needsUpdate = true;
    }

    // 6. Animate 45° Orifice Air Bubbles (Normal Aeration + High-Intensity Pneumatic Pulse!)
    const bubblesActive =
      !this.options.showConventional3D &&
      this.options.showAeration &&
      !engine.params.purgeValvesOpen &&
      (engine.aerationActiveNow || engine.pulseIntensity > 0.05);
    this.bubbleInstanced.visible = bubblesActive;
    if (bubblesActive) {
      const airBoost = (engine.params.aerationFlowLMin / 45) * (1 + engine.pulseIntensity * 2.1);
      const scaleBoost = 1 + engine.pulseIntensity * 0.85;
      for (let i = 0; i < this.bubbles.length; i++) {
        const b = this.bubbles[i];
        b.phase = (b.phase + dtSec * b.speed * Math.max(0.45, airBoost)) % 1;
        const p = b.phase;
        // First 15% shoots outward & downward at 45° from orifice, then buoyantly rises through gravel!
        const jetDist = Math.min(1, p / 0.16) * 0.055;
        const riseY = p < 0.14 ? -jetDist * 0.45 : (p - 0.14) * 0.68;
        const wobbleX = Math.sin(this.elapsed * 7 + b.wobbleSeed + p * 10) * 0.014 * p;
        const wobbleZ = Math.cos(this.elapsed * 6 + b.wobbleSeed + p * 9) * 0.014 * p;

        this.dummy.position.set(
          b.baseX + wobbleX,
          b.baseY + riseY,
          b.baseZ + b.dirZ * jetDist + wobbleZ
        );
        const fade = p < 0.08 ? p / 0.08 : p > 0.88 ? (1 - p) / 0.12 : 1;
        this.dummy.scale.setScalar(b.size * scaleBoost * fade);
        this.dummy.updateMatrix();
        this.bubbleInstanced.setMatrixAt(i, this.dummy.matrix);
      }
      this.bubbleInstanced.instanceMatrix.needsUpdate = true;
    }

    // 7. Animate 15 Two-Fluid Spray Nozzles + Blue Recirculation Loop
    const sprayActive =
      !this.options.showConventional3D && this.options.showSpray && engine.params.sprayEnabled;
    this.sprayInstanced.visible = sprayActive;
    for (const c of this.sprayCones) {
      c.visible = sprayActive;
      (c.material as THREE.MeshBasicMaterial).opacity =
        0.08 + (engine.params.spraySplitPct / 40) * 0.14;
    }
    if (sprayActive) {
      for (let i = 0; i < this.sprayDrops.length; i++) {
        const d = this.sprayDrops[i];
        d.phase = (d.phase + dtSec * d.speed) % 1;
        const p = d.phase;
        const r = d.spread * p;
        this.dummy.position.set(
          d.nozzleX + Math.cos(d.angle) * r,
          d.nozzleY - p * 0.36,
          d.nozzleZ + Math.sin(d.angle) * r
        );
        this.dummy.scale.setScalar(0.75 + p * 0.5);
        this.dummy.updateMatrix();
        this.sprayInstanced.setMatrixAt(i, this.dummy.matrix);
      }
      this.sprayInstanced.instanceMatrix.needsUpdate = true;
    }

    const recircActive =
      !this.options.showConventional3D &&
      this.options.showSpray &&
      engine.params.sprayEnabled &&
      engine.params.recirculationOn;
    for (const rp of this.recircPulseMeshes) {
      rp.mesh.visible = recircActive;
      if (recircActive) {
        rp.t = (rp.t + dtSec * 0.24) % 1;
        this.recircCurve.getPointAt(rp.t, rp.mesh.position);
      }
    }

    // 8. Animate CFD Streamline Tracer Particles
    const flowSpeedMult = Math.max(0.4, engine.params.flowRateM3Day / 1.2);
    if (this.propStreamGroup.visible) {
      const doNorm = Math.min(1, engine.proposed.doMgL / 6.5);
      for (let i = 0; i < this.propTracerMeta.length; i++) {
        const tm = this.propTracerMeta[i];
        tm.t = (tm.t + dtSec * tm.speed * flowSpeedMult) % 1;
        const track = this.propTracks[tm.trackIdx];
        track.curve.getPointAt(tm.t, this.dummy.position);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.propTracerInstanced.setMatrixAt(i, this.dummy.matrix);
        this.getStreamColor(track.curve, tm.t, this.options.colorMode, doNorm, this.tmpColor);
        this.propTracerInstanced.setColorAt(i, this.tmpColor);
      }
      this.propTracerInstanced.instanceMatrix.needsUpdate = true;
      if (this.propTracerInstanced.instanceColor) {
        this.propTracerInstanced.instanceColor.needsUpdate = true;
      }
    }

    if (this.convStreamGroup.visible) {
      for (let i = 0; i < this.convTracerMeta.length; i++) {
        const tm = this.convTracerMeta[i];
        tm.t = (tm.t + dtSec * tm.speed * flowSpeedMult) % 1;
        const track = this.convTracks[tm.trackIdx];
        track.curve.getPointAt(tm.t, this.dummy.position);
        this.dummy.scale.setScalar(1.05);
        this.dummy.updateMatrix();
        this.convTracerInstanced.setMatrixAt(i, this.dummy.matrix);
        this.getStreamColor(track.curve, tm.t, this.options.colorMode, 0.15, this.tmpColor);
        this.convTracerInstanced.setColorAt(i, this.tmpColor);
      }
      this.convTracerInstanced.instanceMatrix.needsUpdate = true;
      if (this.convTracerInstanced.instanceColor) {
        this.convTracerInstanced.instanceColor.needsUpdate = true;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.disposed = true;
    this.controls.dispose();
    this.renderer.dispose();
  }
}
