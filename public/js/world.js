// Monde 3D : rendu, éclairage, brouillard, décor construit depuis la carte partagée.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { repeatTex } from './tex.js';

const Sim = window.TourbiereSim;

// ---------- brouillard au sol (remplace les chunks de three) ----------
let fogPatched = false;
function patchFog() {
  if (fogPatched) return;
  fogPatched = true;
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogWorld;\n#endif';
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 fogWp = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    fogWp = instanceMatrix * fogWp;
  #endif
  vFogWorld = ( modelMatrix * fogWp ).xyz;
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float hf = exp( - max( vFogWorld.y, 0.0 ) * 0.7 );
  float groundFog = hf * ( 1.0 - exp( - vFogDepth * 0.04 ) ) * 0.5;
  fogFactor = clamp( max( fogFactor, groundFog ), 0.0, 1.0 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;
}

// ---------- rendu ----------
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDanger: { value: 0 }, uHurt: { value: 0 }, uFade: { value: 1 }, uBeat: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uDanger, uHurt, uFade, uBeat; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv; vec2 c = uv - 0.5; float r = length(c * vec2(1.0, 0.8));
      float ab = 0.0012 + uHurt * 0.0045 + uBeat * uDanger * 0.002;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ab).b;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, 0.8 - uHurt * 0.25);
      col += vec3(-0.008, 0.004, 0.01) * (1.0 - l);
      float vig = smoothstep(0.82, 0.22, r);
      col *= mix(0.42, 1.0, vig);
      float edge = smoothstep(0.28, 0.72, r);
      col = mix(col, col * vec3(1.35, 0.45, 0.4) + vec3(0.05, 0.0, 0.0), clamp(uDanger * edge * (0.55 + 0.45 * uBeat), 0.0, 1.0));
      float g = hash(uv * vec2(1733.0, 977.0) + fract(uTime * 7.31) * 91.0) - 0.5;
      col += g * 0.05;
      col *= uFade;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createRenderer(canvas) {
  patchFog();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const base = Math.min(window.devicePixelRatio || 1, 1.25);
  const pr = base;
  renderer.setPixelRatio(pr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const rt = new THREE.WebGLRenderTarget(window.innerWidth * pr, window.innerHeight * pr, { type: THREE.HalfFloatType, samples: 0 });
  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 3, window.innerHeight / 3), 0.6, 0.5, 0.86);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(grade);
  const R = {
    renderer, composer, grade, renderPass, scale: 1,
    set(scene, camera) { renderPass.scene = scene; renderPass.camera = camera; },
    setScale(sc) { R.scale = sc; R.resize(); },
    resize() {
      const w = window.innerWidth, h = window.innerHeight;
      const p = base * R.scale;
      renderer.setPixelRatio(p);
      composer.setPixelRatio(p);
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
      bloom.resolution.set(w / 3, h / 3);
      if (renderPass.camera.isPerspectiveCamera) { renderPass.camera.aspect = w / h; renderPass.camera.updateProjectionMatrix(); }
    },
    render() { composer.render(); },
  };
  window.addEventListener('resize', () => R.resize());
  return R;
}

// Source lumineuse « virtuelle » : un petit nombre de vraies lumières est réparti
// chaque image sur les sources les plus proches (le nombre de lumières reste fixe).
class Emitter extends THREE.Object3D {
  constructor(color, intensity, distance, decay) { super(); this.color = new THREE.Color(color); this.intensity = intensity; this.distance = distance; this.decay = decay; this.isEmitter = true; }
}

// ---------- géométries utilitaires ----------
function boxUV(w, h, d, scale = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] / scale, uv.getY(i) * dims[f][1] / scale);
  }
  return g;
}
function jitter(geo, amt, seed) {
  const R = Sim.rng(seed), p = geo.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let o = seen.get(key);
    if (!o) { o = [(R() - 0.5) * amt, (R() - 0.5) * amt, (R() - 0.5) * amt]; seen.set(key, o); }
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  geo.computeVertexNormals();
  return geo;
}
const place = (obj, x, y, z, ry = 0) => { obj.position.set(x, y, z); obj.rotation.y = ry; return obj; };
function shadow(o, cast = true, recv = true) { o.traverse((c) => { if (c.isMesh) { c.castShadow = cast; c.receiveShadow = recv; } }); return o; }

// ---------- fusion des maillages statiques (moins d'appels de dessin) ----------
function isDyn(o) { for (let p = o; p; p = p.parent) if (p.userData && p.userData.dyn) return true; return false; }
function prepGeo(mesh, keepColor) {
  let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k) && !(keepColor && k === 'color')) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  if (keepColor && !g.attributes.color) { const c = new Float32Array(g.attributes.position.count * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  g.morphAttributes = {};
  return g;
}
export function bakeStatic(scene) {
  scene.updateMatrixWorld(true);
  const groups = new Map();
  const victims = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isPoints || Array.isArray(o.material) || o.children.length || isDyn(o)) return;
    const key = o.material.uuid + (o.castShadow ? 'c' : '') + (o.receiveShadow ? 'r' : '');
    if (!groups.has(key)) groups.set(key, { mat: o.material, cast: o.castShadow, recv: o.receiveShadow, list: [] });
    groups.get(key).list.push(o);
    victims.push(o);
  });
  for (const gr of groups.values()) {
    if (gr.list.length < 2) continue;
    const keep = !!gr.mat.vertexColors;
    const geos = gr.list.map((m) => { const g = prepGeo(m, keep); g.applyMatrix4(m.matrixWorld); return g; });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, gr.mat);
    mesh.castShadow = gr.cast; mesh.receiveShadow = gr.recv;
    mesh.userData.dyn = true;
    scene.add(mesh);
    for (const m of gr.list) m.removeFromParent();
  }
}
// fusionne les enfants directs d'un groupe qui partagent un matériau (le groupe reste mobile)
export function mergeChildren(group) {
  group.updateMatrix();
  const by = new Map();
  for (const c of group.children.slice()) {
    if (!c.isMesh || c.children.length || Array.isArray(c.material)) continue;
    if (!by.has(c.material.uuid)) by.set(c.material.uuid, []);
    by.get(c.material.uuid).push(c);
  }
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => { m.updateMatrix(); const g = prepGeo(m, false); g.applyMatrix4(m.matrix); return g; });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
    group.add(mesh);
    for (const m of list) m.removeFromParent();
  }
}

// ---------- arbres ----------
function treeGeometry(kind, seed) {
  const R = Sim.rng(seed);
  const parts = [];
  const H = 8;
  const trunk = new THREE.CylinderGeometry(0.06, 0.32, H, 8, 8, false);
  trunk.translate(0, H / 2, 0);
  // légère courbure du tronc
  const p = trunk.attributes.position;
  const bend = (R() - 0.5) * 0.6;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / H; p.setX(i, p.getX(i) + Math.sin(y * 2.4) * bend * y); p.setZ(i, p.getZ(i) + (R() - 0.5) * 0.02); }
  trunk.computeVertexNormals();
  parts.push(trunk);
  const nb = kind === 2 ? 4 : 9;
  for (let i = 0; i < nb; i++) {
    const y = H * (0.35 + R() * 0.55);
    const len = (kind === 0 ? 1.9 : 1.3) * (1.1 - y / H) + R() * 0.6;
    const b = new THREE.CylinderGeometry(0.015, 0.06 * (1.2 - y / H), len, 5);
    b.translate(0, len / 2, 0);
    b.rotateZ(-(0.9 + R() * 0.7) * (kind === 1 ? 0.7 : 1));
    b.rotateY(R() * Math.PI * 2);
    b.translate(Math.sin(y / H * 2.4) * bend * (y / H), y, 0);
    parts.push(b);
    if (kind !== 2 && R() < 0.6) {
      const t = new THREE.CylinderGeometry(0.008, 0.025, len * 0.5, 4);
      t.translate(0, len * 0.25, 0); t.rotateZ(-0.4 - R() * 0.6); t.rotateY(R() * 6.28);
      t.translate(Math.sin(y / H * 2.4) * bend * (y / H) + (R() - 0.5) * 0.6, y + len * 0.4, (R() - 0.5) * 0.6);
      parts.push(t);
    }
  }
  if (kind === 2) { // tronc cassé : sommet tronqué
    const top = new THREE.ConeGeometry(0.12, 0.5, 6); top.translate(Math.sin(2.4) * bend, H + 0.1, 0); parts.push(top);
  }
  const g = mergeGeometries(parts.map((x) => x.toNonIndexed()), false);
  g.computeVertexNormals();
  return g;
}

// ---------- personnage du crochet etc. dans actors.js ; ici le décor ----------
export function createWorld(map, T) {
  const scene = new THREE.Scene();
  const fogColor = new THREE.Color(0x101818);
  scene.fog = new THREE.FogExp2(fogColor, 0.034);
  scene.background = fogColor.clone();
  const W = { scene, gens: [], pallets: [], gates: [], hooks: [], time: 0, disposables: [] };

  // matériaux
  const mats = {
    planks: new THREE.MeshStandardMaterial({ ...repeatTex(T.planks, 1, 1), roughness: 0.92 }),
    stone: new THREE.MeshStandardMaterial({ ...repeatTex(T.stone, 1, 1), roughness: 0.95 }),
    concrete: new THREE.MeshStandardMaterial({ ...repeatTex(T.concrete, 1, 1), roughness: 0.9 }),
    metal: new THREE.MeshStandardMaterial({ ...repeatTex(T.metal, 1, 1), roughness: 0.7, metalness: 0.55 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x1b1c1b, roughness: 0.55, metalness: 0.8 }),
    rust: new THREE.MeshStandardMaterial({ ...repeatTex(T.metal, 1, 1), color: 0xb08a70, roughness: 0.6, metalness: 0.65 }),
    bark: new THREE.MeshStandardMaterial({ ...repeatTex(T.bark, 1, 3), roughness: 0.95 }),
    peat: new THREE.MeshStandardMaterial({ ...repeatTex(T.peat, 1, 1), roughness: 1 }),
    wood: new THREE.MeshStandardMaterial({ ...repeatTex(T.planks, 0.3, 1), color: 0x9a8670, roughness: 0.9 }),
    log: new THREE.MeshStandardMaterial({ ...repeatTex(T.bark, 2, 1), color: 0x8b8378, roughness: 0.95 }),
  };
  mats.stone.map.repeat.set(0.25, 0.25); mats.stone.normalMap.repeat.set(0.25, 0.25);
  mats.planks.map.repeat.set(0.4, 0.4); mats.planks.normalMap.repeat.set(0.4, 0.4);
  mats.concrete.map.repeat.set(0.3, 0.3); mats.concrete.normalMap.repeat.set(0.3, 0.3);
  const matFor = (kind) => (kind === 'stone' ? mats.stone : kind === 'concrete' ? mats.concrete : mats.planks);

  // ---------- ciel et lune ----------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform float uTime;
      float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        float y = clamp(vDir.y, -0.1, 1.0);
        vec3 hor = vec3(0.07, 0.095, 0.1), zen = vec3(0.012, 0.018, 0.026);
        vec3 col = mix(hor, zen, smoothstep(0.0, 0.55, y));
        vec2 p = vDir.xz / (0.25 + y) * 2.2 + vec2(uTime * 0.012, 0.0);
        float c = n(p) * 0.5 + n(p * 2.1) * 0.3 + n(p * 4.3) * 0.2;
        col = mix(col, vec3(0.1, 0.12, 0.13), smoothstep(0.5, 0.85, c) * smoothstep(0.02, 0.35, y) * 0.8);
        float st = step(0.9985, h(floor(vDir.xz / (0.3 + y) * 220.0))) * smoothstep(0.15, 0.6, y) * (1.0 - smoothstep(0.45, 0.8, c));
        col += st * 0.5;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMat);
  sky.userData.dyn = true; scene.add(sky);
  const moonDir = new THREE.Vector3(-0.45, 0.62, -0.64).normalize();
  const moon = new THREE.Mesh(new THREE.CircleGeometry(7, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.1, 2.8), fog: false }));
  moon.position.copy(moonDir).multiplyScalar(260);
  moon.lookAt(0, 0, 0);
  moon.userData.dyn = true; scene.add(moon);
  const haloMat = new THREE.MeshBasicMaterial({ map: T.fog, color: 0x587078, transparent: true, opacity: 0.55, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), haloMat);
  halo.position.copy(moonDir).multiplyScalar(255); halo.lookAt(0, 0, 0);
  halo.userData.dyn = true; scene.add(halo);

  // ---------- lumières ----------
  const hemi = new THREE.HemisphereLight(0x5b7584, 0x141810, 0.75);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xa8bfd0, 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  const sc = sun.shadow.camera; sc.left = -28; sc.right = 28; sc.top = 28; sc.bottom = -28; sc.near = 1; sc.far = 160;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun); scene.add(sun.target);
  W.sun = sun; W.moonDir = moonDir;

  // ---------- sol ----------
  const N = 150;
  const groundGeo = new THREE.PlaneGeometry(170, 170, N, N);
  groundGeo.rotateX(-Math.PI / 2);
  {
    const R = Sim.rng(map.seed + 1);
    const pos = groundGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const offs = []; for (let i = 0; i < 6; i++) offs.push([R() * 100, R() * 100]);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let y = Math.sin(x * 0.21 + offs[0][0]) * Math.cos(z * 0.17 + offs[0][1]) * 0.06 + Math.sin(x * 0.53 + offs[1][0]) * Math.sin(z * 0.61) * 0.03;
      let wet = 0;
      for (const p of map.puddles) { const d = Math.hypot(x - p.x, z - p.z) / p.r; if (d < 1.4) { y -= (1.4 - d) * 0.09; wet = Math.max(wet, 1.4 - d); } }
      const edge = Math.max(Math.abs(x), Math.abs(z));
      if (edge > map.half + 1) y += (edge - map.half - 1) * 0.06; // le terrain remonte hors de l'enceinte
      pos.setY(i, y);
      const k = 1 - Math.min(0.6, wet * 0.5);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    groundGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    groundGeo.computeVertexNormals();
  }
  const gtex = repeatTex(T.ground, 22, 22);
  const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ ...gtex, vertexColors: true, roughness: 0.96, normalScale: new THREE.Vector2(1.2, 1.2) }));
  ground.receiveShadow = true; ground.userData.dyn = true;
  scene.add(ground);
  // flaques
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x0b1012, roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.92 });
  for (const p of map.puddles) {
    const g = new THREE.CircleGeometry(p.r, 28); g.rotateX(-Math.PI / 2);
    jitter(g, 0.0, 1);
    const w = new THREE.Mesh(g, waterMat);
    w.scale.set(1, 1, p.s); w.rotation.y = p.rot; w.position.set(p.x, -0.035, p.z);
    w.receiveShadow = true;
    scene.add(w);
  }

  // ---------- murs ----------
  const fenceLogs = [];
  for (const w of map.walls) {
    if (w.kind === 'fence') {
      const n = Math.max(1, Math.round(w.len / 0.34));
      for (let i = 0; i < n; i++) {
        const lx = -w.len / 2 + (i + 0.5) * (w.len / n);
        const p = Sim.toWorld(w.x, w.z, w.rot, lx, (Math.sin(i * 12.9) * 0.05));
        fenceLogs.push({ x: p.x, z: p.z, h: w.h + Math.sin(i * 7.7 + w.x) * 0.35 + 0.2, r: Math.sin(i * 3.1) * 0.08 });
      }
      for (const y of [0.7, 2.6]) {
        const rail = new THREE.Mesh(boxUV(w.len, 0.16, 0.12, 1), mats.wood);
        const p = Sim.toWorld(w.x, w.z, w.rot, 0, 0.26);
        place(rail, p.x, y, p.z, w.rot); shadow(rail);
        scene.add(rail);
      }
      continue;
    }
    if (w.kind === 'roof') {
      const roof = new THREE.Mesh(boxUV(w.len + 0.6, 0.08, w.thick + 0.6, 1.5), mats.rust);
      place(roof, w.x, w.h + 0.15, w.z, w.rot); roof.rotation.x = 0.12;
      shadow(roof); scene.add(roof);
      continue;
    }
    const mat = matFor(w.kind);
    if (w.lintel) {
      const y0 = w.kind === 'stone' ? 2.6 : 2.15;
      const lint = new THREE.Mesh(boxUV(w.len + 0.02, w.h - y0, w.thick, 1), mat);
      place(lint, w.x, y0 + (w.h - y0) / 2, w.z, w.rot); shadow(lint); scene.add(lint);
      const beam = new THREE.Mesh(boxUV(w.len + 0.3, 0.18, w.thick + 0.08, 1), mats.wood);
      place(beam, w.x, y0 + 0.05, w.z, w.rot); shadow(beam); scene.add(beam);
      continue;
    }
    const geo = boxUV(w.len, w.h, w.thick, 1);
    if (w.kind === 'planks') {
      // bord supérieur irrégulier
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, p.getY(i) + Math.sin(p.getX(i) * 3.1 + w.x) * 0.08);
      geo.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(geo, mat);
    place(mesh, w.x, w.h / 2, w.z, w.rot);
    shadow(mesh);
    scene.add(mesh);
    if (w.kind === 'planks' && w.len > 1.2) {
      // poteaux et traverse
      for (const s of [-1, 1]) {
        const pp = Sim.toWorld(w.x, w.z, w.rot, s * (w.len / 2 - 0.08), 0);
        const post = new THREE.Mesh(boxUV(0.16, w.h + 0.2, w.thick + 0.12, 1), mats.wood);
        place(post, pp.x, (w.h + 0.2) / 2, pp.z, w.rot); shadow(post); scene.add(post);
      }
      const rp = Sim.toWorld(w.x, w.z, w.rot, 0, w.thick / 2 + 0.04);
      const rail = new THREE.Mesh(boxUV(w.len, 0.14, 0.06, 1), mats.wood);
      place(rail, rp.x, w.h * 0.55, rp.z, w.rot); shadow(rail); scene.add(rail);
    }
  }
  if (fenceLogs.length) {
    const logGeo = mergeGeometries([new THREE.CylinderGeometry(0.17, 0.19, 1, 7).translate(0, 0.5, 0), new THREE.ConeGeometry(0.17, 0.3, 7).translate(0, 1.15, 0)].map((g) => g.toNonIndexed()));
    const inst = new THREE.InstancedMesh(logGeo, mats.log, fenceLogs.length);
    const o = new THREE.Object3D();
    fenceLogs.forEach((l, i) => { o.position.set(l.x, -0.1, l.z); o.rotation.set(l.r * 0.3, l.r * 20, l.r * 0.4); o.scale.set(1, l.h, 1); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); });
    shadow(inst); scene.add(inst);
  }

  // fenêtres
  const shardMat = new THREE.MeshStandardMaterial({ color: 0x2a3436, roughness: 0.05, metalness: 0.4, transparent: true, opacity: 0.5 });
  for (const w of map.windows) {
    const mat = matFor(w.wallKind);
    const sill = new THREE.Mesh(boxUV(w.hw * 2, 1.0, w.thick, 1), mat);
    place(sill, w.x, 0.5, w.z, w.rot); shadow(sill); scene.add(sill);
    const y0 = w.wallKind === 'stone' ? 2.3 : 1.95;
    const top = new THREE.Mesh(boxUV(w.hw * 2, w.wallH - y0, w.thick, 1), mat);
    place(top, w.x, y0 + (w.wallH - y0) / 2, w.z, w.rot); shadow(top); scene.add(top);
    const frameTop = new THREE.Mesh(boxUV(w.hw * 2 + 0.2, 0.12, w.thick + 0.1, 1), mats.wood);
    place(frameTop, w.x, y0, w.z, w.rot); shadow(frameTop); scene.add(frameTop);
    const frameBot = new THREE.Mesh(boxUV(w.hw * 2 + 0.2, 0.1, w.thick + 0.14, 1), mats.wood);
    place(frameBot, w.x, 1.02, w.z, w.rot); shadow(frameBot); scene.add(frameBot);
    // éclats de vitre restés dans le cadre
    for (const s of [-1, 1]) {
      const sh = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 3), shardMat);
      const p = Sim.toWorld(w.x, w.z, w.rot, s * (w.hw - 0.12), 0);
      sh.position.set(p.x, y0 - 0.2, p.z); sh.rotation.set(Math.PI, w.rot, 0);
      scene.add(sh);
    }
  }

  // ---------- scierie : toit troué, poutres ----------
  {
    const b = map.building;
    const grp = new THREE.Group(); place(grp, b.x, 0, b.z, b.rot);
    const slabs = [[-9.2, -4.5], [-1.0, 3.2], [5.6, 9.2]];
    for (const [a, c] of slabs) {
      const roof = new THREE.Mesh(boxUV(c - a, 0.1, 11.6, 1.6), mats.rust);
      roof.position.set((a + c) / 2, 4.05, 0); roof.rotation.z = (Math.sin(a) * 0.04);
      shadow(roof); grp.add(roof);
    }
    for (let x = -8; x <= 8; x += 2.7) {
      const beam = new THREE.Mesh(boxUV(0.22, 0.28, 11.2, 1), mats.wood);
      beam.position.set(x, 3.85, 0); if (Math.abs(x + 2.6) < 1) { beam.rotation.x = 0.35; beam.position.y = 2.6; beam.position.z = 2.5; }
      shadow(beam); grp.add(beam);
    }
    // sol en planches de la scierie
    const floor = new THREE.Mesh(boxUV(18, 0.06, 11, 2), mats.wood);
    floor.position.y = 0.02; floor.receiveShadow = true; grp.add(floor);
    scene.add(grp);
  }
  // table + lame de scie
  for (const t of map.tables) {
    const grp = new THREE.Group(); place(grp, t.x, 0, t.z, t.rot);
    const top = new THREE.Mesh(boxUV(3.4, 0.16, 1.2, 1), mats.wood); top.position.y = 0.92; grp.add(top);
    for (const sx of [-1.5, 1.5]) for (const sz of [-0.5, 0.5]) { const leg = new THREE.Mesh(boxUV(0.14, 0.9, 0.14, 1), mats.wood); leg.position.set(sx, 0.45, sz); grp.add(leg); }
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.03, 40), mats.darkMetal);
    blade.rotation.x = Math.PI / 2; blade.position.set(0.3, 1.25, 0); grp.add(blade);
    const teeth = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.03, 4, 40), mats.rust); teeth.position.copy(blade.position); grp.add(teeth);
    shadow(grp); scene.add(grp);
  }

  // ---------- tas de tourbe ----------
  {
    const bricks = [];
    const R = Sim.rng(map.seed + 5);
    for (const s of map.stacks) {
      const bw = 0.5, bh = 0.26, bd = 0.34;
      const nx = Math.round((s.hw * 2) / bw), nz = Math.round((s.hd * 2) / bd), ny = Math.round(s.h / bh);
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
        if (iy === ny - 1 && R() < 0.35) continue;
        const lx = -s.hw + (ix + 0.5 + (iy % 2) * 0.25) * (s.hw * 2 / (nx + 0.25)), lz = -s.hd + (iz + 0.5) * (s.hd * 2 / nz);
        const p = Sim.toWorld(s.x, s.z, s.rot, lx, lz);
        bricks.push({ x: p.x, y: bh / 2 + iy * bh, z: p.z, r: s.rot + (R() - 0.5) * 0.15 });
      }
    }
    if (bricks.length) {
      const g = jitter(new THREE.BoxGeometry(0.48, 0.24, 0.32, 2, 1, 1), 0.04, 3);
      const inst = new THREE.InstancedMesh(g, mats.peat, bricks.length);
      const o = new THREE.Object3D();
      bricks.forEach((b, i) => { o.position.set(b.x, b.y, b.z); o.rotation.set(0, b.r, 0); o.scale.setScalar(1); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); });
      shadow(inst); scene.add(inst);
    }
  }

  // ---------- carcasses de camion ----------
  for (const w of map.wrecks) {
    const grp = new THREE.Group(); place(grp, w.x, 0, w.z, w.rot);
    const body = new THREE.Mesh(jitter(boxUV(2.9, 1.0, 2.1, 1.2), 0.06, 4), mats.rust); body.position.set(0.8, 1.0, 0); body.rotation.z = 0.04; grp.add(body);
    const cab = new THREE.Mesh(jitter(boxUV(1.5, 1.4, 2.0, 1.2), 0.05, 5), mats.metal); cab.position.set(-1.35, 1.2, 0); grp.add(cab);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.55, 1.7), new THREE.MeshStandardMaterial({ color: 0x0a0d0e, roughness: 0.1, metalness: 0.6 })); glass.position.set(-2.1, 1.55, 0); grp.add(glass);
    for (const sx of [-1.4, 1.3]) for (const sz of [-1.0, 1.0]) {
      const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 14), mats.darkMetal);
      wh.rotation.x = Math.PI / 2; wh.position.set(sx, 0.32, sz); wh.rotation.y = (sx > 0 && sz > 0) ? 0.3 : 0; grp.add(wh);
    }
    grp.rotation.z = 0.05;
    shadow(grp); scene.add(grp);
  }

  // ---------- rochers ----------
  {
    const rockMat = new THREE.MeshStandardMaterial({ ...repeatTex(T.concrete, 1, 1), vertexColors: true, roughness: 0.92 });
    for (const r of map.rocks) {
      const g = new THREE.IcosahedronGeometry(1, 3);
      const R = Sim.rng(r.seed);
      const offs = [R() * 9, R() * 9, R() * 9];
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const n = 1 + Math.sin(x * 2.1 + offs[0]) * 0.12 + Math.sin(y * 3.3 + offs[1]) * 0.08 + Math.sin(z * 2.7 + offs[2]) * 0.1 + Math.sin((x + z) * 6.1) * 0.03;
        p.setXYZ(i, x * n, Math.max(-0.3, y * n), z * n);
      }
      g.computeVertexNormals();
      const nrm = g.attributes.normal, col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const up = Math.max(0, nrm.getY(i));
        const m = Math.pow(up, 2.5);
        col[i * 3] = 0.42 + (0.25 - 0.42) * m; col[i * 3 + 1] = 0.42 + (0.33 - 0.42) * m; col[i * 3 + 2] = 0.4 + (0.18 - 0.4) * m;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(g, rockMat);
      mesh.scale.set(r.r, r.h * 0.75, r.r * 0.9); mesh.position.set(r.x, r.h * 0.18, r.z); mesh.rotation.y = r.rot;
      shadow(mesh); scene.add(mesh);
    }
  }

  // ---------- arbres (instanciés) ----------
  {
    const all = map.trees.concat(map.outerTrees);
    for (let k = 0; k < 3; k++) {
      const list = all.filter((t) => t.kind === k);
      if (!list.length) continue;
      const inst = new THREE.InstancedMesh(treeGeometry(k, map.seed + k * 31), mats.bark, list.length);
      const o = new THREE.Object3D();
      list.forEach((t, i) => {
        const s = t.h / 8;
        o.position.set(t.x, -0.05, t.z); o.rotation.set(t.lean, t.rot, t.lean * 0.7);
        o.scale.set(t.r / 0.32 * 0.9, s, t.r / 0.32 * 0.9); o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
      });
      shadow(inst, true, true); scene.add(inst);
    }
  }

  // ---------- herbe et roseaux ----------
  const windUniform = { value: 0 };
  function windMat(tex, height, color) {
    const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1, color });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = windUniform;
      sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float hgt = clamp(position.y / ${height.toFixed(2)}, 0.0, 1.0);
        vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float w = sin(uWind * 1.3 + ip.x * 0.35 + ip.z * 0.21) * 0.6 + sin(uWind * 2.7 + ip.x * 1.1) * 0.25;
        transformed.x += w * hgt * hgt * ${(height * 0.22).toFixed(2)};
        transformed.z += w * hgt * hgt * ${(height * 0.12).toFixed(2)};`);
      // normales vers le haut : l'herbe ne s'éclaire pas comme une feuille plate
      sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
    };
    return m;
  }
  function tuftGeo(w, h) {
    const a = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0);
    const b = a.clone().rotateY(Math.PI / 3), c = a.clone().rotateY(-Math.PI / 3);
    return mergeGeometries([a, b, c]);
  }
  {
    const R = Sim.rng(map.seed + 9);
    const pts = [];
    const grid = map.grid;
    for (let i = 0; i < 14000 && pts.length < 9000; i++) {
      const x = (R() - 0.5) * (map.half * 2 + 30), z = (R() - 0.5) * (map.half * 2 + 30);
      const k = Sim.dist(x, z, 0, 0) >= 0 ? (function () { const ii = Math.floor((x - grid.o) / 0.8), jj = Math.floor((z - grid.o) / 0.8); return jj * grid.n + ii; })() : 0;
      const inside = Math.abs(x) < map.half && Math.abs(z) < map.half;
      if (inside && grid.cells[k] === 1) continue;
      const lb = Sim.toLocal({ x: map.building.x, z: map.building.z, cos: Math.cos(map.building.rot), sin: Math.sin(map.building.rot) }, x, z);
      if (Math.abs(lb.x) < 9.3 && Math.abs(lb.z) < 5.8) continue;
      if (map.puddles.some((p) => Sim.dist(p.x, p.z, x, z) < p.r * 0.8)) continue;
      pts.push({ x, z, s: 0.6 + R() * 0.9, r: R() * 6.28, c: R() });
    }
    const inst = new THREE.InstancedMesh(tuftGeo(0.7, 0.55), windMat(T.grass, 0.55, 0xb8b29a), pts.length);
    const o = new THREE.Object3D(), col = new THREE.Color();
    pts.forEach((p, i) => { o.position.set(p.x, -0.02, p.z); o.rotation.set(0, p.r, 0); o.scale.setScalar(p.s); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); col.setHSL(0.13 + p.c * 0.07, 0.3, 0.62 + p.c * 0.25); inst.setColorAt(i, col); });
    inst.receiveShadow = true;
    scene.add(inst);
    // roseaux
    const rp = [];
    for (const patch of map.reeds) {
      const n = Math.floor(patch.r * patch.r * 8);
      for (let i = 0; i < n; i++) {
        const a = R() * 6.28, d = Math.sqrt(R()) * patch.r;
        const x = patch.x + Math.cos(a) * d, z = patch.z + Math.sin(a) * d;
        const k = Math.floor((z - grid.o) / 0.8) * grid.n + Math.floor((x - grid.o) / 0.8);
        if (grid.cells[k] === 1) continue;
        rp.push({ x, z, s: 0.75 + R() * 0.55 * (1 - d / patch.r * 0.5), r: R() * 6.28 });
      }
    }
    if (rp.length) {
      const ri = new THREE.InstancedMesh(tuftGeo(0.9, 1.7), windMat(T.reed, 1.7, 0xd8c8a4), rp.length);
      rp.forEach((p, i) => { o.position.set(p.x, -0.05, p.z); o.rotation.set(0, p.r, 0); o.scale.set(p.s, p.s, p.s); o.updateMatrix(); ri.setMatrixAt(i, o.matrix); });
      ri.castShadow = true; ri.receiveShadow = true;
      scene.add(ri);
    }
  }
  W.wind = windUniform;

  // ---------- générateurs ----------
  const bulbOff = new THREE.MeshStandardMaterial({ color: 0x241c12, roughness: 0.3, emissive: 0x000000 });
  for (const gdef of map.gens) {
    const grp = new THREE.Group(); place(grp, gdef.x, 0, gdef.z, gdef.rot);
    const skid = new THREE.Mesh(boxUV(1.9, 0.14, 1.3, 1), mats.darkMetal); skid.position.y = 0.07; grp.add(skid);
    const body = new THREE.Group(); grp.add(body);
    const box = new THREE.Mesh(boxUV(1.5, 0.85, 1.0, 1), mats.metal); box.position.y = 0.58; body.add(box);
    const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 16), mats.rust); eng.rotation.z = Math.PI / 2; eng.position.set(0, 1.12, 0.12); body.add(eng);
    for (let i = 0; i < 6; i++) { const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 16), mats.darkMetal); fin.rotation.z = Math.PI / 2; fin.position.set(-0.35 + i * 0.14, 1.12, 0.12); body.add(fin); }
    const pistons = [];
    for (const sx of [-0.25, 0.25]) { const pi = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.4, 10), mats.darkMetal); pi.position.set(sx, 1.45, -0.25); body.add(pi); pistons.push(pi); }
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.9, 8), mats.rust); pipe.position.set(0.62, 1.3, -0.35); body.add(pipe);
    const panel = new THREE.Mesh(boxUV(0.9, 0.3, 0.04, 1), mats.darkMetal); panel.position.set(0, 0.75, 0.52); body.add(panel);
    const bulbs = [];
    for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), bulbOff.clone()); b.position.set(-0.3 + i * 0.2, 0.78, 0.55); body.add(b); bulbs.push(b); }
    // câble
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.75, 0.5, 0.2), new THREE.Vector3(-1.1, 0.05, 0.5), new THREE.Vector3(-1.6, 0.03, 1.2), new THREE.Vector3(-1.9, 0.03, 2.4)]);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.03, 6), mats.darkMetal); grp.add(cable);
    // lampadaire
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 3.2, 8), mats.wood); pole.position.set(-0.85, 1.6, -0.55); grp.add(pole);
    const arm = new THREE.Mesh(boxUV(0.7, 0.05, 0.05, 1), mats.darkMetal); arm.position.set(-0.55, 3.15, -0.55); grp.add(arm);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.18, 14, 1, true), mats.darkMetal); shade.position.set(-0.25, 3.05, -0.55); grp.add(shade);
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x302a20, emissive: 0x000000, roughness: 0.2 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), lampMat); lamp.position.set(-0.25, 2.97, -0.55); grp.add(lamp);
    const light = new Emitter(0xffc27a, 0, 16, 1.8); light.position.set(-0.25, 2.85, -0.55); grp.add(light);
    shadow(grp);
    cable.castShadow = false;
    scene.add(grp);
    for (const d of [...pistons, ...bulbs, lamp]) d.userData.dyn = true;
    W.gens.push({ grp, body, pistons, bulbs, lamp, lampMat, light, phase: Math.random() * 6, last: 0, shake: 0 });
  }

  // ---------- crochets ----------
  const auraMat = (c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  for (const h of map.hooks) {
    const grp = new THREE.Group(); place(grp, h.x, 0, h.z, h.rot);
    const parts = [];
    const post = new THREE.Mesh(jitter(new THREE.CylinderGeometry(0.1, 0.14, 3.0, 8, 4), 0.03, h.id + 3), mats.log); post.position.y = 1.5; parts.push(post);
    const bar = new THREE.Mesh(boxUV(0.12, 0.12, 0.8, 1), mats.wood); bar.position.set(0, 2.85, 0.32); parts.push(bar);
    const strut = new THREE.Mesh(boxUV(0.07, 0.6, 0.07, 1), mats.wood); strut.position.set(0, 2.55, 0.2); strut.rotation.x = 0.75; parts.push(strut);
    for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.009, 5, 10), mats.darkMetal); l.position.set(0, 2.74 - i * 0.07, 0.62); l.rotation.y = i % 2 ? Math.PI / 2 : 0; parts.push(l); }
    const hk = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 20, Math.PI * 1.4), mats.rust); hk.position.set(0, 2.28, 0.62); hk.rotation.set(0, Math.PI / 2, Math.PI * 0.85); parts.push(hk);
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 6), mats.rust); shank.position.set(0, 2.42, 0.62); parts.push(shank);
    // racines / sol remué autour
    const mound = new THREE.Mesh(new THREE.CircleGeometry(0.8, 16).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x120e0a, roughness: 1 })); mound.position.y = 0.012; parts.push(mound);
    for (const p of parts) grp.add(p);
    shadow(grp);
    const aura = new THREE.Group();
    const am = auraMat(0xc0302a);
    for (const p of [post, bar, hk]) { const a = new THREE.Mesh(p.geometry, am); a.position.copy(p.position); a.rotation.copy(p.rotation); a.scale.setScalar(1.15); a.renderOrder = 990; aura.add(a); }
    aura.userData.dyn = true; grp.add(aura);
    scene.add(grp);
    W.hooks.push({ grp, aura, am });
  }

  // ---------- palettes ----------
  function palletMesh() {
    const g = new THREE.Group();
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(boxUV(1.7, 0.13, 0.03, 1), mats.wood); s.position.set(0, 0.12 + i * 0.25, 0); s.rotation.z = (i - 2) * 0.01; g.add(s); }
    for (const x of [-0.75, 0, 0.75]) { const r = new THREE.Mesh(boxUV(0.1, 1.24, 0.08, 1), mats.wood); r.position.set(x, 0.62, -0.05); g.add(r); }
    return shadow(g);
  }
  const tmp = new THREE.Object3D();
  for (const pl of map.pallets) {
    const mesh = palletMesh();
    // debout contre l'extrémité de l'ouverture
    const up = Sim.toWorld(pl.x, pl.z, pl.rot, pl.hw + 0.06, pl.side * 0.08);
    tmp.position.set(up.x, 0, up.z); tmp.rotation.set(0, pl.rot + Math.PI / 2, 0); tmp.rotateX(-0.12 * pl.side); tmp.updateMatrix();
    const upPose = { p: tmp.position.clone(), q: tmp.quaternion.clone() };
    const dn = Sim.toWorld(pl.x, pl.z, pl.rot, 0, pl.side * 0.42);
    tmp.position.set(dn.x, 0, dn.z); tmp.rotation.set(0, pl.rot, 0); tmp.rotateX(-1.05 * pl.side); tmp.updateMatrix();
    const downPose = { p: tmp.position.clone(), q: tmp.quaternion.clone() };
    mesh.position.copy(upPose.p); mesh.quaternion.copy(upPose.q);
    scene.add(mesh);
    // éclats pour l'état cassé
    const bits = new THREE.Group();
    const R = Sim.rng(pl.id * 7 + 1);
    for (let i = 0; i < 7; i++) { const s = new THREE.Mesh(boxUV(0.3 + R() * 0.5, 0.03, 0.12, 1), mats.wood); const p = Sim.toWorld(pl.x, pl.z, pl.rot, (R() - 0.5) * 2, (R() - 0.5) * 1.4); s.position.set(p.x, 0.03, p.z); s.rotation.set(0, R() * 6, (R() - 0.5) * 0.3); bits.add(s); }
    bits.visible = false; scene.add(bits);
    mesh.userData.dyn = true; bits.userData.dyn = true;
    W.pallets.push({ mesh, upPose, downPose, bits, u: 0, state: 'up' });
  }

  // ---------- portes de sortie ----------
  for (const gt of map.gates) {
    const grp = new THREE.Group(); place(grp, gt.x, 0, gt.z, gt.rot);
    for (const s of [-1, 1]) { const pil = new THREE.Mesh(boxUV(0.9, 4.4, 1.1, 1), mats.concrete); pil.position.set(s * (gt.w / 2 + 0.45), 2.2, 0); grp.add(pil); }
    const beam = new THREE.Mesh(boxUV(gt.w + 1.8, 0.8, 1.1, 1), mats.concrete); beam.position.set(0, 4.0, 0); grp.add(beam);
    const door = new THREE.Group();
    const plate = new THREE.Mesh(boxUV(gt.w, 3.6, 0.12, 1.2), mats.metal); plate.position.y = 1.8; door.add(plate);
    for (let i = 0; i < 4; i++) { const rib = new THREE.Mesh(boxUV(gt.w, 0.1, 0.18, 1), mats.darkMetal); rib.position.set(0, 0.4 + i * 0.95, 0); door.add(rib); }
    grp.add(door);
    // lumière d'alarme au-dessus
    const sirenMat = new THREE.MeshStandardMaterial({ color: 0x2a0b08, emissive: 0x000000 });
    const siren = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.22, 12), sirenMat); siren.position.set(gt.w / 2 + 0.45, 4.55, 0); grp.add(siren);
    const sirenLight = new Emitter(0xff3a20, 0, 14, 1.6); sirenLight.position.set(gt.w / 2 + 0.45, 4.3, -0.8); grp.add(sirenLight);
    // lumière blanche au bout du couloir
    const exitLight = new Emitter(0xdde8ff, 0, 18, 1.4);
    exitLight.position.set(0, 2.2, 6.5 * (gt.nz !== 0 ? gt.nz : gt.nx) * (gt.nz !== 0 ? 1 : -1));
    grp.add(exitLight);
    const ground2 = new THREE.Mesh(boxUV(gt.w + 0.6, 0.05, 8, 1.4), mats.concrete);
    ground2.position.set(0, 0.0, 3.5 * (gt.nz !== 0 ? gt.nz : -gt.nx)); grp.add(ground2);
    shadow(grp);
    scene.add(grp);
    // boîtier du levier
    const lv = new THREE.Group(); place(lv, gt.lever.x, 0, gt.lever.z, gt.rot);
    const lbox = new THREE.Mesh(boxUV(0.5, 0.7, 0.35, 1), mats.metal); lbox.position.y = 1.0; lv.add(lbox);
    const post = new THREE.Mesh(boxUV(0.12, 0.7, 0.12, 1), mats.darkMetal); post.position.y = 0.35; lv.add(post);
    const handle = new THREE.Mesh(boxUV(0.05, 0.35, 0.05, 1), mats.darkMetal); handle.position.set(0.15, 1.2, -0.22); handle.rotation.x = -0.4; lv.add(handle);
    const leds = [];
    for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshStandardMaterial({ color: 0x220a08, emissive: 0x000000 })); l.position.set(-0.15 + i * 0.15, 1.42, -0.12); lv.add(l); leds.push(l); }
    shadow(lv); scene.add(lv);
    door.userData.dyn = true; siren.userData.dyn = true; handle.userData.dyn = true; for (const l of leds) l.userData.dyn = true;
    W.gates.push({ grp, door, siren, sirenMat, sirenLight, exitLight, handle, leds, def: gt, openU: 0 });
  }

  bakeStatic(scene);
  for (const pl of W.pallets) mergeChildren(pl.mesh);
  for (const gt of W.gates) mergeChildren(gt.door);

  // ---------- brume : nappes ----------
  const fogSheets = [];
  const FOGN = 40;
  const fogInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.45), new THREE.MeshBasicMaterial({ map: T.fog, color: 0x93a6a6, transparent: true, opacity: 0.13, depthWrite: false }), FOGN);
  fogInst.frustumCulled = false;
  {
    const R = Sim.rng(map.seed + 17);
    for (let i = 0; i < FOGN; i++) {
      const sz = 8 + R() * 10;
      fogSheets.push({ x: (R() - 0.5) * map.half * 2.2, y: sz * 0.12 + R() * 0.4, z: (R() - 0.5) * map.half * 2.2, s: sz, vx: (R() - 0.5) * 0.25, vz: (R() - 0.5) * 0.25 });
    }
  }
  scene.add(fogInst);
  // ---------- poussière / spores ----------
  const dustN = 900;
  const dustGeo = new THREE.BufferGeometry();
  {
    const p = new Float32Array(dustN * 3), s = new Float32Array(dustN);
    for (let i = 0; i < dustN; i++) { p[i * 3] = (Math.random() - 0.5) * 36; p[i * 3 + 1] = Math.random() * 6; p[i * 3 + 2] = (Math.random() - 0.5) * 36; s[i] = Math.random(); }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    dustGeo.setAttribute('seed', new THREE.BufferAttribute(s, 1));
  }
  const dustMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() } },
    vertexShader: `attribute float seed; uniform float uTime; uniform vec3 uCam; varying float vA;
      void main(){
        vec3 p = position;
        p.x += sin(uTime * 0.3 + seed * 40.0) * 0.6 + uTime * 0.15;
        p.y += sin(uTime * 0.2 + seed * 13.0) * 0.4 - uTime * 0.05 * (0.3 + seed);
        p.z += cos(uTime * 0.25 + seed * 21.0) * 0.6;
        vec3 rel = mod(p - uCam + vec3(18.0, 0.0, 18.0), vec3(36.0, 6.0, 36.0)) - vec3(18.0, 0.0, 18.0);
        vec3 wp = uCam + rel; wp.y = rel.y + 0.1;
        vec4 mv = modelViewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.6 + seed * 1.2) * 22.0 / -mv.z;
        vA = smoothstep(26.0, 3.0, -mv.z) * smoothstep(0.6, 2.0, -mv.z) * (0.15 + seed * 0.35);
      }`,
    fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.8, 0.72), vA * smoothstep(0.5, 0.0, d)); }',
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  // ---------- traces (vues par le tueur) ----------
  const MAXM = 90;
  const marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.scratch, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), MAXM);
  marks.count = 0; marks.frustumCulled = false; marks.renderOrder = 5;
  for (let i = 0; i < MAXM; i++) marks.setColorAt(i, new THREE.Color(0, 0, 0));
  scene.add(marks);

  // ---------- réserve de lumières ----------
  const POOL = 4;
  const pool = [];
  for (let i = 0; i < POOL; i++) { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); pool.push(l); }
  const emitters = [];
  scene.traverse((o) => { if (o.isEmitter) emitters.push(o); });
  const ep = new THREE.Vector3();
  function assignLights(camPos) {
    const live = [];
    for (const e of emitters) {
      if (e.intensity < 0.05) continue;
      e.getWorldPosition(ep);
      live.push({ e, x: ep.x, y: ep.y, z: ep.z, d: ep.distanceToSquared(camPos) });
    }
    live.sort((a, b) => a.d - b.d);
    for (let i = 0; i < POOL; i++) {
      const l = pool[i], s = live[i];
      if (!s) { l.intensity = 0; continue; }
      l.position.set(s.x, s.y, s.z); l.color.copy(s.e.color); l.intensity = s.e.intensity; l.distance = s.e.distance; l.decay = s.e.decay;
    }
  }

  // ---------- mise à jour ----------
  const v3 = new THREE.Vector3();
  const lerpQ = new THREE.Quaternion();
  W.update = function (dt, view, camera, local) {
    W.time += dt;
    const t = W.time;
    windUniform.value = t;
    skyMat.uniforms.uTime.value = t;
    dustMat.uniforms.uTime.value = t;
    dustMat.uniforms.uCam.value.copy(camera.position);
    // ombre qui suit la caméra (calée sur les texels pour éviter le scintillement)
    const fx = Math.round(camera.position.x / 0.5) * 0.5, fz = Math.round(camera.position.z / 0.5) * 0.5;
    sun.target.position.set(fx, 0, fz);
    sun.position.set(fx + moonDir.x * 70, moonDir.y * 70, fz + moonDir.z * 70);
    fogSheets.forEach((f, i) => {
      f.x += f.vx * dt; f.z += f.vz * dt;
      if (Math.abs(f.x) > map.half * 1.15) f.vx *= -1;
      if (Math.abs(f.z) > map.half * 1.15) f.vz *= -1;
      tmp.position.set(f.x, f.y, f.z);
      tmp.rotation.set(0, Math.atan2(camera.position.x - f.x, camera.position.z - f.z), 0);
      tmp.scale.set(f.s, f.s, 1); tmp.updateMatrix();
      fogInst.setMatrixAt(i, tmp.matrix);
    });
    fogInst.instanceMatrix.needsUpdate = true;
    if (!view) { assignLights(camera.position); return; }
    const m = view.map;
    // générateurs
    m.gens.forEach((g, i) => {
      const o = W.gens[i];
      const working = g.progress > o.last + 1e-5 && !g.done;
      o.last = g.progress;
      o.shake = working ? Math.min(1, o.shake + dt * 4) : Math.max(0, o.shake - dt * 2);
      const on = g.done ? 1 : o.shake;
      o.phase += dt * (8 + on * 14);
      o.pistons.forEach((p, k) => { p.position.y = 1.45 + Math.max(0, Math.sin(o.phase + k * Math.PI)) * 0.1 * on; });
      o.bulbs.forEach((b, k) => {
        const lit = g.done || g.progress > (k + 1) / 5;
        const blink = g.regress ? (Math.sin(t * 8) > 0 ? 1 : 0.2) : 1;
        b.material.emissive.setHex(lit ? (g.regress ? 0xff5a20 : 0xffb050) : 0x000000);
        b.material.emissiveIntensity = lit ? 2.5 * blink : 0;
      });
      const blow = t - (o.blowSeen || -99);
      if (g.blowT > (o.blowT || -99)) { o.blowT = g.blowT; o.blowSeen = t; }
      const flash = blow < 1.2 ? (1 - blow / 1.2) : 0;
      o.lampMat.emissive.setHex(g.done ? 0xffd090 : flash > 0 ? 0xffa040 : 0x000000);
      o.lampMat.emissiveIntensity = g.done ? 4 : flash * 6;
      o.light.intensity = g.done ? 14 + Math.sin(t * 23 + i) * 0.6 : flash * 10;
    });
    // palettes
    m.pallets.forEach((pl, i) => {
      const o = W.pallets[i];
      const target = pl.state === 'up' ? 0 : 1;
      o.u += Math.sign(target - o.u) * Math.min(Math.abs(target - o.u), dt / 0.28);
      o.mesh.visible = pl.state !== 'broken';
      o.bits.visible = pl.state === 'broken';
      const e = o.u * o.u;
      o.mesh.position.lerpVectors(o.upPose.p, o.downPose.p, e);
      lerpQ.slerpQuaternions(o.upPose.q, o.downPose.q, e);
      o.mesh.quaternion.copy(lerpQ);
    });
    // portes
    m.gates.forEach((gt, i) => {
      const o = W.gates[i];
      o.openU += ((gt.open ? 1 : 0) - o.openU) * Math.min(1, dt * 0.9);
      o.door.position.y = o.openU * 3.4;
      const pw = view.gatesPowered;
      const blink = pw && !gt.open ? (Math.sin(t * 6) > 0 ? 1 : 0) : 0;
      o.sirenMat.emissive.setHex(blink ? 0xff2a10 : 0); o.sirenMat.emissiveIntensity = 3;
      o.sirenLight.intensity = blink * 9;
      o.exitLight.intensity = o.openU * 22;
      o.leds.forEach((l, k) => { const on = gt.progress > (k + 1) / 3.2 || gt.open; l.material.emissive.setHex(on ? 0x60ff7a : pw ? 0xff2a10 : 0); l.material.emissiveIntensity = on ? 3 : pw ? 1.5 : 0; });
      o.handle.rotation.x = -0.4 + gt.progress * 0.9;
    });
    // aura des crochets pour le tueur qui porte quelqu'un
    const carrying = local && local.role === 'killer' && local.carry != null;
    m.hooks.forEach((h, i) => { const o = W.hooks[i]; o.am.opacity = carrying && h.occ === null ? 0.35 + Math.sin(t * 4) * 0.1 : 0; o.aura.visible = o.am.opacity > 0; });
    // traces
    if (local && local.role === 'killer' && view.marks) {
      const list = view.marks.slice(-MAXM);
      marks.count = list.length;
      const col = new THREE.Color();
      list.forEach((mk, i) => {
        tmp.position.set(mk.x, 0.04, mk.z); tmp.rotation.set(0, mk.r, 0); tmp.scale.setScalar(1); tmp.updateMatrix();
        marks.setMatrixAt(i, tmp.matrix);
        const age = Math.max(0, view.t - mk.t), a = Math.max(0, 1 - age / 8);
        col.setRGB(0.85 * a, 0.08 * a, 0.05 * a); marks.setColorAt(i, col);
      });
      marks.instanceMatrix.needsUpdate = true; if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
    } else marks.count = 0;
    assignLights(camera.position);
  };

  W.dispose = function () {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((mt) => mt.dispose());
    });
  };
  return W;
}

export function setEnvironment(renderer, W) {
  // reflets doux tirés d'un ciel simplifié
  const pm = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  const s = new THREE.Mesh(new THREE.SphereGeometry(10, 16, 8), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: 0x22303a }));
  env.add(s);
  const m = new THREE.Mesh(new THREE.SphereGeometry(1.2, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 5.5) }));
  m.position.copy(W.moonDir).multiplyScalar(8);
  env.add(m);
  const rt = pm.fromScene(env, 0.04);
  W.scene.environment = rt.texture;
  W.scene.environmentIntensity = 0.5;
  pm.dispose();
}
