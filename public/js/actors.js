// Personnages : squelette procédural, vêtements, animations.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeChildren } from './world.js';

const LOOKS = [
  { // Inès : combinaison de mécano, bandana, chignon
    skin: 0xb5876a, top: 0x5a5638, bottom: 0x5a5638, shoes: 0x2a2118, hair: 0x1a120d, sleeves: 'rolled', hairStyle: 'bun', extra: ['bandana', 'belt'],
  },
  { // Théo : sweat moutarde, jean, sac à dos
    skin: 0xd8b39a, top: 0x8c7428, bottom: 0x2b3a4f, shoes: 0xb7b2a6, hair: 0x3b281a, sleeves: 'long', hairStyle: 'messy', extra: ['hood', 'backpack'],
  },
  { // Odile : blouse sarcelle, gilet gris, lunettes
    skin: 0xdcb59d, top: 0x6a6762, bottom: 0x2e5b5c, shoes: 0xcfcac0, hair: 0x9b9890, sleeves: 'long', hairStyle: 'bob', extra: ['glasses', 'scrubs'],
  },
  { // Samir : blouson de cuir, casquette, appareil photo
    skin: 0x96694b, top: 0x4a2e1f, bottom: 0x24262b, shoes: 0x1c1511, hair: 0x15100c, sleeves: 'long', hairStyle: 'cap', extra: ['beard', 'camera'], leather: true,
  },
];

function seg(rTop, rBot, len, mat, segs = 10) {
  const c = new THREE.CylinderGeometry(rTop, rBot, len, segs, 1);
  c.translate(0, -len / 2, 0);
  const s = new THREE.SphereGeometry(rBot, segs, 6);
  s.translate(0, -len, 0);
  const s2 = new THREE.SphereGeometry(rTop, segs, 6);
  const g = mergeGeometries([c.toNonIndexed(), s.toNonIndexed(), s2.toNonIndexed()]);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; }
const G = () => new THREE.Group();

function buildRig(o) {
  // o : dimensions + matériaux { top, bottom, skin, shoes, sleeve, fore }
  const s = o.scale || 1;
  const root = G();
  const body = G(); body.scale.setScalar(s); root.add(body);
  const hips = G(); hips.position.y = 0.93; body.add(hips);
  const pelvis = mesh(new THREE.SphereGeometry(1, 14, 10), o.bottom); pelvis.scale.set(0.165 * o.wide, 0.12, 0.11); pelvis.position.y = 0.0; hips.add(pelvis);
  const torso = G(); hips.add(torso);
  const chestG = new THREE.CylinderGeometry(0.19 * o.wide, 0.15 * o.wide, 0.44, 14, 2);
  chestG.translate(0, 0.25, 0);
  const chest = mesh(chestG, o.top); chest.scale.z = 0.62 * o.deep; torso.add(chest);
  const shoulderBall = mesh(new THREE.SphereGeometry(0.19 * o.wide, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), o.top); shoulderBall.position.y = 0.47; shoulderBall.scale.set(1, 0.42, 0.62 * o.deep); torso.add(shoulderBall);
  const neck = G(); neck.position.y = 0.52; torso.add(neck);
  neck.add(mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.1, 10), o.skin, 0, 0.03, 0));
  const head = G(); head.position.y = 0.08; neck.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.105, 18, 14), o.headMat || o.skin); skull.scale.set(0.95, 1.15, 1.05); skull.position.y = 0.11; head.add(skull);
  const mkArm = (side) => {
    const sh = G(); sh.position.set(side * 0.2 * o.wide, 0.46, 0); torso.add(sh);
    const ua = seg(0.058, 0.046, 0.27, o.sleeve); sh.add(ua);
    const el = G(); el.position.y = -0.285; sh.add(el);
    const fa = seg(0.046, 0.036, 0.24, o.fore); el.add(fa);
    const hand = G(); hand.position.y = -0.265; el.add(hand);
    const hm = mesh(new THREE.SphereGeometry(0.045, 10, 8), o.hands || o.skin); hm.scale.set(0.8, 1.25, 1.0); hm.position.y = -0.035; hand.add(hm);
    return { sh, el, hand };
  };
  const mkLeg = (side) => {
    const hp = G(); hp.position.set(side * 0.09 * o.wide, -0.03, 0); hips.add(hp);
    hp.add(seg(0.082, 0.062, 0.42, o.bottom));
    const kn = G(); kn.position.y = -0.43; hp.add(kn);
    kn.add(seg(0.062, 0.046, 0.4, o.bottom));
    const ft = mesh(new THREE.BoxGeometry(0.095, 0.075, 0.24), o.shoes); ft.position.set(0, -0.44, 0.055); kn.add(ft);
    return { hp, kn };
  };
  const L = mkArm(1), Rr = mkArm(-1), LL = mkLeg(1), RL = mkLeg(-1);
  return { root, body, hips, torso, chest, neck, head, skull, armL: L, armR: Rr, legL: LL, legR: RL, scale: s };
}

function fabric(T, color, rough = 0.88, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, map: T.fabric.map, normalMap: T.fabric.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: rough, ...extra });
}

export function createSurvivor(idx, T) {
  const L = LOOKS[idx % LOOKS.length];
  const skin = new THREE.MeshStandardMaterial({ color: L.skin, map: T.skin.map, roughness: 0.62 });
  const top = fabric(T, L.top, L.leather ? 0.5 : 0.88, L.leather ? { metalness: 0.08 } : {});
  const bottom = fabric(T, L.bottom);
  const shoes = new THREE.MeshStandardMaterial({ color: L.shoes, roughness: 0.75 });
  const hairM = new THREE.MeshStandardMaterial({ color: L.hair, roughness: 0.7 });
  const rig = buildRig({ wide: idx === 1 ? 1.0 : idx === 2 ? 0.96 : idx === 3 ? 1.06 : 0.98, deep: 1, top, bottom, skin, shoes, sleeve: top, fore: L.sleeves === 'rolled' ? skin : top, hands: skin });
  if (L.extra.includes('scrubs')) { rig.chest.material = top; }
  const H = rig.head;
  // visage : yeux, sourcils, nez
  const eyeM = new THREE.MeshStandardMaterial({ color: 0x0c0a09, roughness: 0.3 });
  for (const s of [-1, 1]) {
    H.add(mesh(new THREE.SphereGeometry(0.013, 8, 6), eyeM, s * 0.036, 0.125, 0.098));
    const brow = mesh(new THREE.BoxGeometry(0.035, 0.007, 0.01), hairM, s * 0.037, 0.148, 0.1); brow.rotation.z = s * -0.12; H.add(brow);
  }
  H.add(mesh(new THREE.ConeGeometry(0.013, 0.035, 6), skin, 0, 0.1, 0.112)).rotation.x = Math.PI / 2;
  // coiffures
  if (L.hairStyle === 'bun') {
    const cap = mesh(new THREE.SphereGeometry(0.112, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM, 0, 0.125, -0.005); cap.scale.set(0.98, 1.12, 1.08); H.add(cap);
    H.add(mesh(new THREE.SphereGeometry(0.055, 12, 8), hairM, 0, 0.2, -0.1));
  } else if (L.hairStyle === 'messy') {
    const cap = mesh(new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hairM, 0, 0.13, -0.01); cap.scale.set(1, 1.15, 1.1); H.add(cap);
    for (let i = 0; i < 7; i++) { const t = mesh(new THREE.ConeGeometry(0.03, 0.08, 5), hairM, Math.sin(i * 2.1) * 0.06, 0.23, 0.02 + Math.cos(i * 1.7) * 0.06); t.rotation.set(Math.cos(i) * 0.8, 0, Math.sin(i * 1.3) * 0.8); H.add(t); }
  } else if (L.hairStyle === 'bob') {
    const cap = mesh(new THREE.SphereGeometry(0.12, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairM, 0, 0.12, -0.012); cap.scale.set(1.04, 1.12, 1.1); H.add(cap);
    const back = mesh(new THREE.CylinderGeometry(0.12, 0.125, 0.1, 16, 1, true, Math.PI * 0.6, Math.PI * 1.8), hairM, 0, 0.07, -0.01); back.material = hairM; back.material.side = THREE.DoubleSide; H.add(back);
  } else if (L.hairStyle === 'cap') {
    const capM = fabric(T, 0x3a4130);
    const cap = mesh(new THREE.SphereGeometry(0.117, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48), capM, 0, 0.14, 0); cap.scale.set(1, 1, 1.08); H.add(cap);
    const brim = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.012, 16, 1, false, -Math.PI / 2, Math.PI), capM, 0, 0.15, 0.1); brim.scale.z = 1.3; H.add(brim);
  }
  if (L.extra.includes('beard')) { const b = mesh(new THREE.SphereGeometry(0.1, 14, 8, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45), hairM, 0, 0.11, 0.012); b.scale.set(0.92, 1.1, 1.05); H.add(b); }
  if (L.extra.includes('glasses')) {
    const gm = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.3, metalness: 0.5 });
    for (const s of [-1, 1]) { const r = mesh(new THREE.TorusGeometry(0.022, 0.004, 6, 14), gm, s * 0.037, 0.125, 0.108); H.add(r); }
    H.add(mesh(new THREE.BoxGeometry(0.02, 0.004, 0.004), gm, 0, 0.127, 0.11));
  }
  if (L.extra.includes('bandana')) {
    const bm = fabric(T, 0x7a2b20);
    const b = mesh(new THREE.TorusGeometry(0.07, 0.025, 8, 16), bm, 0, 0.03, 0.005); b.rotation.x = Math.PI / 2; rig.neck.add(b);
  }
  if (L.extra.includes('belt')) {
    const bm = new THREE.MeshStandardMaterial({ color: 0x2b1d12, roughness: 0.6 });
    const b = mesh(new THREE.TorusGeometry(0.155, 0.025, 6, 20), bm, 0, 0.04, 0); b.rotation.x = Math.PI / 2; b.scale.y = 0.72; rig.hips.add(b);
    rig.hips.add(mesh(new THREE.BoxGeometry(0.07, 0.1, 0.05), bm, 0.15, -0.02, 0.06));
  }
  if (L.extra.includes('hood')) { const h = mesh(new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), top, 0, 0.48, -0.08); h.scale.set(1.1, 0.6, 0.8); h.rotation.x = -0.5; rig.torso.add(h); }
  if (L.extra.includes('backpack')) {
    const bp = fabric(T, 0x2f3a2b);
    rig.torso.add(mesh(new THREE.BoxGeometry(0.3, 0.36, 0.14), bp, 0, 0.26, -0.15));
    rig.torso.add(mesh(new THREE.BoxGeometry(0.22, 0.14, 0.06), bp, 0, 0.14, -0.24));
  }
  if (L.extra.includes('camera')) {
    const cm = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.35, metalness: 0.4 });
    rig.torso.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.06), cm, 0.02, 0.2, 0.13));
    const lens = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 12), cm, 0.02, 0.2, 0.18); lens.rotation.x = Math.PI / 2; rig.torso.add(lens);
    const strap = mesh(new THREE.TorusGeometry(0.17, 0.008, 4, 24, Math.PI), cm, 0.02, 0.28, 0.05); strap.rotation.set(0.3, 0, Math.PI); rig.torso.add(strap);
  }
  return makeActor(rig, 'survivor');
}

export function createKiller(T) {
  const coat = new THREE.MeshStandardMaterial({ color: 0x23251f, map: T.fabric.map, normalMap: T.fabric.normalMap, roughness: 0.42, metalness: 0.05 });
  const pants = fabric(T, 0x241f19);
  const boots = new THREE.MeshStandardMaterial({ color: 0x17120d, roughness: 0.6 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x2a2017, roughness: 0.7 });
  const sack = new THREE.MeshStandardMaterial({ map: T.burlap.map, normalMap: T.burlap.normalMap, roughness: 1, color: 0x9a8a72 });
  const rig = buildRig({ scale: 1.26, wide: 1.28, deep: 1.15, top: coat, bottom: pants, skin: glove, shoes: boots, sleeve: coat, fore: coat, hands: glove, headMat: sack });
  // tête en sac : plis, cordon, trous
  const sk = rig.skull;
  {
    const g = new THREE.SphereGeometry(0.105, 22, 16), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 + Math.sin(x * 70 + y * 30) * 0.03 + Math.sin(z * 55) * 0.025 + (y > 0.08 ? (y - 0.08) * 1.5 : 0);
      p.setXYZ(i, x * k, y * k + (y > 0.06 ? Math.sin(x * 40) * 0.01 : 0), z * k);
    }
    g.computeVertexNormals();
    sk.geometry.dispose(); sk.geometry = g;
    sk.scale.set(1.08, 1.25, 1.1);
  }
  const holeM = new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 1, emissive: 0x2a0602, emissiveIntensity: 1 });
  for (const s of [-1, 1]) { const e = mesh(new THREE.SphereGeometry(0.02, 8, 6), holeM, s * 0.04, 0.13, 0.105); e.scale.set(1.3, 0.8, 0.5); rig.head.add(e); }
  const stitchM = new THREE.MeshStandardMaterial({ color: 0x1a120b, roughness: 1 });
  for (let i = 0; i < 6; i++) { const st = mesh(new THREE.BoxGeometry(0.004, 0.022, 0.006), stitchM, -0.04 + i * 0.016, 0.075, 0.112); rig.head.add(st); }
  rig.head.add(mesh(new THREE.BoxGeometry(0.09, 0.003, 0.004), stitchM, 0, 0.075, 0.113));
  const rope = mesh(new THREE.TorusGeometry(0.065, 0.014, 6, 16), new THREE.MeshStandardMaterial({ color: 0x4a3a24, roughness: 1 }), 0, 0.02, 0); rope.rotation.x = Math.PI / 2; rig.head.add(rope);
  // pans du manteau, accrochés au bassin
  {
    const g = new THREE.CylinderGeometry(0.2, 0.36, 0.85, 20, 6, true, 0.45, Math.PI * 2 - 0.9);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < -0.3) { const a = Math.atan2(p.getX(i), p.getZ(i)); p.setY(i, y + Math.abs(Math.sin(a * 5)) * 0.08 + Math.sin(a * 13) * 0.03); }
    }
    g.translate(0, -0.38, 0);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, coat); m.material = coat.clone(); m.material.side = THREE.DoubleSide; m.castShadow = true; m.position.y = 0.05;
    rig.hips.add(m); rig.skirt = m;
  }
  // col relevé
  const collar = mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.14, 14, 1, true), coat, 0, 0.5, -0.01); collar.material = coat.clone(); collar.material.side = THREE.DoubleSide; rig.torso.add(collar);
  // louchet (bêche à tourbe) dans la main droite
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 0.8, map: T.bark.map });
  const iron = new THREE.MeshStandardMaterial({ color: 0x5a524a, roughness: 0.45, metalness: 0.8, map: T.metal.map });
  const spade = G();
  const handle = mesh(new THREE.CylinderGeometry(0.018, 0.022, 1.3, 8), wood, 0, -0.45, 0); spade.add(handle);
  const grip = mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.14, 8), wood, 0, 0.2, 0); grip.rotation.z = Math.PI / 2; spade.add(grip);
  const blade = mesh(new THREE.BoxGeometry(0.13, 0.42, 0.012), iron, 0, -1.28, 0); spade.add(blade);
  const wing = mesh(new THREE.BoxGeometry(0.012, 0.32, 0.07), iron, 0.065, -1.25, 0.03); spade.add(wing);
  const stain = mesh(new THREE.BoxGeometry(0.135, 0.18, 0.014), new THREE.MeshStandardMaterial({ color: 0x2a0806, roughness: 0.3 }), 0, -1.4, 0); spade.add(stain);
  spade.position.set(0, -0.05, 0.02);
  spade.rotation.x = -0.25;
  rig.armR.hand.add(spade);
  rig.spade = spade;
  // lanterne à la ceinture
  const lantern = G(); lantern.position.set(0.24, -0.08, 0.06); rig.hips.add(lantern);
  const frameM = new THREE.MeshStandardMaterial({ color: 0x1b1a17, roughness: 0.5, metalness: 0.7 });
  lantern.add(mesh(new THREE.BoxGeometry(0.11, 0.015, 0.11), frameM, 0, 0.07, 0));
  lantern.add(mesh(new THREE.BoxGeometry(0.11, 0.015, 0.11), frameM, 0, -0.08, 0));
  const glass = mesh(new THREE.BoxGeometry(0.09, 0.14, 0.09), new THREE.MeshStandardMaterial({ color: 0x3a2008, emissive: 0xff8a2a, emissiveIntensity: 2.4, roughness: 0.2 }), 0, 0, 0);
  glass.castShadow = false; lantern.add(glass);
  const lanternLight = new THREE.PointLight(0xff9a48, 5, 9, 1.7); lanternLight.position.set(0, 0, 0.1); lantern.add(lanternLight);
  // tache rouge
  const stainLight = new THREE.SpotLight(0xff2412, 26, 15, 0.42, 0.6, 1.4);
  stainLight.position.set(0, 0.15, 0.1); rig.head.add(stainLight);
  const tgt = new THREE.Object3D(); tgt.position.set(0, -2.2, 6); rig.head.add(tgt); stainLight.target = tgt;
  rig.lantern = { light: lanternLight, glass };
  rig.stain = stainLight;
  return makeActor(rig, 'killer');
}

// ---------- vue à la première personne du tueur ----------
export function createViewModel(T) {
  const grp = G();
  const coat = new THREE.MeshStandardMaterial({ color: 0x23251f, map: T.fabric.map, roughness: 0.45 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x2a2017, roughness: 0.7 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 0.8, map: T.bark.map });
  const iron = new THREE.MeshStandardMaterial({ color: 0x5f574e, roughness: 0.4, metalness: 0.85, map: T.metal.map });
  const arm = G(); grp.add(arm);
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.5, 10), coat); fore.rotation.x = Math.PI / 2; fore.position.set(0, 0, 0.25); arm.add(fore);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), glove); hand.scale.set(1, 0.9, 1.3); arm.add(hand);
  const sp = G(); arm.add(sp);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 1.4, 8), wood); handle.position.y = 0.35; sp.add(handle);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.45, 0.014), iron); blade.position.y = 1.25; sp.add(blade);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.34, 0.08), iron); wing.position.set(0.075, 1.22, 0.035); sp.add(wing);
  const blood = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.2, 0.016), new THREE.MeshStandardMaterial({ color: 0x2c0705, roughness: 0.25 })); blood.position.y = 1.38; sp.add(blood);
  sp.rotation.x = -0.75; sp.rotation.z = -0.35;
  grp.position.set(0.44, -0.5, -0.55);
  grp.traverse((c) => { if (c.isMesh) { c.castShadow = false; c.material.fog = false; } });
  const vm = { grp, arm, swing: 0, bob: 0 };
  vm.update = (dt, st) => {
    vm.bob += dt * st.spd * 2.2;
    const b = Math.sin(vm.bob) * 0.012 * Math.min(1, st.spd / 3), b2 = Math.abs(Math.cos(vm.bob)) * 0.01 * Math.min(1, st.spd / 3);
    let rx = 0, ry = 0, rz = 0, px = 0, py = 0, pz = 0;
    if (st.atk != null) {
      const t = st.atk;
      if (t < 0.12) { const u = t / 0.12; rx = 0.9 * u; ry = -0.3 * u; py = 0.15 * u; px = 0.1 * u; }
      else { const u = Math.min(1, (t - 0.12) / 0.3); rx = 0.9 - 2.4 * u; ry = -0.3 + 0.9 * u; py = 0.15 - 0.35 * u; px = 0.1 - 0.45 * u; rz = 0.4 * u; }
    } else if (st.wipe > 0) { const k = Math.min(1, st.wipe); rx = -0.6 * k + Math.sin(st.time * 6) * 0.15 * k; ry = 0.6 * k; px = -0.2 * k; py = -0.05 * k; }
    else if (st.stun) { rx = -0.8; py = -0.3; rz = Math.sin(st.time * 14) * 0.08; }
    else if (st.carry) { py = -0.12; rx = -0.2; }
    const k = 1 - Math.exp(-dt * 18);
    vm.arm.rotation.x += (rx - vm.arm.rotation.x) * k; vm.arm.rotation.y += (ry - vm.arm.rotation.y) * k; vm.arm.rotation.z += (rz - vm.arm.rotation.z) * k;
    vm.arm.position.x += (px + b - vm.arm.position.x) * k; vm.arm.position.y += (py - b2 - vm.arm.position.y) * k; vm.arm.position.z += (pz - vm.arm.position.z) * k;
  };
  return vm;
}

// ---------- animation ----------
const JOINTS = ['hipsX', 'hipsY', 'hipsZ', 'hipsH', 'torX', 'torY', 'torZ', 'neckX', 'headX', 'headY', 'shLX', 'shLZ', 'elL', 'shRX', 'shRZ', 'elR', 'hpLX', 'hpLZ', 'knL', 'hpRX', 'hpRZ', 'knR', 'lift'];

function makeActor(rig, role) {
  // fusion par os : beaucoup moins d'appels de dessin
  const groups = []; rig.root.traverse((o) => { if (o.isGroup || o.type === 'Object3D') groups.push(o); });
  for (const g of groups) mergeChildren(g);
  const A = { rig, root: rig.root, role, ph: Math.random() * 6, cur: {}, t: 0, lastStepSign: 0, auraMeshes: null, auraColor: null };
  for (const j of JOINTS) A.cur[j] = 0;
  A.cur.hipsH = 0.93;
  A.setBodyVisible = (v) => rig.root.traverse((c) => { if (c.isMesh) c.visible = v && !c.userData.aura; });
  A.setAura = (color) => {
    if (color === A.auraColor) return;
    A.auraColor = color;
    if (!A.auraMeshes) {
      A.auraMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      A.auraMeshes = [];
      const list = []; rig.root.traverse((c) => { if (c.isMesh && !c.userData.aura) list.push(c); });
      for (const c of list) {
        const a = new THREE.Mesh(c.geometry, A.auraMat); a.userData.aura = true; a.renderOrder = 995; a.scale.setScalar(1.06);
        c.add(a); A.auraMeshes.push(a);
      }
    }
    if (color != null) A.auraMat.color.setHex(color);
    for (const a of A.auraMeshes) a.visible = color != null;
  };
  // st : { mode, spd, injured, crouch, u (progression), stage, wiggle, run }
  A.update = (dt, st) => {
    A.t += dt;
    const t = A.t, P = {};
    for (const j of JOINTS) P[j] = 0;
    P.hipsH = 0.93;
    const spd = st.spd || 0;
    let stepped = false;
    const mode = st.mode;
    const isK = role === 'killer';
    if (mode === 'loco' || mode === 'crouch' || mode === 'carry') {
      const run = spd > 3.0 && !isK;
      const crouch = mode === 'crouch';
      A.ph += dt * spd * (crouch ? 4.2 : run ? 2.25 : isK ? 2.0 : 2.8);
      const a = Math.min(1, spd / (isK ? 4.6 : 4.0));
      const s = Math.sin(A.ph), c = Math.cos(A.ph);
      const sign = Math.sign(s);
      if (spd > 0.3 && sign !== A.lastStepSign) { stepped = true; A.lastStepSign = sign; }
      const hipA = crouch ? 0.35 : 0.3 + a * 0.5, knA = crouch ? 0.5 : 0.25 + a * 1.15;
      P.hpLX = -s * hipA; P.hpRX = s * hipA;
      P.knL = Math.max(0, -c) * knA + 0.05; P.knR = Math.max(0, c) * knA + 0.05;
      P.shLX = s * (0.2 + a * 0.6); P.shRX = -s * (0.2 + a * 0.6);
      P.elL = -0.25 - a * (run ? 1.2 : 0.4); P.elR = P.elL;
      P.torX = 0.04 + a * (run ? 0.3 : 0.1);
      P.torY = s * 0.08 * a;
      P.hipsY = -s * 0.06 * a;
      P.hipsH = 0.93 - Math.abs(c) * 0.04 * a - (run ? 0.03 : 0);
      if (spd < 0.2) { // repos
        const br = Math.sin(t * 1.6);
        P.torX = 0.03 + br * 0.015; P.shLX = 0.03; P.shRX = 0.03; P.shLZ = 0.08 + br * 0.01; P.shRZ = -0.08 - br * 0.01; P.elL = -0.15; P.elR = -0.15;
        P.headY = Math.sin(t * 0.37) * 0.3; P.knL = 0.05; P.knR = 0.08;
      }
      if (crouch) {
        P.hipsH = 0.56; P.hpLX += -1.0; P.hpRX += -1.0; P.knL += 1.85; P.knR += 1.85; P.torX = 0.55; P.neckX = -0.35; P.elL = -0.9; P.elR = -0.9; P.shLX = -0.3 + s * 0.15; P.shRX = -0.3 - s * 0.15;
      }
      if (st.injured && !crouch) { // main sur le flanc, boiterie
        P.shLX = -0.45; P.shLZ = 0.35; P.elL = -1.7; P.torZ = 0.08; P.torX += 0.1; P.hipsH -= Math.max(0, s) * 0.03;
      }
      if (isK) {
        P.torX += 0.22; P.neckX = -0.15; P.shRX = -0.15 + P.shRX * 0.5; P.elR = -0.35; P.shRZ = -0.12;
        if (mode === 'carry') { P.shLX = -1.25; P.elL = -1.5; P.shLZ = 0.2; }
      }
    } else if (mode === 'crawl') {
      A.ph += dt * spd * 6;
      const s = Math.sin(A.ph);
      P.hipsH = 0.2; P.hipsX = 1.42; P.torX = 0.05; P.neckX = -1.0; P.headX = -0.2;
      P.shLX = -2.5 - s * 0.45 * Math.min(1, spd * 2); P.shRX = -2.5 + s * 0.45 * Math.min(1, spd * 2); P.elL = -0.5; P.elR = -0.5; P.shLZ = 0.25; P.shRZ = -0.25;
      P.hpLX = s * 0.15; P.hpRX = -s * 0.15; P.knL = 0.3 + Math.max(0, s) * 0.4; P.knR = 0.3 + Math.max(0, -s) * 0.4;
      if (spd < 0.1) { P.shLX = -2.2 + Math.sin(t * 2) * 0.05; P.shRX = -0.6; P.elR = -1.2; }
    } else if (mode === 'repair' || mode === 'healLow') {
      P.hipsH = 0.52; P.hpLX = -1.45; P.knL = 1.45; P.hpRX = -0.1; P.knR = 1.6; P.torX = mode === 'repair' ? 0.32 : 0.5; P.neckX = 0.15;
      const w = Math.sin(t * 7), w2 = Math.sin(t * 5.3 + 1);
      if (mode === 'repair') { P.shLX = -1.05 + w * 0.12; P.shRX = -0.95 + w2 * 0.15; P.elL = -0.8 + w2 * 0.2; P.elR = -0.7 + w * 0.2; P.shLZ = -0.15; P.shRZ = 0.15; }
      else { P.shLX = -0.75 + w * 0.06; P.shRX = -0.7 + w2 * 0.06; P.elL = -0.45; P.elR = -0.5; P.shLZ = -0.1; P.shRZ = 0.1; }
    } else if (mode === 'heal') {
      const w = Math.sin(t * 5);
      P.torX = 0.18; P.shLX = -1.15 + w * 0.06; P.shRX = -1.2 - w * 0.06; P.elL = -0.5; P.elR = -0.55; P.shLZ = -0.2; P.shRZ = 0.2; P.knL = 0.1; P.knR = 0.15;
    } else if (mode === 'unhook') {
      P.torX = -0.05; P.shLX = -2.6; P.shRX = -2.7; P.elL = -0.35; P.elR = -0.3; P.neckX = -0.4; P.knL = 0.1;
    } else if (mode === 'gate') {
      P.torX = 0.15; P.shRX = -1.5 + (st.u || 0) * 0.6; P.elR = -0.3; P.shLX = -1.2; P.elL = -0.6; P.shLZ = -0.2; P.knL = 0.1; P.knR = 0.1;
    } else if (mode === 'drop') {
      P.torX = 0.35; P.shLX = -1.45; P.shRX = -1.45; P.elL = -0.2; P.elR = -0.2; P.hpRX = -0.5; P.knR = 0.4;
    } else if (mode === 'vault' || mode === 'vaultFast') {
      const u = st.u || 0, arc = Math.sin(Math.PI * Math.min(1, u));
      P.lift = arc * (isK ? 0.75 : 0.62);
      if (mode === 'vaultFast') { P.hipsX = arc * 1.0; P.shLX = -2.4; P.shRX = -2.4; P.elL = -0.2; P.elR = -0.2; P.hpLX = -0.4 * arc; P.hpRX = 0.3 * arc; P.knL = 0.6; P.knR = 0.3; }
      else { P.torX = 0.6 * arc; P.shLX = -1.0; P.shRX = -0.9; P.elL = -0.4; P.elR = -0.6; P.hpLX = -1.3 * arc; P.hpRX = -0.9 * arc; P.knL = 1.6 * arc; P.knR = 1.2 * arc; }
    } else if (mode === 'hooked') {
      const sw = Math.sin(t * 0.9);
      P.lift = 0.42; P.hipsZ = sw * 0.04; P.torX = -0.08; P.headX = 0.55; P.neckX = 0.2;
      P.shRX = -2.95; P.shRZ = 0.1; P.elR = -0.25; P.shLX = 0.15; P.shLZ = 0.25; P.elL = -0.3;
      P.hpLX = sw * 0.1; P.hpRX = -sw * 0.08; P.knL = 0.25; P.knR = 0.15;
      if (st.stage >= 2) { const f = Math.sin(t * 9); P.shLX = -2.4 + f * 0.4; P.elL = -0.6; P.hpLX = f * 0.35; P.hpRX = -f * 0.35; P.knL = 0.6; P.headX = -0.2; }
    } else if (mode === 'carried') {
      const wig = st.wiggle ? Math.sin(t * 11) * 0.22 : 0;
      P.hipsH = 0; P.hipsX = -2.45; P.hipsZ = wig; P.torZ = wig * 0.5;
      P.hpLX = 1.7; P.hpRX = 1.6; P.knL = 0.7; P.knR = 0.9;
      P.shLX = 2.5 + Math.sin(t * 3) * 0.1; P.shRX = 2.45 - Math.sin(t * 3) * 0.1; P.elL = -0.2; P.elR = -0.3; P.neckX = 0.2;
    } else if (mode === 'swing') {
      const tt = st.u || 0;
      P.torX = 0.25; P.hipsH = 0.9;
      if (tt < 0.12) { const u = tt / 0.12; P.shRX = -0.2 - 2.6 * u; P.elR = -0.6 * u; P.torY = 0.4 * u; P.torX = 0.1; }
      else { const u = Math.min(1, (tt - 0.12) / 0.33); P.shRX = -2.8 + 3.2 * u; P.elR = -0.6 + 0.4 * u; P.torY = 0.4 - 0.85 * u; P.torX = 0.15 + 0.4 * u; }
      P.shLX = -0.6; P.elL = -0.8; P.hpLX = -0.5; P.knL = 0.4; P.hpRX = 0.3; P.knR = 0.2;
    } else if (mode === 'wipe') {
      P.torX = 0.25; P.shRX = -1.2; P.elR = -1.5 + Math.sin(t * 5) * 0.2; P.shRZ = 0.3; P.shLX = -0.9; P.elL = -1.0; P.neckX = 0.3;
      A.ph += dt * spd * 2.0; const s = Math.sin(A.ph); P.hpLX = -s * 0.25; P.hpRX = s * 0.25; P.knL = 0.2; P.knR = 0.2;
    } else if (mode === 'stun') {
      const f = Math.sin(t * 13) * 0.08;
      P.torX = -0.35 + f; P.neckX = -0.3; P.shLX = -2.4; P.elL = -1.9; P.shRX = -2.2; P.elR = -1.8; P.shLZ = -0.3; P.shRZ = 0.3; P.hpLX = -0.4; P.knL = 0.5; P.hipsZ = f;
    } else if (mode === 'pickup' || mode === 'hookUp') {
      if (mode === 'pickup') { P.torX = 1.0; P.hipsH = 0.78; P.hpLX = -0.8; P.hpRX = -0.4; P.knL = 1.0; P.knR = 0.6; P.shLX = -0.8; P.shRX = -0.7; P.elL = -0.3; P.elR = -0.3; }
      else { P.torX = -0.1; P.shLX = -2.2; P.shRX = -2.0; P.elL = -0.7; P.elR = -0.6; }
    } else if (mode === 'break' || mode === 'kick') {
      const s = Math.sin(t * 7);
      P.torX = 0.15; P.hpRX = -1.0 + Math.max(0, s) * -0.3; P.knR = 1.1 - Math.max(0, s) * 0.8; P.shLX = -0.3; P.shRX = -0.5; P.elR = -0.4; P.elL = -0.4; P.hipsH = 0.93;
    } else if (mode === 'idle') {
      const br = Math.sin(t * 1.6);
      P.torX = 0.03 + br * 0.015; P.shLZ = 0.08; P.shRZ = -0.08; P.elL = -0.15; P.elR = -0.15;
    }
    const k = 1 - Math.exp(-dt * (mode === 'swing' ? 30 : 13));
    const C = A.cur;
    for (const j of JOINTS) C[j] += (P[j] - C[j]) * k;
    const r = rig;
    r.hips.position.y = C.hipsH + C.lift;
    r.hips.rotation.set(C.hipsX, C.hipsY, C.hipsZ);
    r.torso.rotation.set(C.torX, C.torY, C.torZ);
    r.neck.rotation.x = C.neckX; r.head.rotation.set(C.headX, C.headY, 0);
    r.armL.sh.rotation.set(C.shLX, 0, C.shLZ); r.armL.el.rotation.x = C.elL;
    r.armR.sh.rotation.set(C.shRX, 0, C.shRZ); r.armR.el.rotation.x = C.elR;
    r.legL.hp.rotation.set(C.hpLX, 0, C.hpLZ); r.legL.kn.rotation.x = C.knL;
    r.legR.hp.rotation.set(C.hpRX, 0, C.hpRZ); r.legR.kn.rotation.x = C.knR;
    if (r.skirt) r.skirt.rotation.x = Math.max(C.hpLX, C.hpRX) * -0.15 - C.torX * 0.2;
    if (r.lantern) { r.lantern.light.intensity = 5 + Math.sin(t * 17) * 0.5 + Math.sin(t * 5.3) * 0.7; r.lantern.glass.material.emissiveIntensity = 2.2 + Math.sin(t * 17) * 0.3; }
    return stepped;
  };
  return A;
}
