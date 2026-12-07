import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as opensheetmusicdisplay from 'opensheetmusicdisplay';
import { DEMO_SCORES } from './demo-scores.js';
import {
  WHITE_W,
  WHITE_PITCH,
  WHITE_D,
  WHITE_H,
  BLACK_W,
  BLACK_D,
  BLACK_H,
  STRIKE_LINE_Z,
  BLACK_PITCH_CLASSES,
  NOTE_NAMES,
  isBlackKey,
  midiToName,
  midiToFreq,
  KEY_LAYOUT
} from './piano-utils.js';
import { PianoSoundEngine } from './audio-engine.js';
import { FINGER_REST_X, assignFingerings } from './fingering.js';
import { buildTempoTimeline, findTempoSegment, findTempoSegmentByFraction, getArpeggioRollStep } from './tempo-utils.js';
import { applyExpressionMarks, dynamicVelocityFromMark } from './expression-utils.js';

// ============================================================================
// 5. Three.js 场景与固定俯视相机
// ============================================================================
const canvasEl = document.getElementById('three-canvas');
const renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.00;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05080f);
scene.fog = new THREE.FogExp2(0x05080f, 0.022);

const pmremGenerator = new THREE.PMREMGenerator(renderer);
scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.28;

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 60);

function updateFixedOverheadCamera() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;

  const halfFovRad = THREE.MathUtils.degToRad(camera.fov * 0.5);
  const tanHalfFov = Math.tan(halfFovRad);

  const halfWNeeded = 6.82;
  const dist = Math.max(9.2, halfWNeeded / (tanHalfFov * camera.aspect));
  const halfHWorld = dist * tanHalfFov;

  // 琴键前缘为 +WHITE_D/2，留白从约 3% 提升到约 6%。
  const bottomAnchorZ = WHITE_D * 0.5 + 0.68;
  const tiltRad = THREE.MathUtils.degToRad(7.5);
  const targetZ = bottomAnchorZ - halfHWorld * 0.96;

  camera.position.set(0, dist * Math.cos(tiltRad), targetZ + dist * Math.sin(tiltRad));
  camera.lookAt(0, 0, targetZ);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

scene.add(new THREE.HemisphereLight(0xcbd5e1, 0x090d16, 0.36));

const mainLight = new THREE.DirectionalLight(0xfff6eb, 1.18);
mainLight.position.set(1.2, 8.5, 2.8);
mainLight.castShadow = true;
mainLight.shadow.mapSize.set(2048, 2048);
mainLight.shadow.camera.left = -7.2;
mainLight.shadow.camera.right = 7.2;
mainLight.shadow.camera.top = 3.0;
mainLight.shadow.camera.bottom = -3.0;
mainLight.shadow.camera.near = 2.0;
mainLight.shadow.camera.far = 16.0;
mainLight.shadow.bias = -0.0004;
scene.add(mainLight);

const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.38);
rimLight.position.set(-4.0, 4.5, -5.0);
scene.add(rimLight);

// ============================================================================
// 6. 底部 88 键钢琴建模 + 严守键边界的高对比度发光特效
// ============================================================================
const pianoGroup = new THREE.Group();
scene.add(pianoGroup);

const keyObjects = new Map();
const clickableKeyMeshes = [];

const whiteKeyGeo = new RoundedBoxGeometry(WHITE_W, WHITE_H, WHITE_D, 3, 0.014);
const blackKeyGeo = new RoundedBoxGeometry(BLACK_W, BLACK_H, BLACK_D, 3, 0.015);

const whiteBaseColor = new THREE.Color(0xcac6bc);
const blackBaseColor = new THREE.Color(0x10141c);

const LH_GLOW = new THREE.Color(0x00ccff);
const RH_GLOW = new THREE.Color(0xff8000);
const MANUAL_GLOW = new THREE.Color(0x00f59b);

const keyTopClipPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0.748);

function createRadialGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 58);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.18)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createKeyTopLEDTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const ctx = c.getContext('2d');
  const vGrad = ctx.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  vGrad.addColorStop(0.03, 'rgba(255,255,255,1.0)');
  vGrad.addColorStop(0.55, 'rgba(255,255,255,0.96)');
  vGrad.addColorStop(0.97, 'rgba(255,255,255,0.88)');
  vGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 64, 256);

  const hGrad = ctx.createLinearGradient(0, 0, 64, 0);
  hGrad.addColorStop(0.0, 'rgba(255,255,255,0.10)');
  hGrad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
  hGrad.addColorStop(1.0, 'rgba(255,255,255,0.10)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 4, 64, 248);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

const radialGlowTex = createRadialGlowTexture();
const keyLEDTex = createKeyTopLEDTexture();

function buildPianoKeyboard() {
  const caseMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a0d14, roughness: 0.22, metalness: 0.15, clearcoat: 0.9
  });

  const bed = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.24, 1.94), caseMat);
  bed.position.set(0, -0.22, -0.08);
  bed.receiveShadow = true;
  pianoGroup.add(bed);

  const strikeHairline = new THREE.Mesh(
    new THREE.PlaneGeometry(12.74, 0.022),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8, transparent: true, opacity: 0.24,
      blending: THREE.AdditiveBlending, depthWrite: false
    })
  );
  strikeHairline.rotation.x = -Math.PI / 2;
  strikeHairline.position.set(0, 0.103, STRIKE_LINE_Z);
  pianoGroup.add(strikeHairline);

  const cheekGeo = new RoundedBoxGeometry(0.26, 0.30, 1.80, 3, 0.025);
  const leftCheek = new THREE.Mesh(cheekGeo, caseMat);
  leftCheek.position.set(-6.45, 0.01, -0.04);
  pianoGroup.add(leftCheek);

  const rightCheek = new THREE.Mesh(cheekGeo, caseMat);
  rightCheek.position.set(6.45, 0.01, -0.04);
  pianoGroup.add(rightCheek);

  const laneBg = new THREE.Mesh(
    new THREE.PlaneGeometry(14.0, 12.0),
    new THREE.MeshStandardMaterial({ color: 0x05080f, roughness: 0.92, metalness: 0.05 })
  );
  laneBg.rotation.x = -Math.PI / 2;
  laneBg.position.set(0, -0.02, -6.75);
  laneBg.receiveShadow = true;
  pianoGroup.add(laneBg);

  const guideMat = new THREE.MeshBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.18 });
  for (let midi = 21; midi <= 108; midi++) {
    if (midi % 12 === 0) {
      const info = KEY_LAYOUT.get(midi);
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 11.5), guideMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(info.x - WHITE_PITCH * 0.5, 0.002, -6.5);
      pianoGroup.add(line);
    }
  }

  const whiteLedGeo = new THREE.PlaneGeometry(WHITE_W * 0.95, WHITE_D * 0.97);
  const blackLedGeo = new THREE.PlaneGeometry(BLACK_W * 0.91, BLACK_D * 0.95);
  const whiteHaloGeo = new THREE.PlaneGeometry(WHITE_W * 2.2, WHITE_D * 0.94);
  const blackHaloGeo = new THREE.PlaneGeometry(BLACK_W * 2.3, BLACK_D * 0.92);
  const flashBarGeo = new THREE.BoxGeometry(WHITE_W * 0.96, 0.036, 0.045);
  const ringGeo = new THREE.RingGeometry(0.12, 0.19, 24);

  for (let midi = 21; midi <= 108; midi++) {
    const info = KEY_LAYOUT.get(midi);
    const pivot = new THREE.Group();
    pivot.position.set(info.x, 0, -0.75);

    let mat, mesh, ledMesh, ledMat;
    if (!info.isBlack) {
      mat = new THREE.MeshPhysicalMaterial({
        color: whiteBaseColor.clone(), roughness: 0.30, clearcoat: 0.35
      });
      mesh = new THREE.Mesh(whiteKeyGeo, mat);
      mesh.position.set(0, 0, WHITE_D * 0.5);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.midi = midi;
      pivot.add(mesh);
      clickableKeyMeshes.push(mesh);

      ledMat = new THREE.MeshBasicMaterial({
        map: keyLEDTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false
      });
      ledMesh = new THREE.Mesh(whiteLedGeo, ledMat);
      ledMesh.rotation.x = -Math.PI / 2;
      ledMesh.position.set(0, WHITE_H * 0.5 + 0.003, WHITE_D * 0.5);
      pivot.add(ledMesh);

      if (midi % 12 === 0) {
        const cCanvas = document.createElement('canvas');
        cCanvas.width = 64; cCanvas.height = 64;
        const cCtx = cCanvas.getContext('2d');
        cCtx.fillStyle = midi === 60 ? '#d97706' : '#64748b';
        cCtx.font = 'bold 26px sans-serif';
        cCtx.textAlign = 'center';
        cCtx.textBaseline = 'middle';
        cCtx.fillText(`C${Math.floor(midi / 12) - 1}`, 32, 34);
        const decal = new THREE.Mesh(
          new THREE.PlaneGeometry(0.16, 0.16),
          new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cCanvas), transparent: true, opacity: 0.85 })
        );
        decal.rotation.x = -Math.PI / 2;
        decal.position.set(0, WHITE_H * 0.5 + 0.005, WHITE_D - 0.12);
        pivot.add(decal);
      }
    } else {
      mat = new THREE.MeshPhysicalMaterial({
        color: blackBaseColor.clone(), roughness: 0.28, clearcoat: 0.40
      });
      mesh = new THREE.Mesh(blackKeyGeo, mat);
      mesh.position.set(0, BLACK_H * 0.5 + WHITE_H * 0.42, BLACK_D * 0.5);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.midi = midi;
      pivot.add(mesh);
      clickableKeyMeshes.push(mesh);

      ledMat = new THREE.MeshBasicMaterial({
        map: keyLEDTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false
      });
      ledMesh = new THREE.Mesh(blackLedGeo, ledMat);
      ledMesh.rotation.x = -Math.PI / 2;
      ledMesh.position.set(0, BLACK_H + WHITE_H * 0.42 + 0.003, BLACK_D * 0.5);
      pivot.add(ledMesh);
    }

    const haloMat = new THREE.MeshBasicMaterial({
      map: radialGlowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      clippingPlanes: [keyTopClipPlane]
    });
    const halo = new THREE.Mesh(info.isBlack ? blackHaloGeo : whiteHaloGeo, haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(0, info.isBlack ? 0.235 : 0.112, info.isBlack ? BLACK_D * 0.50 : WHITE_D * 0.50);
    pivot.add(halo);

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false
    });
    const flashBar = new THREE.Mesh(flashBarGeo, flashMat);
    flashBar.position.set(0, info.isBlack ? 0.228 : 0.108, 0.035);
    flashBar.scale.x = info.isBlack ? 0.62 : 1.0;
    pivot.add(flashBar);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      clippingPlanes: [keyTopClipPlane]
    });
    const pulseRing = new THREE.Mesh(ringGeo, ringMat);
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.set(info.x, 0.135, -0.71);
    pianoGroup.add(pulseRing);

    pianoGroup.add(pivot);

    keyObjects.set(midi, {
      pivot, mesh, mat, isBlack: info.isBlack,
      ledMesh, ledMat,
      halo, haloMat, flashBar, flashMat, pulseRing, ringMat,
      targetPress: 0, currentPress: 0,
      glowColor: null, lastGlowColor: new THREE.Color(0x00ccff),
      flashPulse: 0, ringAge: 99
    });
  }
}

buildPianoKeyboard();

// ============================================================================
// 7. 整体均匀发光的音符瀑布流（SDF 全包络光晕着色器）
// ============================================================================
const waterfallGroup = new THREE.Group();
scene.add(waterfallGroup);

const FALL_SPEED = 2.4;
const NOTE_GLOW_PAD = 0.15;
let waterfallItems = [];

const NOTE_AURA_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const NOTE_AURA_FRAG = `
  uniform vec3 uColor;
  uniform vec2 uHalfSize;
  uniform vec2 uTotalSize;
  uniform float uRadius;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * uTotalSize;
    float r = min(uRadius, min(uHalfSize.x, uHalfSize.y));
    vec2 b = max(vec2(0.0005), uHalfSize - vec2(r));
    vec2 q = abs(p) - b;
    float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;

    float pad = max(0.01, (uTotalSize.x - uHalfSize.x * 2.0) * 0.5);
    float glow = dist <= 0.0
      ? 1.0
      : exp(-dist * 11.0) * smoothstep(pad, pad * 0.12, dist);

    float alpha = glow * 0.58 * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function createNoteAuraMaterial(colorHex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uHalfSize: { value: new THREE.Vector2(0.1, 0.5) },
      uTotalSize: { value: new THREE.Vector2(0.5, 1.3) },
      uRadius: { value: 0.032 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: NOTE_AURA_VERT,
    fragmentShader: NOTE_AURA_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false
  });
}

const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);

function rebuildWaterfall(notes) {
  for (const item of waterfallItems) {
    waterfallGroup.remove(item);
    item.userData.coreMesh.geometry.dispose();
    item.userData.auraMat.dispose();
  }
  waterfallItems = [];

  const matCoreRH = new THREE.MeshStandardMaterial({
    color: 0xffc65c,
    emissive: 0xff8c00,
    emissiveIntensity: 1.55,
    roughness: 0.18,
    metalness: 0.05,
    toneMapped: false
  });
  const matCoreLH = new THREE.MeshStandardMaterial({
    color: 0x99f0ff,
    emissive: 0x00c8ff,
    emissiveIntensity: 1.55,
    roughness: 0.18,
    metalness: 0.05,
    toneMapped: false
  });

  for (const n of notes) {
    const info = KEY_LAYOUT.get(n.midi);
    if (!info) continue;
    const lenZ = Math.max(0.12, n.duration * FALL_SPEED * 0.93);
    const w = info.isBlack ? BLACK_W * 0.90 : WHITE_W * 0.80;

    const noteGroup = new THREE.Group();
    noteGroup.position.x = info.x;
    noteGroup.position.y = info.isBlack ? 0.145 : 0.115;

    const coreGeo = new RoundedBoxGeometry(w, 0.06, lenZ, 2, 0.015);
    const coreMesh = new THREE.Mesh(coreGeo, n.hand === 'right' ? matCoreRH : matCoreLH);
    noteGroup.add(coreMesh);

    const auraMat = createNoteAuraMaterial(n.hand === 'right' ? 0xff9500 : 0x00d4ff);
    const auraMesh = new THREE.Mesh(unitPlaneGeo, auraMat);
    auraMesh.rotation.x = -Math.PI / 2;
    auraMesh.position.y = -0.025;
    noteGroup.add(auraMesh);

    noteGroup.userData = {
      startTime: n.startTime,
      endTime: n.endTime,
      lenZ,
      w,
      coreMesh,
      auraMesh,
      auraMat
    };
    noteGroup.visible = false;
    waterfallGroup.add(noteGroup);
    waterfallItems.push(noteGroup);
  }
}

function updateWaterfall(songTime, enabled) {
  waterfallGroup.visible = enabled;
  if (!enabled) return;

  for (const item of waterfallItems) {
    const { startTime, endTime, lenZ, w, coreMesh, auraMesh, auraMat } = item.userData;
    const zFront = STRIKE_LINE_Z - (startTime - songTime) * FALL_SPEED;
    const zBack = zFront - lenZ;

    if (zBack >= STRIKE_LINE_Z || zFront < -9.5 || endTime < songTime - 0.06) {
      item.visible = false;
      continue;
    }

    item.visible = true;
    const clippedFront = Math.min(STRIKE_LINE_Z, zFront);
    const visLen = Math.max(0.01, clippedFront - zBack);

    item.position.z = (zBack + clippedFront) * 0.5;
    coreMesh.scale.z = visLen / lenZ;

    const totalW = w + NOTE_GLOW_PAD * 2.0;
    const totalL = visLen + NOTE_GLOW_PAD * 2.0;
    auraMesh.scale.set(totalW, totalL, 1);
    auraMat.uniforms.uHalfSize.value.set(w * 0.5, visLen * 0.5);
    auraMat.uniforms.uTotalSize.value.set(totalW, totalL);
    auraMat.uniforms.uOpacity.value = Math.min(1.0, visLen / 0.08);
  }
}

// ============================================================================
// 8. 音符落键消散烟雾特效系统
// ============================================================================
function createSmokePuffTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const lobes = [
    { x: 128, y: 128, r: 96, a: 0.48 },
    { x: 102, y: 112, r: 70, a: 0.34 },
    { x: 154, y: 116, r: 68, a: 0.32 },
    { x: 114, y: 152, r: 66, a: 0.30 },
    { x: 146, y: 148, r: 64, a: 0.28 }
  ];
  for (const lb of lobes) {
    const grad = ctx.createRadialGradient(lb.x, lb.y, 2, lb.x, lb.y, lb.r);
    grad.addColorStop(0.0, `rgba(255,255,255,${lb.a})`);
    grad.addColorStop(0.45, `rgba(255,255,255,${lb.a * 0.42})`);
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lb.x, lb.y, lb.r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(128, 128, 10, 128, 128, 118);
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.85)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

class SmokeDissipationSystem {
  constructor(maxParticles = 560) {
    this.max = maxParticles;
    this.cursor = 0;

    this.positions = new Float32Array(maxParticles * 3);
    this.sizes = new Float32Array(maxParticles);
    this.colors = new Float32Array(maxParticles * 3);
    this.alphas = new Float32Array(maxParticles);
    this.angles = new Float32Array(maxParticles);

    this.pool = Array.from({ length: maxParticles }, () => ({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0, life: 1,
      startSize: 0.4, endSize: 1.6,
      maxAlpha: 0.4,
      angle: 0, spin: 0,
      seed: Math.random() * 10
    }));

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setAttribute('aAngle', new THREE.BufferAttribute(this.angles, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: createSmokePuffTexture() },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) }
      },
      vertexShader: `
        attribute float aSize;
        attribute vec3 aColor;
        attribute float aAlpha;
        attribute float aAngle;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vAngle;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vAngle = aAngle;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (270.0 / max(1.0, -mvPos.z));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vAngle;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float c = cos(vAngle);
          float s = sin(vAngle);
          vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + 0.5;
          vec4 tex = texture2D(uMap, ruv);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(vColor * tex.rgb, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  spawnParticle({ x, y, z, vx, vy, vz, life, startSize, endSize, maxAlpha, color }) {
    const p = this.pool[this.cursor];
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;

    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.age = 0;
    p.life = life;
    p.startSize = startSize;
    p.endSize = endSize;
    p.maxAlpha = maxAlpha;
    p.angle = Math.random() * Math.PI * 2;
    p.spin = (Math.random() - 0.5) * 2.2;
    p.seed = Math.random() * 20;

    this.colors[idx * 3 + 0] = THREE.MathUtils.lerp(color.r, 1.0, 0.22);
    this.colors[idx * 3 + 1] = THREE.MathUtils.lerp(color.g, 1.0, 0.22);
    this.colors[idx * 3 + 2] = THREE.MathUtils.lerp(color.b, 1.0, 0.22);
  }

  emitImpactBurst(x, color) {
    for (let i = 0; i < 9; i++) {
      const spreadX = (Math.random() - 0.5) * 0.28;
      this.spawnParticle({
        x: x + spreadX * 0.35,
        y: 0.22 + Math.random() * 0.12,
        z: STRIKE_LINE_Z + (Math.random() - 0.5) * 0.08,
        vx: spreadX * 2.5,
        vy: 0.35 + Math.random() * 0.55,
        vz: -0.55 - Math.random() * 1.25,
        life: 0.85 + Math.random() * 0.55,
        startSize: 0.38 + Math.random() * 0.18,
        endSize: 1.65 + Math.random() * 0.85,
        maxAlpha: 0.40 + Math.random() * 0.14,
        color
      });
    }
    for (let i = 0; i < 4; i++) {
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 0.14,
        y: 0.28,
        z: STRIKE_LINE_Z,
        vx: (Math.random() - 0.5) * 1.3,
        vy: 0.8 + Math.random() * 0.6,
        vz: -1.3 - Math.random() * 1.4,
        life: 0.38 + Math.random() * 0.22,
        startSize: 0.20,
        endSize: 0.05,
        maxAlpha: 0.90,
        color
      });
    }
  }

  emitSustainWisp(x, color) {
    this.spawnParticle({
      x: x + (Math.random() - 0.5) * 0.16,
      y: 0.20 + Math.random() * 0.08,
      z: STRIKE_LINE_Z + (Math.random() - 0.5) * 0.06,
      vx: (Math.random() - 0.5) * 0.32,
      vy: 0.22 + Math.random() * 0.30,
      vz: -0.45 - Math.random() * 0.65,
      life: 0.70 + Math.random() * 0.45,
      startSize: 0.28,
      endSize: 1.25 + Math.random() * 0.45,
      maxAlpha: 0.24,
      color
    });
  }

  update(dt) {
    const drag = Math.exp(-1.9 * dt);
    for (let i = 0; i < this.max; i++) {
      const p = this.pool[i];
      if (!p.active) { this.alphas[i] = 0; continue; }
      p.age += dt;
      if (p.age >= p.life) { p.active = false; this.alphas[i] = 0; continue; }

      const t = p.age / p.life;
      p.vx *= drag; p.vy *= drag; p.vz *= drag;
      p.x += (p.vx + Math.sin(p.age * 4.5 + p.seed) * 0.18) * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.angle += p.spin * dt;

      this.positions[i * 3 + 0] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;

      const easeOut = 1 - Math.pow(1 - t, 2.2);
      this.sizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, easeOut);
      const fadeIn = Math.min(1, t / 0.10);
      const fadeOut = Math.pow(1 - t, 1.75);
      this.alphas[i] = p.maxAlpha * fadeIn * fadeOut;
      this.angles[i] = p.angle;
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    this.geometry.attributes.aAngle.needsUpdate = true;
  }
}

const smokeSystem = new SmokeDissipationSystem(560);

// 拇指的 MCP 位于掌心前缘，前伸距离必须短于其余四指，否则指尖会悬在琴键上方。
const HAND_FINGER_PRESS_REACH = { 1: 0.78, 2: 1.30, 3: 1.30, 4: 1.28, 5: 1.24 };
const HAND_FINGER_REST_REACH = { 1: 0.73, 2: 1.28, 3: 1.28, 4: 1.26, 5: 1.22 };
const HAND_MAX_FINGER_YAW = 0.50;
const HAND_MAX_FINGER_LATERAL_REACH = 0.27;
const HAND_CHORD_GROUP_SECONDS = 0.20;
const HAND_CHORD_HOLD_SECONDS = 0.24;
const HAND_CHORD_END_TOLERANCE = 0.12;
const HAND_MAX_WRIST_SPEED = 9.0;
// 起音时可快速响应，但必须经过有限速度积分，避免位置瞬移。
const HAND_ATTACK_FINGER_SPEED = 30;
const HAND_ATTACK_YAW_SPEED = 18;
const HAND_ATTACK_JOINT_SPEED = 12;
const HAND_HORIZONTAL_SCALE = 1.5;
const HAND_SCREEN_DOWN_OFFSET = 0.13;
// 补偿钢琴取景上移，让手部基准位置继续贴近网页底部。
const HAND_VIEWPORT_COMPENSATION_Z = 0.37;
const HAND_HOVER_ABOVE_KEY = 0.055;
const HAND_PRESS_DEPTH = 0.075;

// ============================================================================
// 9. 3D 关节级双手建模 & 解析式手指 IK（带琶音手腕顺滑滚奏引导）
// ============================================================================
function clampFingerTargetZ(z, keyInfo) {
  const keyBack = -WHITE_D * 0.5;
  const keyFront = keyInfo.isBlack ? -WHITE_D * 0.5 + BLACK_D : WHITE_D * 0.5;
  const backMargin = keyInfo.isBlack ? 0.16 : 0.12;
  return THREE.MathUtils.clamp(z, keyBack + backMargin, keyFront - 0.10);
}

function moveAngleToward(current, target, maxDelta) {
  return current + THREE.MathUtils.clamp(target - current, -maxDelta, maxDelta);
}

class ArticulatedHand {
  constructor(handSide) {
    this.hand = handSide;
    this.sign = handSide === 'right' ? 1 : -1;
    this.group = new THREE.Group();
    this.group.position.z = HAND_VIEWPORT_COMPENSATION_Z;

    this.material = new THREE.MeshPhysicalMaterial({
      color: 0xf4dfd2, roughness: 0.28, metalness: 0.02, clearcoat: 0.5,
      transparent: true, opacity: 0.58, depthWrite: false
    });
    this.jointMat = new THREE.MeshPhysicalMaterial({
      color: 0xebd0c0, roughness: 0.32, transparent: true, opacity: 0.66, depthWrite: false
    });
    this.nailMat = new THREE.MeshPhysicalMaterial({
      color: 0xfff5ee, roughness: 0.18, clearcoat: 0.9, transparent: true, opacity: 0.78, depthWrite: false
    });

    const accentColor = handSide === 'right' ? 0xff9900 : 0x00d4ff;
    this.cuffMat = new THREE.MeshStandardMaterial({
      color: accentColor, emissive: accentColor, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.6
    });

    this.wristGroup = new THREE.Group();
    this.wristGroup.scale.x = HAND_HORIZONTAL_SCALE;
    this.group.add(this.wristGroup);
    this.palmGroup = new THREE.Group();
    this.wristGroup.add(this.palmGroup);

    this.buildForearmAndPalm();
    this.fingers = {};
    this.buildAllFingers();

    const initX = handSide === 'right' ? 0.6 : -1.8;
    this.wristPos = new THREE.Vector3(initX, 0.54, 0.84 + HAND_SCREEN_DOWN_OFFSET);
    this.wristRoll = 0;
    this.fingerTargets = {};
    for (let f = 1; f <= 5; f++) {
      this.fingerTargets[f] = new THREE.Vector3(initX + FINGER_REST_X[handSide][f], 0.18, this.wristPos.z - HAND_FINGER_REST_REACH[f]);
    }
  }

  setXRay(xray) {
    this.material.transparent = xray;
    this.material.opacity = xray ? 0.58 : 1.0;
    this.material.depthWrite = !xray;
    this.jointMat.transparent = xray;
    this.jointMat.opacity = xray ? 0.66 : 1.0;
    this.jointMat.depthWrite = !xray;
    this.nailMat.transparent = xray;
    this.nailMat.opacity = xray ? 0.78 : 1.0;
  }

  buildForearmAndPalm() {
    const s = this.sign;
    const palmMesh = new THREE.Mesh(new RoundedBoxGeometry(0.84, 0.21, 0.84, 4, 0.09), this.material);
    palmMesh.position.set(0, 0, -0.38);
    palmMesh.castShadow = true;
    this.palmGroup.add(palmMesh);

    const thenarGeo = new THREE.SphereGeometry(0.18, 16, 12);
    thenarGeo.scale(0.85, 0.62, 1.45);
    const thenar = new THREE.Mesh(thenarGeo, this.material);
    thenar.position.set(-0.24 * s, -0.03, -0.22);
    thenar.castShadow = true;
    this.palmGroup.add(thenar);

    const wristBall = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 14), this.jointMat);
    wristBall.scale.set(1.45, 0.72, 1.0);
    wristBall.position.set(0, 0, 0.04);
    this.palmGroup.add(wristBall);

    const forearmGroup = new THREE.Group();
    forearmGroup.position.set(0, 0.01, 0.06);
    forearmGroup.rotation.x = 0.14;
    this.wristGroup.add(forearmGroup);

    const armGeo = new THREE.CylinderGeometry(0.21, 0.30, 2.4, 18);
    armGeo.rotateX(Math.PI / 2);
    const armMesh = new THREE.Mesh(armGeo, this.material);
    armMesh.scale.set(1.18, 0.78, 1.0);
    armMesh.position.set(0, 0, 1.2);
    armMesh.castShadow = true;
    forearmGroup.add(armMesh);

    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.022, 12, 28), this.cuffMat);
    cuff.scale.set(1.14, 0.80, 1.0);
    cuff.position.set(0, 0, 0.24);
    forearmGroup.add(cuff);
  }

  createPhalanx(rBase, rTip, length, withNail = false) {
    const segGroup = new THREE.Group();
    const cylGeo = new THREE.CylinderGeometry(rTip, rBase, length, 14);
    cylGeo.rotateX(-Math.PI / 2);
    cylGeo.translate(0, 0, -length * 0.5);
    const segMesh = new THREE.Mesh(cylGeo, this.material);
    segMesh.castShadow = true;
    segGroup.add(segMesh);

    const jointSphere = new THREE.Mesh(new THREE.SphereGeometry(rBase * 1.02, 14, 10), this.jointMat);
    segGroup.add(jointSphere);

    if (withNail) {
      const tipCap = new THREE.Mesh(new THREE.SphereGeometry(rTip * 1.02, 14, 10), this.material);
      tipCap.position.set(0, 0, -length);
      segGroup.add(tipCap);

      const nailGeo = new THREE.SphereGeometry(rTip * 0.78, 12, 8);
      nailGeo.scale(0.88, 0.32, 1.28);
      const nail = new THREE.Mesh(nailGeo, this.nailMat);
      nail.position.set(0, rTip * 0.72, -length * 0.80);
      segGroup.add(nail);
    }
    return segGroup;
  }

  buildAllFingers() {
    const s = this.sign;
    const specs = {
      1: { mcp: [-0.36 * s, -0.02, -0.18], L1: 0.32, L2: 0.26, L3: 0.20, r: [0.074, 0.064, 0.056, 0.048], tipAngle: -0.62 },
      2: { mcp: [-0.31 * s, 0.03, -0.76],  L1: 0.41, L2: 0.26, L3: 0.20, r: [0.062, 0.054, 0.048, 0.041], tipAngle: -1.16 },
      3: { mcp: [-0.10 * s, 0.04, -0.79],  L1: 0.45, L2: 0.29, L3: 0.21, r: [0.064, 0.055, 0.049, 0.042], tipAngle: -1.16 },
      4: { mcp: [0.11 * s, 0.03, -0.77],   L1: 0.42, L2: 0.27, L3: 0.20, r: [0.060, 0.052, 0.046, 0.039], tipAngle: -1.16 },
      5: { mcp: [0.31 * s, 0.01, -0.72],   L1: 0.33, L2: 0.21, L3: 0.17, r: [0.054, 0.046, 0.041, 0.035], tipAngle: -1.12 }
    };

    for (let f = 1; f <= 5; f++) {
      const sp = specs[f];
      const yawGroup = new THREE.Group();
      yawGroup.position.set(sp.mcp[0], sp.mcp[1], sp.mcp[2]);
      this.palmGroup.add(yawGroup);

      const mcpGroup = new THREE.Group();
      yawGroup.add(mcpGroup);
      mcpGroup.add(this.createPhalanx(sp.r[0], sp.r[1], sp.L1, false));

      const pipGroup = new THREE.Group();
      pipGroup.position.set(0, 0, -sp.L1);
      mcpGroup.add(pipGroup);
      pipGroup.add(this.createPhalanx(sp.r[1], sp.r[2], sp.L2, false));

      const dipGroup = new THREE.Group();
      dipGroup.position.set(0, 0, -sp.L2);
      pipGroup.add(dipGroup);
      dipGroup.add(this.createPhalanx(sp.r[2], sp.r[3], sp.L3, true));

      this.fingers[f] = { ...sp, yawGroup, mcpGroup, pipGroup, dipGroup, lateralOffsetX: 0, activeTargetX: null };
    }
  }

  solveFingerIK(f, worldTarget, dt = 1 / 60, yawLimit = HAND_MAX_FINGER_YAW, fastAttack = false) {
    const rig = this.fingers[f];
    const localTarget = this.palmGroup.worldToLocal(worldTarget.clone());

    const mcpX = rig.mcp[0] + rig.lateralOffsetX;
    const dx = localTarget.x - mcpX;
    rig.yawGroup.position.x = mcpX;
    const dy = localTarget.y - rig.mcp[1];
    const dz = localTarget.z - rig.mcp[2];

    const fwdRaw = -dz;
    const desiredYaw = THREE.MathUtils.clamp(-Math.atan2(dx, Math.max(0.24, fwdRaw)), -yawLimit, yawLimit);
    const yawSpeed = fastAttack ? HAND_ATTACK_YAW_SPEED : 7.5;
    rig.yawGroup.rotation.y = moveAngleToward(rig.yawGroup.rotation.y, desiredYaw, yawSpeed * dt);

    const horiz = Math.hypot(dx, Math.max(0.24, fwdRaw));
    const tipAngle = rig.tipAngle;
    const dipHoriz = horiz - rig.L3 * Math.cos(tipAngle);
    const dipY = dy - rig.L3 * Math.sin(tipAngle);

    const d = THREE.MathUtils.clamp(
      Math.hypot(dipHoriz, dipY),
      Math.abs(rig.L1 - rig.L2) + 0.03,
      rig.L1 + rig.L2 - 0.015
    );
    const phi = Math.atan2(dipY, Math.max(0.02, dipHoriz));
    const beta = Math.acos(THREE.MathUtils.clamp((rig.L1 * rig.L1 + d * d - rig.L2 * rig.L2) / (2 * rig.L1 * d), -1, 1));
    const gamma = Math.acos(THREE.MathUtils.clamp((rig.L1 * rig.L1 + rig.L2 * rig.L2 - d * d) / (2 * rig.L1 * rig.L2), -1, 1));

    const mcpAngle = THREE.MathUtils.clamp(phi + beta, -0.50, 0.50);
    const pipAngle = THREE.MathUtils.clamp(-(Math.PI - gamma), -1.15, -0.08);
    const dipAngle = THREE.MathUtils.clamp(tipAngle - (mcpAngle + pipAngle), -0.65, -0.10);

    const jointStep = (fastAttack ? HAND_ATTACK_JOINT_SPEED : 9.5) * dt;
    rig.mcpGroup.rotation.x = moveAngleToward(rig.mcpGroup.rotation.x, mcpAngle, jointStep);
    rig.pipGroup.rotation.x = moveAngleToward(rig.pipGroup.rotation.x, pipAngle, jointStep);
    rig.dipGroup.rotation.x = moveAngleToward(rig.dipGroup.rotation.x, dipAngle, jointStep);
  }

  enforceFingerOrdering(dt = 1 / 60) {
    const minGap = 0.025;
    const orderDirection = this.hand === 'right' ? 1 : -1;

    for (let pass = 0; pass < 4; pass++) {
      this.wristGroup.updateMatrixWorld(true);
      const tips = {};
      for (let f = 1; f <= 5; f++) {
        const finger = this.fingers[f];
        const tip = finger.dipGroup.position.clone().set(0, 0, -finger.L3);
        finger.dipGroup.localToWorld(tip);
        tips[f] = tip;
      }

      let adjusted = false;
      for (let f = 1; f < 5; f++) {
        const gap = (tips[f + 1].x - tips[f].x) * orderDirection;
        if (gap >= minGap) continue;

        const correction = Math.min(9.0 * dt, (minGap - gap) * 0.52);
        const sign = this.hand === 'right' ? 1 : -1;
        const fingerA = this.fingers[f];
        const fingerB = this.fingers[f + 1];
        fingerA.yawGroup.rotation.y = THREE.MathUtils.clamp(
          fingerA.yawGroup.rotation.y + correction * sign,
          -fingerA.yawLimit,
          fingerA.yawLimit
        );
        fingerB.yawGroup.rotation.y = THREE.MathUtils.clamp(
          fingerB.yawGroup.rotation.y - correction * sign,
          -fingerB.yawLimit,
          fingerB.yawLimit
        );
        adjusted = true;
      }

      if (!adjusted) break;
    }

    this.wristGroup.updateMatrixWorld(true);
  }

  update(dt, songTime, handNotes, isPlaying) {
    const restMap = FINGER_REST_X[this.hand];
    const activeNotes = [];
    const activeArpIds = new Set();
    let attackNotes = [];
    const perFingerActive = {};
    const perFingerNext = {};

    if (isPlaying || songTime > 0.001) {
      const soundingNotes = handNotes.filter(n => n.startTime <= songTime && songTime <= n.endTime);
      const newestSoundingStart = soundingNotes.reduce((latest, n) => Math.max(latest, n.startTime), -Infinity);
      const newestSoundingEnd = soundingNotes.reduce((latest, n) => Math.max(latest, n.endTime), -Infinity);
      const latestArpStart = new Map();
      for (const n of soundingNotes) {
        if (n.arpGroupId) {
          latestArpStart.set(n.arpGroupId, Math.max(latestArpStart.get(n.arpGroupId) ?? -Infinity, n.startTime));
        }
      }

      for (const n of soundingNotes) {
        // 下一音临近时先抬手换位；大跨度琶音滚奏时也及时释放较早的延音手指。
        const releasePreviousFinger = songTime - n.startTime > HAND_CHORD_HOLD_SECONDS
          && newestSoundingStart - n.startTime > HAND_CHORD_GROUP_SECONDS
          && Math.abs(newestSoundingEnd - n.endTime) > HAND_CHORD_END_TOLERANCE;
        if (releasePreviousFinger) continue;

        activeNotes.push(n);
        if (n.arpGroupId) activeArpIds.add(n.arpGroupId);
        if (!perFingerActive[n.finger]) perFingerActive[n.finger] = n;
      }

      for (const n of handNotes) {
        if (n.startTime > songTime && n.startTime - songTime < 0.75) {
          if (!perFingerNext[n.finger]) perFingerNext[n.finger] = n;
        }
      }

    }

    let targetWristX = this.hand === 'right' ? 0.55 : -1.80;
    let targetWristZ = 0.85 + HAND_SCREEN_DOWN_OFFSET;
    let wristBounceY = 0;

    if (activeNotes.length > 0) {
      let hasBlack = false;
      let recentAttack = 1.0;

      for (const n of activeNotes) {
        const info = KEY_LAYOUT.get(n.midi);
        if (info?.isBlack) hasBlack = true;
        recentAttack = Math.min(recentAttack, songTime - n.startTime);
      }

      const newestStart = activeNotes.reduce((latest, n) => Math.max(latest, n.startTime), -Infinity);
      attackNotes = activeNotes.filter(n => (
        songTime - n.startTime < 0.11 && newestStart - n.startTime < HAND_CHORD_GROUP_SECONDS
      ));

      const targetNotes = activeNotes;
      if (targetNotes.length) {
        let targetX = 0;
        let targetCount = 0;
        for (const n of targetNotes) {
          const info = KEY_LAYOUT.get(n.midi);
          if (!info) continue;
          targetX += info.x - this.fingers[n.finger].mcp[0] * this.wristGroup.scale.x;
          targetCount++;
          if (info.isBlack) hasBlack = true;
        }
        if (targetCount > 0) targetWristX = targetX / targetCount;
      }

      targetWristZ = hasBlack ? 0.66 + HAND_SCREEN_DOWN_OFFSET : 0.84 + HAND_SCREEN_DOWN_OFFSET;
      wristBounceY = -0.045 * Math.exp(-recentAttack * 12);
    } else {
      let soonest = null;
      for (const n of handNotes) { if (n.startTime > songTime) { soonest = n; break; } }
      if (soonest && soonest.startTime - songTime < 1.2) {
        const info = KEY_LAYOUT.get(soonest.midi);
        if (info) {
          const blend = THREE.MathUtils.smoothstep(1.0 - (soonest.startTime - songTime) / 1.2, 0, 1);
          targetWristX = THREE.MathUtils.lerp(this.wristPos.x, info.x - this.fingers[soonest.finger].mcp[0] * this.wristGroup.scale.x, blend);
          targetWristZ = info.isBlack ? 0.68 + HAND_SCREEN_DOWN_OFFSET : 0.85 + HAND_SCREEN_DOWN_OFFSET;
        }
      }
    }

    const wAlpha = 1 - Math.exp(-16 * dt);
    const wristStep = new THREE.Vector3(
      targetWristX - this.wristPos.x,
      0.54 + wristBounceY - this.wristPos.y,
      targetWristZ - this.wristPos.z
    ).multiplyScalar(wAlpha);
    const wristDistance = Math.hypot(targetWristX - this.wristPos.x, targetWristZ - this.wristPos.z);
    const maxWristSpeed = HAND_MAX_WRIST_SPEED + Math.min(12, Math.max(0, wristDistance - 0.25) * 14);
    const maxWristStep = maxWristSpeed * dt;
    if (wristStep.length() > maxWristStep) wristStep.setLength(maxWristStep);
    this.wristPos.add(wristStep);

    const lateralError = targetWristX - this.wristPos.x;
    const targetRoll = THREE.MathUtils.clamp(lateralError * -0.12, -0.08, 0.08);
    this.wristRoll = THREE.MathUtils.lerp(this.wristRoll, targetRoll, wAlpha);

    this.wristGroup.position.copy(this.wristPos);
    this.palmGroup.rotation.z = this.wristRoll;
    this.wristGroup.updateMatrixWorld(true);

    for (let f = 1; f <= 5; f++) {
      const act = perFingerActive[f];
      const nxt = perFingerNext[f];
      let tx = this.wristPos.x + restMap[f];
      let ty = 0.16;
      let tz = this.wristPos.z - HAND_FINGER_REST_REACH[f];
      let speed = 13;

      const activeRig = this.fingers[f];
      activeRig.activeTargetX = null;
      if (act) {
        const info = KEY_LAYOUT.get(act.midi);
        if (info) {
          activeRig.activeTargetX = info.x;
          const attackRatio = THREE.MathUtils.clamp((songTime - act.startTime) / 0.040, 0, 1);
          const releaseGap = Math.max(0, act.endTime - songTime);
          const releaseLift = releaseGap < 0.035 ? (1 - releaseGap / 0.035) * 0.04 : 0;
          tx = info.x;
          ty = info.strikeY - HAND_PRESS_DEPTH * attackRatio + releaseLift;
          tz = clampFingerTargetZ(this.wristPos.z - HAND_FINGER_PRESS_REACH[f], info);
          speed = 38;
        }
      } else if (nxt) {
        const info = KEY_LAYOUT.get(nxt.midi);
        if (info) {
          const dtNext = nxt.startTime - songTime;
          const prep = THREE.MathUtils.smoothstep(1 - dtNext / 0.34, 0, 1);
          const hoverOffset = (f === 1 && dtNext < 0.24 && activeNotes.length > 0) ? 0.025 : HAND_HOVER_ABOVE_KEY;
          const preDip = dtNext < 0.090 ? (1 - dtNext / 0.090) * 0.105 : 0;
          const nextTargetZ = clampFingerTargetZ(this.wristPos.z - HAND_FINGER_PRESS_REACH[f], info);
          tx = THREE.MathUtils.lerp(tx, info.x, prep);
          ty = THREE.MathUtils.lerp(ty, info.strikeY + hoverOffset - preDip, prep);
          tz = THREE.MathUtils.lerp(tz, nextTargetZ, prep);
          speed = 20;
        }
      }

      const naturalX = this.wristPos.x + restMap[f];
      const lateralNeed = Math.abs(tx - naturalX);
      const yawLimit = act
        ? (activeNotes.length > 1 ? 1.35 : 0.90)
        : (lateralNeed > 0.32 ? 0.90 : HAND_MAX_FINGER_YAW);
      this.fingers[f].yawLimit = yawLimit;

      const isAttackNote = !!act && attackNotes.includes(act);
      const followSpeed = isAttackNote ? HAND_ATTACK_FINGER_SPEED : speed;
      const fAlpha = 1 - Math.exp(-followSpeed * dt);
      this.fingerTargets[f].x = THREE.MathUtils.lerp(this.fingerTargets[f].x, tx, fAlpha);
      this.fingerTargets[f].y = THREE.MathUtils.lerp(this.fingerTargets[f].y, ty, fAlpha);
      this.fingerTargets[f].z = THREE.MathUtils.lerp(this.fingerTargets[f].z, tz, fAlpha);
      this.solveFingerIK(f, this.fingerTargets[f], dt, yawLimit, isAttackNote);
    }

    this.wristGroup.updateMatrixWorld(true);
    for (let f = 1; f <= 5; f++) {
      const finger = this.fingers[f];
      if (finger.activeTargetX === null) {
        finger.lateralOffsetX *= 0.82;
        continue;
      }
      const tip = finger.dipGroup.position.clone().set(0, 0, -finger.L3);
      finger.dipGroup.localToWorld(tip);
      const localCorrection = (finger.activeTargetX - tip.x) / this.wristGroup.scale.x;
      finger.lateralOffsetX = THREE.MathUtils.clamp(
        finger.lateralOffsetX + localCorrection * 0.35,
        -0.40,
        0.40
      );
    }

    this.enforceFingerOrdering(dt);
  }
}

const leftHandRig = new ArticulatedHand('left');
const rightHandRig = new ArticulatedHand('right');
scene.add(leftHandRig.group);
scene.add(rightHandRig.group);

// ============================================================================
// 10. 鼠标点击/划动 3D 琴键试弹
// ============================================================================
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const manualHeldNotes = new Set();
let isPointerDownOnKey = false;
let lastHoveredMidi = null;

function pickKeyFromEvent(ev) {
  const rect = canvasEl.getBoundingClientRect();
  pointerNDC.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(clickableKeyMeshes, false);
  return hits.length ? hits[0].object.userData.midi : null;
}

function triggerManualKeyFX(midi) {
  const info = KEY_LAYOUT.get(midi);
  const ko = keyObjects.get(midi);
  if (info && ko) {
    ko.flashPulse = 1.0;
    ko.ringAge = 0;
    ko.lastGlowColor.copy(MANUAL_GLOW);
    smokeSystem.emitImpactBurst(info.x, MANUAL_GLOW);
  }
}

canvasEl.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;
  const midi = pickKeyFromEvent(ev);
  if (midi !== null) {
    isPointerDownOnKey = true;
    lastHoveredMidi = midi;
    manualHeldNotes.add(midi);
    soundEngine.triggerNote(midi, 96, null, 0.75);
    triggerManualKeyFX(midi);
  }
});

window.addEventListener('pointermove', (ev) => {
  if (!isPointerDownOnKey) return;
  const midi = pickKeyFromEvent(ev);
  if (midi !== lastHoveredMidi) {
    if (lastHoveredMidi !== null) manualHeldNotes.delete(lastHoveredMidi);
    lastHoveredMidi = midi;
    if (midi !== null) {
      manualHeldNotes.add(midi);
      soundEngine.triggerNote(midi, 92, null, 0.65);
      triggerManualKeyFX(midi);
    }
  }
});

window.addEventListener('pointerup', () => {
  isPointerDownOnKey = false;
  manualHeldNotes.clear();
  lastHoveredMidi = null;
});

// ============================================================================
// 11. OSMD 3.0 MusicXML 解析（含琶音展开、倚音、编码/MXL/score-timewise 兼容）
// ============================================================================
const soundEngine = new PianoSoundEngine(document.getElementById('audio-badge'));
const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay('osmd-container', {
  autoResize: false,
  backend: 'svg',
  drawTitle: false,
  drawComposer: false,
  drawPartNames: false,
  followCursor: false,
  defaultColorMusic: '#f8fafc',
  defaultColorRest: '#cbd5e1',
  defaultColorLabel: '#e2e8f0',
  cursorsOptions: [{ type: 0, color: '#fbbf24', alpha: 0.40, follow: false }]
});

const scoreState = {
  notes: [],
  leftNotes: [],
  rightNotes: [],
  slices: [],
  systemRects: [],
  totalDuration: 0,
  tempoSegments: [],
  title: ''
};

let activeLoadToken = 0;

function hasValidOsmdSheet() {
  return !!(
    osmd &&
    osmd.Sheet &&
    Array.isArray(osmd.Sheet.SourceMeasures) &&
    osmd.Sheet.SourceMeasures.length > 0 &&
    osmd.cursor
  );
}

function convertTimewiseToPartwise(doc) {
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'score-timewise') return null;

  const outDoc = document.implementation.createDocument(null, 'score-partwise', null);
  const outRoot = outDoc.documentElement;
  if (root.hasAttribute('version')) outRoot.setAttribute('version', root.getAttribute('version'));

  const partsMap = new Map();
  const partOrder = [];

  for (const child of Array.from(root.children)) {
    const tag = child.nodeName.toLowerCase();
    if (tag === 'part-list') {
      outRoot.appendChild(outDoc.importNode(child, true));
      for (const sp of child.querySelectorAll('score-part')) {
        const pid = sp.getAttribute('id');
        if (pid && !partsMap.has(pid)) {
          partsMap.set(pid, []);
          partOrder.push(pid);
        }
      }
    } else if (tag === 'measure') {
      const mAttrs = Array.from(child.attributes);
      for (const pNode of Array.from(child.children)) {
        if (pNode.nodeName.toLowerCase() !== 'part') continue;
        const pid = pNode.getAttribute('id') || 'P1';
        if (!partsMap.has(pid)) {
          partsMap.set(pid, []);
          partOrder.push(pid);
        }
        const newMeasure = outDoc.createElement('measure');
        for (const a of mAttrs) newMeasure.setAttribute(a.name, a.value);
        for (const mc of Array.from(pNode.childNodes)) {
          newMeasure.appendChild(outDoc.importNode(mc, true));
        }
        partsMap.get(pid).push(newMeasure);
      }
    } else {
      outRoot.appendChild(outDoc.importNode(child, true));
    }
  }

  for (const pid of partOrder) {
    const partEl = outDoc.createElement('part');
    partEl.setAttribute('id', pid);
    for (const mEl of partsMap.get(pid)) partEl.appendChild(mEl);
    outRoot.appendChild(partEl);
  }

  return new XMLSerializer().serializeToString(outDoc);
}

function decodeTextWithBom(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
    return new TextDecoder('utf-16be').decode(bytes);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function normalizeXmlString(rawStr) {
  const clean = rawStr.replace(/^\uFEFF/, '').trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(clean, 'application/xml');
  const errNode = doc.querySelector('parsererror');
  if (errNode) {
    throw new Error('XML 语法错误，无法解析该乐谱文件');
  }
  const rootName = doc.documentElement?.nodeName?.toLowerCase() || '';
  if (rootName === 'score-timewise') {
    const converted = convertTimewiseToPartwise(doc);
    if (converted) return converted;
  }
  if (rootName !== 'score-partwise') {
    throw new Error(`不支持的 XML 根节点 <${rootName || 'unknown'}>，请导入标准 MusicXML`);
  }
  return clean;
}

async function readMusicXmlText(source) {
  if (typeof source === 'string') return normalizeXmlString(source);
  if (!(source instanceof Blob)) throw new Error('无法读取乐谱源');

  const buf = await source.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buf);
    let xmlPath = null;

    const container = zip.file('META-INF/container.xml');
    if (container) {
      const containerDoc = new DOMParser().parseFromString(await container.async('string'), 'application/xml');
      xmlPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path') || null;
    }
    if (!xmlPath || !zip.file(xmlPath)) {
      xmlPath = Object.keys(zip.files).find((name) => (
        !name.startsWith('META-INF/') && /\.(xml|musicxml)$/i.test(name)
      )) || null;
    }
    if (!xmlPath) throw new Error('MXL 中没有找到 MusicXML 文件');
    return normalizeXmlString(await zip.file(xmlPath).async('string'));
  }

  return normalizeXmlString(decodeTextWithBom(buf));
}

function parseTempoEventsFromMusicXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const part = doc.querySelector('part');
  if (!part) return [];

  const measures = Array.from(part.children).filter((el) => el.nodeName.toLowerCase() === 'measure');
  const events = [];
  let divisions = 1;

  measures.forEach((measure, measureIndex) => {
    let cursorDiv = 0;
    for (const child of Array.from(measure.children)) {
      const tag = child.nodeName.toLowerCase();
      if (tag === 'attributes') {
        const divisionText = Array.from(child.children)
          .find((el) => el.nodeName.toLowerCase() === 'divisions')?.textContent;
        const parsedDivisions = Number(divisionText);
        if (Number.isFinite(parsedDivisions) && parsedDivisions > 0) divisions = parsedDivisions;
        continue;
      }

      if (tag === 'direction' || tag === 'sound') {
        const soundEl = tag === 'sound' ? child : child.querySelector('sound[tempo]');
        const perMinuteText = child.querySelector('per-minute')?.textContent;
        const bpm = Number(soundEl?.getAttribute('tempo') ?? perMinuteText);
        if (Number.isFinite(bpm) && bpm > 0) {
          const offsetEl = Array.from(child.children)
            .find((el) => el.nodeName.toLowerCase() === 'offset');
          const offsetDiv = Number(offsetEl?.textContent) || 0;
          events.push({
            measureIndex,
            offsetWhole: (cursorDiv + offsetDiv) / divisions / 4,
            bpm
          });
        }
        continue;
      }

      if (tag === 'note') {
        const isChord = !!child.querySelector(':scope > chord');
        const isGrace = !!child.querySelector(':scope > grace');
        const durationDiv = Number(child.querySelector(':scope > duration')?.textContent) || 0;
        if (!isChord && !isGrace) cursorDiv += durationDiv;
      } else if (tag === 'backup' || tag === 'forward') {
        const durationDiv = Number(child.querySelector(':scope > duration')?.textContent) || 0;
        cursorDiv += tag === 'backup' ? -durationDiv : durationDiv;
      }
    }
  });

  return events;
}

function parsePerformanceMarksFromMusicXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return { dynamics: [], wedges: [], noteMarks: [] };
  const part = doc.querySelector('part');
  if (!part) return { dynamics: [], wedges: [], noteMarks: [] };

  const stepSemitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const measures = Array.from(part.children).filter((el) => el.nodeName.toLowerCase() === 'measure');
  const dynamics = [];
  const wedges = [];
  const noteMarks = [];
  let divisions = 1;

  const parsePitchMidi = (noteEl) => {
    const pitch = noteEl.querySelector(':scope > pitch');
    if (!pitch) return null;
    const step = pitch.querySelector('step')?.textContent?.trim().toUpperCase();
    const octave = Number(pitch.querySelector('octave')?.textContent);
    const alter = Number(pitch.querySelector('alter')?.textContent || 0);
    if (!(step in stepSemitone) || !Number.isFinite(octave)) return null;
    return (octave + 1) * 12 + stepSemitone[step] + alter;
  };

  measures.forEach((measure, measureIndex) => {
    let cursorDiv = 0;
    for (const child of Array.from(measure.children)) {
      const tag = child.nodeName.toLowerCase();
      if (tag === 'attributes') {
        const divisionText = Array.from(child.children)
          .find((el) => el.nodeName.toLowerCase() === 'divisions')?.textContent;
        const parsedDivisions = Number(divisionText);
        if (Number.isFinite(parsedDivisions) && parsedDivisions > 0) divisions = parsedDivisions;
        continue;
      }

      if (tag === 'direction') {
        const offsetEl = Array.from(child.children)
          .find((el) => el.nodeName.toLowerCase() === 'offset');
        const offsetWhole = (cursorDiv + (Number(offsetEl?.textContent) || 0)) / divisions / 4;
        const dynamicEl = child.querySelector('dynamics');
        const dynamicName = dynamicEl?.firstElementChild?.nodeName?.toLowerCase() || null;
        const soundDynamics = child.querySelector('sound[dynamics]')?.getAttribute('dynamics');
        const velocity = dynamicVelocityFromMark(dynamicName, soundDynamics);
        if (velocity !== null) dynamics.push({ measureIndex, offsetWhole, dynamic: dynamicName, soundDynamics, velocity });

        for (const wedge of child.querySelectorAll('wedge')) {
          wedges.push({
            measureIndex,
            offsetWhole,
            type: wedge.getAttribute('type') || 'stop',
            number: wedge.getAttribute('number') || '1'
          });
        }
        continue;
      }

      if (tag === 'note') {
        const midi = parsePitchMidi(child);
        if (midi !== null) {
          const articulations = ['staccato', 'tenuto', 'accent']
            .filter((name) => child.querySelector(`:scope > notations > articulations > ${name}`));
          const slurs = Array.from(child.querySelectorAll(':scope > notations > slur')).map((slur) => ({
            type: slur.getAttribute('type') || 'start',
            number: slur.getAttribute('number') || '1'
          }));
          if (articulations.length || slurs.length) {
            noteMarks.push({
              measureIndex,
              offsetWhole: cursorDiv / divisions / 4,
              midi,
              articulations,
              slurs
            });
          }
        }
        const isChord = !!child.querySelector(':scope > chord');
        const isGrace = !!child.querySelector(':scope > grace');
        const durationDiv = Number(child.querySelector(':scope > duration')?.textContent) || 0;
        if (!isChord && !isGrace) cursorDiv += durationDiv;
      } else if (tag === 'backup' || tag === 'forward') {
        const durationDiv = Number(child.querySelector(':scope > duration')?.textContent) || 0;
        cursorDiv += tag === 'backup' ? -durationDiv : durationDiv;
      }
    }
  });

  return { dynamics, wedges, noteMarks };
}

async function prepareMusicXMLInput(source) {
  if (typeof source === 'string') {
    return normalizeXmlString(source);
  }
  if (source instanceof Blob) {
    const buf = await source.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
      return source;
    }
    const text = decodeTextWithBom(buf);
    return normalizeXmlString(text);
  }
  return source;
}

function configureEngravingRules() {
  if (!osmd.EngravingRules) return;
  osmd.EngravingRules.MinSkyBottomDistBetweenSystems = 9.0;
  osmd.EngravingRules.MinimumDistanceBetweenSystems = 7.0;
  osmd.EngravingRules.PageTopMargin = 2.5;
  osmd.EngravingRules.PageBottomMargin = 3.5;
}

function stylizeSVGForFrostedGlass() {
  const svg = document.querySelector('#osmd-container svg');
  if (!svg) return;
  svg.style.display = 'block';
  svg.style.margin = '0 auto';

  const isDarkColor = (val) => {
    if (!val) return false;
    const v = val.trim().toLowerCase();
    return v === '#000' || v === '#000000' || v === 'black' || v === 'rgb(0,0,0)' || v === 'rgb(0, 0, 0)';
  };

  svg.querySelectorAll('g, path, rect, line, polygon, circle, ellipse, text, tspan').forEach(el => {
    const fill = el.getAttribute('fill');
    const stroke = el.getAttribute('stroke');
    if (isDarkColor(fill) || (!fill && el.tagName.toLowerCase() !== 'line' && el.tagName.toLowerCase() !== 'g')) {
      if (fill !== 'none') el.setAttribute('fill', '#f8fafc');
    }
    if (isDarkColor(stroke)) {
      el.setAttribute('stroke', '#e2e8f0');
    }
  });
}

const sheetViewport = document.getElementById('sheet-viewport');
const osmdTrack = document.getElementById('osmd-track');
let lastCenteredRowKey = null;
let sheetViewportTargetHeight = 186;

function getOsmdZoomVal() {
  return osmd.Zoom ?? osmd.zoom ?? 1;
}

function computeSystemRectsPx() {
  const rects = [];
  const scale = 10 * getOsmdZoomVal();
  const graphic = osmd.GraphicSheet || osmd.graphic;
  const pages = graphic?.MusicPages || graphic?.musicPages || [];
  for (const page of pages) {
    const systems = page.MusicSystems || page.musicSystems || [];
    for (const sys of systems) {
      const ps = sys.PositionAndShape || sys.positionAndShape;
      if (!ps) continue;
      const absY = (ps.AbsolutePosition ?? ps.absolutePosition)?.y ?? 0;
      const bTop = ps.BorderTop ?? ps.borderTop ?? -6;
      const bBot = ps.BorderBottom ?? ps.borderBottom ?? 14;
      const top = (absY + bTop) * scale;
      const bottom = (absY + bBot) * scale;
      rects.push({
        top,
        bottom,
        height: Math.max(80, bottom - top),
        center: (top + bottom) * 0.5
      });
    }
  }
  scoreState.systemRects = rects;

  if (rects.length > 0) {
    const maxH = rects.reduce((mx, r) => Math.max(mx, r.height), 120);
    const maxAllowed = Math.max(150, Math.round(window.innerHeight * 0.29));
    const idealH = Math.round(THREE.MathUtils.clamp(maxH + 30, 148, maxAllowed));
    sheetViewportTargetHeight = idealH;
    // 切换乐谱时直接应用目标高度，避免读到的仍是过渡中的旧高度而算错居中位移。
    sheetViewport.style.transition = 'none';
    sheetViewport.style.height = idealH + 'px';
    void sheetViewport.offsetHeight;
    sheetViewport.style.transition = '';
  }
}

function centerCurrentSheetRow(forceSnap = false) {
  const cEl = osmd.cursor?.cursorElement;
  if (!cEl) return;

  const cTop = parseFloat(cEl.style.top) || cEl.offsetTop || 0;
  const cH = parseFloat(cEl.style.height) || cEl.offsetHeight || 110;
  const cursorCenter = cTop + cH * 0.5;

  let matchedIdx = -1;
  let targetCenter = cursorCenter;
  if (scoreState.systemRects.length > 0) {
    let bestDist = Infinity;
    scoreState.systemRects.forEach((r, idx) => {
      const d = Math.abs(r.center - cursorCenter);
      if (d < bestDist) { bestDist = d; matchedIdx = idx; }
    });
    if (matchedIdx >= 0) targetCenter = scoreState.systemRects[matchedIdx].center;
  }

  const rowKey = matchedIdx >= 0 ? matchedIdx : Math.round(targetCenter / 12);
  if (forceSnap || lastCenteredRowKey === null || rowKey !== lastCenteredRowKey) {
    lastCenteredRowKey = rowKey;
    const viewH = sheetViewportTargetHeight || sheetViewport.clientHeight || 180;
    const translateY = (viewH * 0.5) - targetCenter;
    if (forceSnap) {
      osmdTrack.style.transition = 'none';
      osmdTrack.style.transform = `translate3d(0, ${translateY}px, 0)`;
      void osmdTrack.offsetHeight;
      osmdTrack.style.transition = '';
    } else {
      osmdTrack.style.transform = `translate3d(0, ${translateY}px, 0)`;
    }
  }
}

function getIdealOsmdZoom() {
  return THREE.MathUtils.clamp(window.innerHeight / 1320, 0.56, 0.74);
}

// 解析 OSMD Arpeggio 对象的方向（up / down / none）
function getArpeggioDirection(arpObj) {
  if (!arpObj) return null;
  const rawType = arpObj.type ?? arpObj.Type ?? arpObj.arpeggioType ?? arpObj.direction;
  const enumMap = opensheetmusicdisplay.ArpeggioType;
  let label = '';
  if (enumMap && rawType !== undefined && rawType !== null) {
    label = String(enumMap[rawType] ?? rawType);
  } else {
    label = String(rawType ?? '');
  }
  const low = label.toLowerCase();
  if (low.includes('non')) return 'none';
  if (low.includes('down')) return 'down';
  return 'up';
}

// 对倚音 (<grace/>) 和 琶音 (<arpeggiate>) 进行时值展开与错峰滚奏处理
function applyArpeggiosAndGraceNotes(rawNotes, tempoSegments = [], defaultBpm = 100) {
  // 1) 倚音错峰前奏展开
  const graceBuckets = new Map();
  for (const n of rawNotes) {
    if (!n.isGrace) continue;
    const key = `${n.tsFrac}_${n.hand}`;
    if (!graceBuckets.has(key)) graceBuckets.set(key, []);
    graceBuckets.get(key).push(n);
  }
  for (const gList of graceBuckets.values()) {
    gList.sort((a, b) => a.id - b.id);
    const count = gList.length;
    const anchorTime = gList[0].startTime;
    const step = Math.min(0.065, Math.max(0.032, 0.22 / Math.max(1, count)));
    const firstTime = Math.max(0, anchorTime - count * step);
    gList.forEach((n, idx) => {
      n.startTime = firstTime + idx * step;
      n.endTime = Math.max(n.startTime + 0.06, n.startTime + step * 1.15);
      n.duration = n.endTime - n.startTime;
    });
  }

  // 2) 和弦琶音错峰滚奏展开（支持单手及跨谱表连续大琶音）
  const arpBuckets = new Map();
  for (const n of rawNotes) {
    if (!n.arpGroupId || n.isGrace) continue;
    if (!arpBuckets.has(n.arpGroupId)) arpBuckets.set(n.arpGroupId, []);
    arpBuckets.get(n.arpGroupId).push(n);
  }

  for (const group of arpBuckets.values()) {
    if (group.length < 2) continue;
    const dir = group[0].arpDirection || 'up';
    if (dir === 'none') continue;

    group.sort((a, b) => (dir === 'down' ? b.midi - a.midi : a.midi - b.midi));

    const minDur = group.reduce((mn, n) => Math.min(mn, n.duration), Infinity);
    const count = group.length;
    const groupFrac = Math.min(...group.map((note) => note.tsFrac));
    const tempo = findTempoSegmentByFraction(tempoSegments, groupFrac);
    const step = getArpeggioRollStep(tempo?.bpm ?? defaultBpm, minDur, count);

    const baseStart = group[0].startTime;
    group.forEach((n, idx) => {
      n.startTime = baseStart + idx * step;
      // 钢琴滚奏时，先弹出的音保持延音按住直至和弦时值结束
      n.endTime = Math.max(n.endTime, n.startTime + Math.max(0.10, minDur * 0.35));
      n.duration = n.endTime - n.startTime;
      n.velocityOffset = Math.round((idx / Math.max(1, count - 1)) * 12 - 4);
    });
  }
}

async function loadMusicXMLSource(source, fallbackName = '已加载乐谱') {
  const token = ++activeLoadToken;
  pausePlayback();

  scoreState.notes = [];
  scoreState.leftNotes = [];
  scoreState.rightNotes = [];
  scoreState.slices = [];
  scoreState.systemRects = [];
  scoreState.tempoSegments = [];
  scoreState.totalDuration = 0;
  playback.songTime = 0;
  playback.nextAudioIdx = 0;
  playback.cursorSliceIdx = 0;
  updateUIProgress();

  const titleBar = document.getElementById('score-title-bar');
  titleBar.textContent = '正在解析并排版乐谱…';

  try {
    let tempoEvents = [];
    let performanceExpression = { dynamics: [], wedges: [], noteMarks: [] };
    try {
      const xmlText = await readMusicXmlText(source);
      tempoEvents = parseTempoEventsFromMusicXml(xmlText);
      performanceExpression = parsePerformanceMarksFromMusicXml(xmlText);
    } catch (expressionErr) {
      console.warn('速度或演奏表情解析失败，将使用默认值:', expressionErr);
    }
    if (token !== activeLoadToken) return;

    const prepared = await prepareMusicXMLInput(source);
    if (token !== activeLoadToken) return;

    await osmd.load(prepared, fallbackName);
    if (token !== activeLoadToken) return;

    if (!osmd.Sheet || !osmd.Sheet.SourceMeasures || osmd.Sheet.SourceMeasures.length === 0) {
      throw new Error('乐谱文件中没有包含有效小节');
    }

    configureEngravingRules();
    const z = getIdealOsmdZoom();
    if ('Zoom' in osmd) osmd.Zoom = z;
    else osmd.zoom = z;

    osmd.render();
    stylizeSVGForFrostedGlass();
    computeSystemRectsPx();

    if (osmd.cursor) {
      if (!osmd.cursor.Iterator && osmd.Sheet?.MusicPartManager && osmd.GraphicSheet) {
        osmd.cursor.init(osmd.Sheet.MusicPartManager, osmd.GraphicSheet);
      }
      osmd.cursor.show();
      if (osmd.cursor.Iterator) osmd.cursor.reset();
    }

    extractScoreTimeline(fallbackName, tempoEvents, performanceExpression);

    if (hasValidOsmdSheet() && osmd.cursor.Iterator) {
      osmd.cursor.reset();
      osmd.cursor.update();
    }

    lastCenteredRowKey = null;
    centerCurrentSheetRow(true);
  } catch (err) {
    if (token !== activeLoadToken) return;
    console.error('MusicXML 解析失败:', err);
    titleBar.textContent = `乐谱导入失败：${err?.message || '请确认文件为有效 MusicXML / MXL'}`;
    rebuildWaterfall([]);
  }
}

function extractScoreTimeline(fallbackName, tempoEvents = [], performanceExpression = { dynamics: [], wedges: [], noteMarks: [] }) {
  if (!hasValidOsmdSheet()) return;

  const sheet = osmd.Sheet;
  const defaultBpm = sheet.DefaultStartTempoInBpm || 100;
  const measures = sheet.SourceMeasures || [];
  const tempoTimeline = buildTempoTimeline(measures, tempoEvents, defaultBpm);
  const tempoSegments = tempoTimeline.segments;
  const runningSeconds = tempoTimeline.totalSeconds;

  const fracToSeconds = (frac) => {
    for (const seg of tempoSegments) {
      if (frac <= seg.endFrac + 1e-6) return seg.startSec + Math.max(0, frac - seg.startFrac) * seg.secPerWhole;
    }
    const last = tempoSegments[tempoSegments.length - 1];
    return last ? last.startSec + (frac - last.startFrac) * last.secPerWhole : frac * (60 / defaultBpm) * 4;
  };

  const cursor = osmd.cursor;
  if (!cursor || !cursor.Iterator) return;
  cursor.reset();

  const rawNotes = [];
  const cursorSlices = [];
  const staffCount = sheet.Staves ? sheet.Staves.length : 1;

  // 记录 OSMD Arpeggio 对象引用 -> 唯一分组 ID（自动串联跨谱表/同声部琶音）
  const arpObjectIds = new Map();
  let nextArpId = 1;
  const getArpGroupId = (arpObj) => {
    if (!arpObj) return null;
    if (!arpObjectIds.has(arpObj)) arpObjectIds.set(arpObj, nextArpId++);
    return arpObjectIds.get(arpObj);
  };

  let guardSteps = 0;
  while (cursor.Iterator && !cursor.Iterator.EndReached && guardSteps < 100000) {
    guardSteps++;
    const tsFrac = cursor.Iterator.CurrentSourceTimestamp?.RealValue ?? 0;
    const tsSec = fracToSeconds(tsFrac);
    cursorSlices.push({ frac: tsFrac, time: tsSec });

    const voiceEntries = cursor.Iterator.CurrentVoiceEntries || [];
    for (const ve of voiceEntries) {
      const veNotes = ve.Notes || [];
      // 兼容部分导出器仅在和弦首音上挂接 Arpeggio 的情况
      const sharedVeArp = ve.Arpeggio || veNotes.find(x => x.Arpeggio)?.Arpeggio || null;
      const isVeGrace = !!(ve.IsGrace || veNotes.some(x => x.IsGraceNote));

      for (const note of veNotes) {
        if (note.isRest && note.isRest()) continue;
        if (!note.Pitch) continue;

        const ht = (typeof note.halfTone === 'number')
          ? note.halfTone
          : (note.Pitch.getHalfTone ? note.Pitch.getHalfTone() : null);
        if (ht === null) continue;

        const midi = Math.round(ht + 12);
        if (midi < 21 || midi > 108) continue;

        const isGrace = !!(note.IsGraceNote || isVeGrace);
        let durationFrac = note.Length?.RealValue ?? 0.25;
        let tieCount = 0;
        if (note.NoteTie) {
          if (note.NoteTie.StartNote !== note) continue;
          const tieNotes = note.NoteTie.Notes || [];
          tieCount = tieNotes.length;
          const tieSum = tieNotes.reduce((acc, tn) => acc + (tn.Length?.RealValue || 0), 0);
          if (tieSum > 0) durationFrac = tieSum;
        }

        const startSec = tsSec;
        const endSec = Math.max(startSec + 0.08, fracToSeconds(tsFrac + durationFrac));

        let hand = 'right';
        if (staffCount === 2 && note.ParentStaff) {
          const staffId = note.ParentStaff.idInMusicSheet ?? note.ParentStaff.Id ?? 0;
          hand = staffId >= 1 ? 'left' : 'right';
        } else if (staffCount > 2 && note.ParentStaff) {
          const staffId = note.ParentStaff.idInMusicSheet ?? note.ParentStaff.Id ?? 0;
          hand = (staffId >= staffCount - 1 || midi < 57) ? 'left' : 'right';
        } else {
          hand = midi < 60 ? 'left' : 'right';
        }

        let xmlFinger = null;
        if (note.Fingering && note.Fingering.value) {
          const parsed = parseInt(note.Fingering.value, 10);
          if (parsed >= 1 && parsed <= 5) xmlFinger = parsed;
        }

        const arpObj = note.Arpeggio || sharedVeArp;
        const arpDirection = getArpeggioDirection(arpObj);
        const arpGroupId = (arpObj && arpDirection !== 'none') ? getArpGroupId(arpObj) : null;

        rawNotes.push({
          id: rawNotes.length,
          tsFrac,
          midi,
          name: midiToName(midi),
          startTime: startSec,
          endTime: endSec,
          duration: endSec - startSec,
          tieCount,
          hand,
          xmlFinger,
          finger: 3,
          isGrace,
          arpGroupId,
          arpDirection,
          velocityOffset: 0,
          smokeFired: false
        });
      }
    }
    cursor.next();
  }

  // 在排序、指法规划和瀑布流构建之前，先展开所有琶音与倚音时间轴
  applyArpeggiosAndGraceNotes(rawNotes, tempoSegments, defaultBpm);

  rawNotes.sort((a, b) => a.startTime - b.startTime || a.midi - b.midi);
  const leftNotes = rawNotes.filter(n => n.hand === 'left');
  const rightNotes = rawNotes.filter(n => n.hand === 'right');

  applyExpressionMarks(leftNotes, performanceExpression, measures, 'left', 76);
  applyExpressionMarks(rightNotes, performanceExpression, measures, 'right', 92);

  assignFingerings(leftNotes, 'left');
  assignFingerings(rightNotes, 'right');

  scoreState.notes = rawNotes;
  scoreState.leftNotes = leftNotes;
  scoreState.rightNotes = rightNotes;
  scoreState.slices = cursorSlices;
  scoreState.tempoSegments = tempoSegments;
  scoreState.totalDuration = Math.max(
    runningSeconds,
    rawNotes.reduce((mx, n) => Math.max(mx, n.endTime), 0) + 0.5
  );
  scoreState.title = sheet.TitleString || fallbackName;

  document.getElementById('score-title-bar').textContent =
    `${scoreState.title} · ${rawNotes.length} 音符`;
  tempoReadout.textContent = '♩=' + Math.round(tempoSegments[0]?.bpm ?? defaultBpm);
  document.getElementById('time-readout').textContent =
    `00:00 / ${formatTime(scoreState.totalDuration)}`;

  rebuildWaterfall(rawNotes);
  cursor.reset();
}

// ============================================================================
// 12. 播放控制、面板隐藏切换、事件绑定与主动画循环
// ============================================================================
const playback = {
  isPlaying: false,
  songTime: 0,
  speed: 1.0,
  nextAudioIdx: 0,
  cursorSliceIdx: 0,
  showWaterfall: true,
  xrayHands: true,
  showHands: true,
  showSheet: true,
  toolbarHidden: false
};

const toolbarEl = document.getElementById('toolbar');
const btnShowToolbar = document.getElementById('btn-show-toolbar');
const btnHideToolbar = document.getElementById('btn-hide-toolbar');
const floatingSheetEl = document.getElementById('floating-sheet');

function setToolbarHidden(hidden) {
  playback.toolbarHidden = hidden;
  toolbarEl.classList.toggle('collapsed', hidden);
  btnShowToolbar.classList.toggle('visible', hidden);
  floatingSheetEl.classList.toggle('toolbar-hidden', hidden);
}

btnHideToolbar.addEventListener('click', () => setToolbarHidden(true));
btnShowToolbar.addEventListener('click', () => setToolbarHidden(false));

const btnPlay = document.getElementById('btn-play');
const seekSlider = document.getElementById('seek-slider');
const timeReadout = document.getElementById('time-readout');
const tempoReadout = document.getElementById('tempo-readout');
const activeNotesInfo = document.getElementById('active-notes-info');
const fingerHud = document.getElementById('finger-hud');

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function syncCursorToTime(t, forceSnap = false) {
  if (!hasValidOsmdSheet() || !osmd.cursor.Iterator || !scoreState.slices.length) return;

  let targetIdx = 0;
  for (let i = 0; i < scoreState.slices.length; i++) {
    if (scoreState.slices[i].time <= t + 0.02) targetIdx = i;
    else break;
  }
  if (targetIdx < playback.cursorSliceIdx) {
    osmd.cursor.reset();
    playback.cursorSliceIdx = 0;
  }
  while (playback.cursorSliceIdx < targetIdx && osmd.cursor.Iterator && !osmd.cursor.Iterator.EndReached) {
    osmd.cursor.next();
    playback.cursorSliceIdx++;
  }

  centerCurrentSheetRow(forceSnap);
}

function seekToTime(t) {
  playback.songTime = THREE.MathUtils.clamp(t, 0, scoreState.totalDuration);
  soundEngine.stopAll();

  for (const n of scoreState.notes) {
    n.smokeFired = n.startTime < playback.songTime;
  }
  playback.nextAudioIdx = scoreState.notes.findIndex(n => n.startTime >= playback.songTime - 0.01);
  if (playback.nextAudioIdx === -1) playback.nextAudioIdx = scoreState.notes.length;

  syncCursorToTime(playback.songTime, true);
  updateUIProgress();
}

function startPlayback() {
  if (!scoreState.notes.length) return;
  soundEngine.ensureContext();
  if (playback.songTime >= scoreState.totalDuration - 0.05) seekToTime(0);
  playback.isPlaying = true;
  btnPlay.textContent = '⏸ 暂停';
}

function pausePlayback() {
  playback.isPlaying = false;
  btnPlay.textContent = '▶ 播放';
  soundEngine.stopAll();
}

function stopPlayback() {
  pausePlayback();
  seekToTime(0);
}

function updateUIProgress() {
  const ratio = scoreState.totalDuration > 0 ? playback.songTime / scoreState.totalDuration : 0;
  seekSlider.value = Math.round(ratio * 1000);
  timeReadout.textContent = `${formatTime(playback.songTime)} / ${formatTime(scoreState.totalDuration)}`;

  const activeTempo = findTempoSegment(scoreState.tempoSegments, playback.songTime);
  if (activeTempo) tempoReadout.textContent = '♩=' + Math.round(activeTempo.bpm);
}

btnPlay.addEventListener('click', () => (playback.isPlaying ? pausePlayback() : startPlayback()));
document.getElementById('btn-stop').addEventListener('click', stopPlayback);

seekSlider.addEventListener('input', () => {
  seekToTime((Number(seekSlider.value) / 1000) * scoreState.totalDuration);
});

const speedSlider = document.getElementById('speed-slider');
const speedReadout = document.getElementById('speed-readout');
speedSlider.addEventListener('input', () => {
  playback.speed = Number(speedSlider.value);
  speedReadout.textContent = `${playback.speed.toFixed(2)}x`;
});

document.getElementById('demo-select').addEventListener('change', (e) => {
  const xml = DEMO_SCORES[e.target.value];
  if (xml) loadMusicXMLSource(xml);
});

document.getElementById('xml-upload').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  await loadMusicXMLSource(file, file.name);
  e.target.value = '';
});

document.getElementById('btn-sheet').addEventListener('click', (e) => {
  playback.showSheet = !playback.showSheet;
  e.currentTarget.classList.toggle('active', playback.showSheet);
  floatingSheetEl.classList.toggle('hidden', !playback.showSheet);
});

document.getElementById('btn-waterfall').addEventListener('click', (e) => {
  playback.showWaterfall = !playback.showWaterfall;
  e.currentTarget.classList.toggle('active', playback.showWaterfall);
});

document.getElementById('btn-xray').addEventListener('click', (e) => {
  playback.xrayHands = !playback.xrayHands;
  e.currentTarget.classList.toggle('active', playback.xrayHands);
  leftHandRig.setXRay(playback.xrayHands);
  rightHandRig.setXRay(playback.xrayHands);
});

document.getElementById('btn-hands').addEventListener('click', (e) => {
  playback.showHands = !playback.showHands;
  e.currentTarget.classList.toggle('active', playback.showHands);
  leftHandRig.group.visible = playback.showHands;
  rightHandRig.group.visible = playback.showHands;
});

const dropMask = document.getElementById('drop-mask');
window.addEventListener('dragover', (e) => { e.preventDefault(); dropMask.classList.add('visible'); });
window.addEventListener('dragleave', (e) => { if (e.relatedTarget === null) dropMask.classList.remove('visible'); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropMask.classList.remove('visible');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  await loadMusicXMLSource(file, file.name);
});

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (playback.isPlaying) pausePlayback();
    else startPlayback();
  } else if (e.code === 'KeyH') {
    e.preventDefault();
    setToolbarHidden(!playback.toolbarHidden);
  }
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  updateFixedOverheadCamera();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!hasValidOsmdSheet()) return;
    try {
      configureEngravingRules();
      const z = getIdealOsmdZoom();
      if ('Zoom' in osmd) osmd.Zoom = z;
      else osmd.zoom = z;
      osmd.render();
      stylizeSVGForFrostedGlass();
      computeSystemRectsPx();
      osmd.cursor.show();
      syncCursorToTime(playback.songTime, true);
    } catch (_) {}
  }, 150);
});

// 主渲染循环
let lastFrameMs = performance.now();
function animate(nowMs) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (nowMs - lastFrameMs) / 1000);
  lastFrameMs = nowMs;

  if (playback.isPlaying) {
    playback.songTime += dt * playback.speed;

    const audioCtx = soundEngine.ctx;
    const lookaheadSec = 0.14;
    while (playback.nextAudioIdx < scoreState.notes.length) {
      const n = scoreState.notes[playback.nextAudioIdx];
      const deltaSong = n.startTime - playback.songTime;
      if (deltaSong > lookaheadSec * playback.speed) break;
      if (deltaSong >= -0.08 && audioCtx) {
        const when = audioCtx.currentTime + Math.max(0, deltaSong / playback.speed);
        const playDuration = n.playDuration ?? n.duration;
        const dur = Math.max(0.06, playDuration / playback.speed);
        const baseVelocity = n.velocity ?? (n.hand === 'right' ? 92 : 76);
        const vel = THREE.MathUtils.clamp(Math.round(baseVelocity + (n.velocityOffset || 0)), 1, 127);
        soundEngine.triggerNote(n.midi, vel, when, dur);
      }
      playback.nextAudioIdx++;
    }

    syncCursorToTime(playback.songTime);
    updateUIProgress();

    if (playback.songTime >= scoreState.totalDuration) {
      pausePlayback();
      playback.songTime = scoreState.totalDuration;
      updateUIProgress();
    }
  }

  for (const ko of keyObjects.values()) {
    ko.targetPress = 0;
    ko.glowColor = null;
  }

  const activeNames = [];
  const lhFingers = [];
  const rhFingers = [];

  if (playback.isPlaying || playback.songTime > 0.001) {
    for (const n of scoreState.notes) {
      if (playback.isPlaying && !n.smokeFired && playback.songTime >= n.startTime) {
        n.smokeFired = true;
        if (playback.songTime - n.startTime < 0.25) {
          const info = KEY_LAYOUT.get(n.midi);
          const ko = keyObjects.get(n.midi);
          const fxColor = n.hand === 'left' ? LH_GLOW : RH_GLOW;
          if (info && ko) {
            ko.flashPulse = 1.0;
            ko.ringAge = 0;
            ko.lastGlowColor.copy(fxColor);
            smokeSystem.emitImpactBurst(info.x, fxColor);
          }
        }
      }

      if (n.startTime <= playback.songTime && playback.songTime <= n.endTime) {
        const ko = keyObjects.get(n.midi);
        const fxColor = n.hand === 'left' ? LH_GLOW : RH_GLOW;
        if (ko) {
          ko.targetPress = 1;
          ko.glowColor = fxColor;
          ko.lastGlowColor.copy(fxColor);
        }
        if (playback.isPlaying && Math.random() < dt * 16) {
          const info = KEY_LAYOUT.get(n.midi);
          if (info) smokeSystem.emitSustainWisp(info.x, fxColor);
        }

        activeNames.push(n.name);
        if (n.hand === 'left') lhFingers.push(`${n.name}(${n.finger})`);
        else rhFingers.push(`${n.name}(${n.finger})`);
      }
    }
  }

  for (const midi of manualHeldNotes) {
    const ko = keyObjects.get(midi);
    if (ko) {
      ko.targetPress = 1;
      ko.glowColor = MANUAL_GLOW;
      ko.lastGlowColor.copy(MANUAL_GLOW);
    }
    if (Math.random() < dt * 15) {
      const info = KEY_LAYOUT.get(midi);
      if (info) smokeSystem.emitSustainWisp(info.x, MANUAL_GLOW);
    }
    activeNames.push(midiToName(midi));
  }

  activeNotesInfo.textContent = activeNames.length
    ? `当前音符：${[...new Set(activeNames)].join(' · ')}`
    : '当前音符：--';
  fingerHud.textContent = `指法：LH[${lhFingers.join(' ') || '--'}]  RH[${rhFingers.join(' ') || '--'}]`;

  const keyAlpha = 1 - Math.exp(-36 * dt);
  for (const ko of keyObjects.values()) {
    ko.currentPress = THREE.MathUtils.lerp(ko.currentPress, ko.targetPress, keyAlpha);
    ko.pivot.rotation.x = ko.currentPress * (ko.isBlack ? 0.080 : 0.075);
    ko.flashPulse = Math.max(0, ko.flashPulse - dt * 3.2);
    ko.ringAge += dt;

    const glowCol = ko.glowColor || ko.lastGlowColor;
    const pressStrength = Math.max(ko.currentPress, ko.flashPulse * 0.65);

    if (pressStrength > 0.04) {
      const base = ko.isBlack ? blackBaseColor : whiteBaseColor;
      ko.mat.color.copy(base).lerp(glowCol, 0.92 * pressStrength);
      ko.mat.emissive.copy(glowCol);
      ko.mat.emissiveIntensity = (ko.isBlack ? 1.55 : 1.18) * pressStrength + ko.flashPulse * 0.55;

      ko.ledMat.color.copy(glowCol);
      ko.ledMat.opacity = Math.min(0.95, pressStrength * 0.92);

      ko.haloMat.color.copy(glowCol);
      ko.haloMat.opacity = Math.min(0.50, pressStrength * 0.42 + ko.flashPulse * 0.18);
      ko.halo.scale.set(1.0 + pressStrength * 0.28 + ko.flashPulse * 0.15, 1.0, 1);

      ko.flashMat.color.copy(glowCol);
      ko.flashMat.opacity = Math.min(0.95, pressStrength * 0.85 + ko.flashPulse * 0.45);
      ko.flashBar.scale.y = 1.0 + ko.flashPulse * 1.4;
    } else {
      ko.mat.color.copy(ko.isBlack ? blackBaseColor : whiteBaseColor);
      ko.mat.emissive.setHex(0x000000);
      ko.mat.emissiveIntensity = 0;
      ko.ledMat.opacity = 0;
      ko.haloMat.opacity = 0;
      ko.flashMat.opacity = 0;
    }

    if (ko.ringAge < 0.38) {
      const rt = ko.ringAge / 0.38;
      ko.pulseRing.visible = true;
      ko.ringMat.color.copy(glowCol);
      ko.ringMat.opacity = Math.pow(1 - rt, 1.8) * 0.88;
      const rs = 0.65 + rt * 2.3;
      ko.pulseRing.scale.set(rs, rs, 1);
    } else {
      ko.pulseRing.visible = false;
    }
  }

  leftHandRig.update(dt, playback.songTime, scoreState.leftNotes, playback.isPlaying);
  rightHandRig.update(dt, playback.songTime, scoreState.rightNotes, playback.isPlaying);
  updateWaterfall(playback.songTime, playback.showWaterfall);
  smokeSystem.update(dt);

  renderer.render(scene, camera);
}

// 启动初始化
updateFixedOverheadCamera();
await loadMusicXMLSource(DEMO_SCORES.twinkle);
requestAnimationFrame(animate);

if (import.meta.env.DEV) {
  window.__pianoDebug = { leftHandRig, rightHandRig, playback, scoreState, KEY_LAYOUT, osmd, sheetViewport, osmdTrack };
}
