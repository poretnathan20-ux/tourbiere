/*
 * Tourbière — simulation partagée.
 * Le même fichier tourne sur le serveur (Node, autoritaire) et dans le navigateur
 * (mode hors-ligne + prédiction des collisions). Aucune dépendance.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TourbiereSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const C = {
    HALF: 46, CELL: 0.8,
    SURV_R: 0.34, KILL_R: 0.44,
    WALK: 2.26, RUN: 4.0, CROUCH: 1.13, CRAWL: 0.7, HASTE: 5.4,
    KILLER: 4.6, KILLER_CARRY: 4.1, LUNGE: 7.2, LUNGE_T: 0.5, KILLER_SLOW: 1.5,
    GEN_TIME: 80, GENS_NEEDED: 5, HEAL_TIME: 12, UNHOOK_TIME: 1.0, GATE_TIME: 18,
    HOOK_T1: 70, HOOK_T2: 50, BLEED: 120, PICKUP_T: 1.2, HOOK_ACT: 1.0,
    BREAK_T: 2.2, KICK_T: 1.8, DROP_T: 0.3, WIGGLE_T: 16,
    STUN_PALLET: 2.0, STUN_WIGGLE: 3.0, COLLAPSE: 150, INTRO: 4,
  };

  const SURVIVORS = [
    { key: 'ines', name: 'Inès Roque', job: 'Mécanicienne', bio: 'Répare tout ce qui a un moteur. Parle peu.' },
    { key: 'theo', name: 'Théo Marchal', job: 'Lycéen', bio: 'Venu filmer la scierie pour un pari. Regrette déjà.' },
    { key: 'odile', name: 'Odile Fauvel', job: 'Infirmière de nuit', bio: 'Trente ans de gardes. Soigne vite, panique rarement.' },
    { key: 'samir', name: 'Samir Haddad', job: 'Photographe', bio: 'Cherchait la lumière du marais. A trouvé autre chose.' },
  ];
  const KILLER = { key: 'tourbier', name: 'Le Tourbier', bio: 'On le dit né de la tourbe. Il coupe encore des mottes, la nuit.' };
  const BOT_NAMES = ['Gaspard', 'Lison', 'Aurèle', 'Maëlle', 'Ronan', 'Clotilde', 'Yvon', 'Sixtine'];

  // ---------- utilitaires ----------
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
  // convention three.js : rotation.y = rot
  const toWorld = (x0, z0, rot, lx, lz) => ({ x: x0 + lx * Math.cos(rot) + lz * Math.sin(rot), z: z0 - lx * Math.sin(rot) + lz * Math.cos(rot) });
  const toLocal = (c, x, z) => { const dx = x - c.x, dz = z - c.z; return { x: dx * c.cos - dz * c.sin, z: dx * c.sin + dz * c.cos }; };
  // vecteur avant pour un yaw : (sin yaw, cos yaw) → caméra regarde -Z quand yaw = π
  const fwd = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
  const yawTo = (dx, dz) => Math.atan2(dx, dz);

  // ---------- carte ----------
  function buildMap(seed) {
    const R = rng(seed);
    const H = C.HALF;
    const m = {
      seed, half: H, colliders: [], gens: [], hooks: [], pallets: [], windows: [], gates: [],
      walls: [], trees: [], rocks: [], reeds: [], puddles: [], stacks: [], wrecks: [], tables: [],
      outerTrees: [], building: null, foot: [], spawns: {},
    };
    const ri = (a, b) => a + R() * (b - a);
    const free = (x, z, r) => Math.abs(x) < H - r - 1.2 && Math.abs(z) < H - r - 1.2 && m.foot.every((f) => dist(f.x, f.z, x, z) > f.r + r);

    function addBox(x, z, hw, hd, rot, h, kind, extra) {
      const c = Object.assign({ id: m.colliders.length, type: 'box', x, z, hw, hd, rot, h, kind, active: true, cos: Math.cos(rot), sin: Math.sin(rot) }, extra || {});
      if (c.sight === undefined) c.sight = h > 1.3;
      m.colliders.push(c);
      return c;
    }
    function addCirc(x, z, r, h, kind, extra) {
      const c = Object.assign({ id: m.colliders.length, type: 'circ', x, z, r, h, kind, active: true }, extra || {});
      if (c.sight === undefined) c.sight = h > 1.3;
      m.colliders.push(c);
      return c;
    }

    // Mur avec ouvertures. (cx,cz) centre, rot orientation (axe local x = longueur).
    function wall(cx, cz, rot, len, thick, h, kind, gaps) {
      gaps = (gaps || []).slice().sort((a, b) => a.at - b.at);
      let cursor = -len / 2;
      const segs = [];
      for (const g of gaps) {
        const a = g.at - g.w / 2, b = g.at + g.w / 2;
        if (a - cursor > 0.05) segs.push([cursor, a]);
        const p = toWorld(cx, cz, rot, g.at, 0);
        if (g.type === 'window') {
          const col = addBox(p.x, p.z, g.w / 2, thick / 2, rot, 1.0, 'window', { sight: false });
          m.windows.push({ id: m.windows.length, x: p.x, z: p.z, rot, hw: g.w / 2, col: col.id, wallH: h, wallKind: kind, thick });
        } else if (g.type === 'pallet') {
          const col = addBox(p.x, p.z, g.w / 2 + 0.05, 0.3, rot, 1.0, 'pallet', { sight: false, active: false });
          m.pallets.push({ id: m.pallets.length, x: p.x, z: p.z, rot, hw: g.w / 2, col: col.id, side: R() < 0.5 ? -1 : 1, state: 'up' });
        } else if (g.type === 'door') {
          m.walls.push({ x: p.x, z: p.z, rot, len: g.w, h, thick, kind, lintel: true });
        }
        cursor = b;
      }
      if (len / 2 - cursor > 0.05) segs.push([cursor, len / 2]);
      for (const [a, b] of segs) {
        const mid = (a + b) / 2, half = (b - a) / 2;
        const p = toWorld(cx, cz, rot, mid, 0);
        addBox(p.x, p.z, half, thick / 2, rot, h, kind);
        m.walls.push({ x: p.x, z: p.z, rot, len: half * 2, h, thick, kind });
      }
    }
    // mur exprimé dans le repère d'un parent
    function lwall(P, lx, lz, lrot, len, thick, h, kind, gaps) {
      const p = toWorld(P.x, P.z, P.rot, lx, lz);
      wall(p.x, p.z, P.rot + lrot, len, thick, h, kind, gaps);
    }

    // --- portes de sortie ---
    const gateAxis = R() < 0.5 ? 'z' : 'x';
    const gateOff = [ri(-22, 22), ri(-22, 22)];
    const sides = gateAxis === 'z' ? [{ nx: 0, nz: -1 }, { nx: 0, nz: 1 }] : [{ nx: -1, nz: 0 }, { nx: 1, nz: 0 }];
    const gateW = 4;
    sides.forEach((s, i) => {
      const along = gateOff[i];
      const gx = s.nx !== 0 ? s.nx * H : along, gz = s.nz !== 0 ? s.nz * H : along;
      const rot = s.nx !== 0 ? Math.PI / 2 : 0; // mur le long de x si porte au nord/sud
      const door = addBox(gx, gz, gateW / 2, 0.3, rot, 3.6, 'door');
      // couloir extérieur
      for (const k of [-1, 1]) {
        const tx = s.nz !== 0 ? 1 : 0, tz = s.nx !== 0 ? 1 : 0;
        const sx = gx + tx * k * (gateW / 2 + 0.3) + s.nx * 3.5, sz = gz + tz * k * (gateW / 2 + 0.3) + s.nz * 3.5;
        addBox(sx, sz, 3.5, 0.3, rot + Math.PI / 2, 3.6, 'concrete');
        m.walls.push({ x: sx, z: sz, rot: rot + Math.PI / 2, len: 7, h: 3.6, thick: 0.6, kind: 'concrete' });
      }
      const tdir = s.nz !== 0 ? { x: 1, z: 0 } : { x: 0, z: 1 };
      const lever = { x: gx + tdir.x * 3.3 - s.nx * 0.7, z: gz + tdir.z * 3.3 - s.nz * 0.7 };
      addBox(lever.x, lever.z, 0.25, 0.25, rot, 1.3, 'lever', { sight: false });
      m.gates.push({ id: i, x: gx, z: gz, rot, nx: s.nx, nz: s.nz, w: gateW, door: door.id, lever, progress: 0, open: false });
      m.foot.push({ x: gx - s.nx * 4, z: gz - s.nz * 4, r: 6 });
    });

    // --- enceinte (palissade) ---
    const B = [
      { axis: 'x', c: -H, rot: 0 }, { axis: 'x', c: H, rot: 0 },
      { axis: 'z', c: -H, rot: Math.PI / 2 }, { axis: 'z', c: H, rot: Math.PI / 2 },
    ];
    for (const b of B) {
      // b.axis 'x' : mur horizontal à z = c
      const gaps = [];
      for (const g of m.gates) {
        if (b.axis === 'x' && g.nz !== 0 && Math.sign(g.nz) === Math.sign(b.c)) gaps.push({ at: g.x, w: gateW, type: 'none' });
        if (b.axis === 'z' && g.nx !== 0 && Math.sign(g.nx) === Math.sign(b.c)) gaps.push({ at: -g.z, w: gateW, type: 'none' });
      }
      if (b.axis === 'x') wall(0, b.c, 0, 2 * H + 1, 0.6, 3.6, 'fence', gaps);
      else wall(b.c, 0, Math.PI / 2, 2 * H + 1, 0.6, 3.6, 'fence', gaps);
    }

    // --- la scierie (bâtiment central) ---
    const bld = { x: ri(-6, 6), z: ri(-6, 6), rot: Math.floor(R() * 4) * Math.PI / 2, w: 18, d: 11 };
    m.building = bld;
    m.foot.push({ x: bld.x, z: bld.z, r: 11.5 });
    lwall(bld, 0, -5.5, 0, 18.5, 0.5, 4, 'stone', [{ at: -4, w: 1.6, type: 'window' }, { at: 5, w: 2.4, type: 'door' }]);
    lwall(bld, 0, 5.5, 0, 18.5, 0.5, 4, 'stone', [{ at: -6, w: 2.4, type: 'door' }, { at: 3, w: 1.6, type: 'window' }]);
    lwall(bld, -9, 0, Math.PI / 2, 10.5, 0.5, 4, 'stone', [{ at: 0, w: 1.6, type: 'window' }]);
    lwall(bld, 9, 0, Math.PI / 2, 10.5, 0.5, 4, 'stone', [{ at: -1.5, w: 2.4, type: 'door' }]);
    // cloison intérieure avec palette (axe local z → rot π/2, at = -lz)
    lwall(bld, 1, -1.15, Math.PI / 2, 8.7, 0.3, 2.6, 'planks', [{ at: 0.05, w: 1.8, type: 'pallet' }, { at: -3.4, w: 2.2, type: 'none' }]);
    const tbl = toWorld(bld.x, bld.z, bld.rot, 5, -2.2);
    addBox(tbl.x, tbl.z, 1.7, 0.6, bld.rot, 1.0, 'table', { sight: false });
    m.tables.push({ x: tbl.x, z: tbl.z, rot: bld.rot });

    // --- modules de boucle ---
    const cands = [];
    for (let gx = -3; gx <= 3; gx++) for (let gz = -3; gz <= 3; gz++) cands.push({ x: gx * 11.5 + ri(-3, 3), z: gz * 11.5 + ri(-3, 3) });
    for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
    let placed = 0;
    const kinds = ['palissade', 'angle', 'cabane', 'tourbe', 'carcasse', 'angle', 'palissade', 'tourbe', 'cabane', 'carcasse', 'palissade'];
    for (const c of cands) {
      if (placed >= 11) break;
      if (!free(c.x, c.z, 5.2)) continue;
      const P = { x: c.x, z: c.z, rot: R() * Math.PI * 2 };
      const kind = kinds[placed];
      if (kind === 'palissade') {
        lwall(P, 0, 0, 0, 9, 0.3, 2.3, 'planks', [{ at: ri(-1.5, 1.5), w: 1.8, type: 'pallet' }]);
        lwall(P, 4.35, 1.6, Math.PI / 2, 3.2, 0.3, 2.3, 'planks');
      } else if (kind === 'angle') {
        lwall(P, 0, 0, 0, 7, 0.3, 2.3, 'planks', [{ at: -1, w: 1.6, type: 'window' }]);
        lwall(P, 3.35, 2.5, Math.PI / 2, 5, 0.3, 2.3, 'planks');
      } else if (kind === 'cabane') {
        lwall(P, 0, -2.5, 0, 5.3, 0.3, 2.6, 'planks', [{ at: 0.2, w: 1.6, type: 'window' }]);
        lwall(P, 0, 2.5, 0, 5.3, 0.3, 2.6, 'planks', [{ at: -1, w: 1.6, type: 'none' }]);
        lwall(P, -2.5, 0, Math.PI / 2, 4.7, 0.3, 2.6, 'planks');
        lwall(P, 2.5, 0, Math.PI / 2, 4.7, 0.3, 2.6, 'planks', [{ at: 0, w: 1.8, type: 'pallet' }]);
        m.walls.push({ x: P.x, z: P.z, rot: P.rot, len: 5.4, h: 2.6, thick: 5.4, kind: 'roof' });
      } else if (kind === 'tourbe') {
        for (const s of [-1, 1]) {
          const p = toWorld(P.x, P.z, P.rot, s * 2.15, 0);
          addBox(p.x, p.z, 1.25, 0.7, P.rot, 1.7, 'stack');
          m.stacks.push({ x: p.x, z: p.z, rot: P.rot, hw: 1.25, hd: 0.7, h: 1.7 });
        }
        const p = toWorld(P.x, P.z, P.rot, 0, 0);
        const col = addBox(p.x, p.z, 0.95, 0.3, P.rot, 1.0, 'pallet', { sight: false, active: false });
        m.pallets.push({ id: m.pallets.length, x: p.x, z: p.z, rot: P.rot, hw: 0.9, col: col.id, side: 1, state: 'up' });
        const q = toWorld(P.x, P.z, P.rot, 0, 3.2);
        addBox(q.x, q.z, 2.2, 0.6, P.rot, 1.2, 'stack', { sight: false });
        m.stacks.push({ x: q.x, z: q.z, rot: P.rot, hw: 2.2, hd: 0.6, h: 1.2 });
      } else if (kind === 'carcasse') {
        const p = toWorld(P.x, P.z, P.rot, -1.2, 0);
        addBox(p.x, p.z, 2.3, 1.05, P.rot, 2.1, 'wreck');
        m.wrecks.push({ x: p.x, z: p.z, rot: P.rot });
        lwall(P, 2.9, 0, Math.PI / 2, 1.0, 0.3, 2.3, 'planks');
        const pp = toWorld(P.x, P.z, P.rot, 2.0, 0);
        // la palette ferme l'espace entre la carcasse et le mur
        const col = addBox(pp.x, pp.z, 0.9, 0.3, P.rot, 1.0, 'pallet', { sight: false, active: false });
        m.pallets.push({ id: m.pallets.length, x: pp.x, z: pp.z, rot: P.rot, hw: 0.82, col: col.id, side: -1, state: 'up' });
      }
      m.foot.push({ x: c.x, z: c.z, r: 5.2 });
      placed++;
    }

    // --- générateurs ---
    const inGen = toWorld(bld.x, bld.z, bld.rot, -5, -2);
    const genSpots = [{ x: inGen.x, z: inGen.z, rot: bld.rot }];
    let tries = 0;
    while (genSpots.length < 7 && tries++ < 3000) {
      const x = ri(-H + 5, H - 5), z = ri(-H + 5, H - 5);
      if (!free(x, z, 2.2)) continue;
      if (genSpots.some((g) => dist(g.x, g.z, x, z) < 17)) continue;
      genSpots.push({ x, z, rot: R() * Math.PI * 2 });
    }
    genSpots.forEach((g, i) => {
      addBox(g.x, g.z, 0.9, 0.6, g.rot, 1.25, 'gen', { sight: false });
      m.gens.push({ id: i, x: g.x, z: g.z, rot: g.rot, progress: 0, done: false, blocked: false, regress: false, slots: [null, null, null, null], blowT: -99 });
      if (i > 0) m.foot.push({ x: g.x, z: g.z, r: 2.4 });
    });

    // --- crochets ---
    tries = 0;
    while (m.hooks.length < 9 && tries++ < 3000) {
      const x = ri(-H + 4, H - 4), z = ri(-H + 4, H - 4);
      if (!free(x, z, 1.6)) continue;
      if (m.hooks.some((h) => dist(h.x, h.z, x, z) < 13)) continue;
      const rot = R() * Math.PI * 2;
      addCirc(x, z, 0.22, 2.9, 'hook', { sight: false });
      const a = toWorld(x, z, rot, 0, 0.55);
      m.hooks.push({ id: m.hooks.length, x, z, rot, ax: a.x, az: a.z, occ: null });
      m.foot.push({ x, z, r: 1.8 });
    }

    // --- rochers, arbres, roseaux, flaques ---
    tries = 0;
    while (m.rocks.length < 16 && tries++ < 2000) {
      const r = ri(0.8, 1.9), x = ri(-H + 3, H - 3), z = ri(-H + 3, H - 3);
      if (!free(x, z, r + 0.6)) continue;
      const h = r * ri(0.9, 1.4);
      addCirc(x, z, r * 0.9, h, 'rock');
      m.rocks.push({ x, z, r, h, rot: R() * 6.28, seed: Math.floor(R() * 1e6) });
      m.foot.push({ x, z, r: r + 0.8 });
    }
    tries = 0;
    while (m.trees.length < 80 && tries++ < 4000) {
      const x = ri(-H + 2, H - 2), z = ri(-H + 2, H - 2);
      if (!free(x, z, 0.9)) continue;
      const r = ri(0.22, 0.42);
      addCirc(x, z, r, 7, 'tree');
      m.trees.push({ x, z, r, h: ri(6, 11), kind: Math.floor(R() * 3), rot: R() * 6.28, lean: ri(-0.08, 0.08) });
      m.foot.push({ x, z, r: 1.1 });
    }
    for (let i = 0; i < 260; i++) {
      const a = R() * Math.PI * 2, d = ri(H + 2.5, H + 22);
      let x = Math.cos(a) * d, z = Math.sin(a) * d;
      x = clamp(x, -H - 22, H + 22); z = clamp(z, -H - 22, H + 22);
      if (Math.max(Math.abs(x), Math.abs(z)) < H + 2) continue;
      if (m.gates.some((g) => dist(g.x + g.nx * 5, g.z + g.nz * 5, x, z) < 7)) continue;
      m.outerTrees.push({ x, z, r: ri(0.25, 0.5), h: ri(8, 14), kind: Math.floor(R() * 3), rot: R() * 6.28, lean: ri(-0.06, 0.06) });
    }
    for (let i = 0; i < 14; i++) {
      const x = ri(-H + 4, H - 4), z = ri(-H + 4, H - 4);
      if (dist(x, z, bld.x, bld.z) < 11) continue;
      m.reeds.push({ x, z, r: ri(2.2, 4.4) });
    }
    for (let i = 0; i < 12; i++) {
      const x = ri(-H + 4, H - 4), z = ri(-H + 4, H - 4);
      if (dist(x, z, bld.x, bld.z) < 11) continue;
      m.puddles.push({ x, z, r: ri(1.2, 3.2), s: ri(0.6, 1.0), rot: R() * 6.28 });
    }

    // --- apparitions ---
    let sp = null;
    for (let i = 0; i < 400 && !sp; i++) {
      const x = ri(-H + 6, H - 6), z = ri(-H + 6, H - 6);
      if (free(x, z, 3)) sp = { x, z };
    }
    sp = sp || { x: 0, z: H - 8 };
    let kp = null, best = -1;
    for (let i = 0; i < 300; i++) {
      const x = ri(-H + 6, H - 6), z = ri(-H + 6, H - 6);
      if (!free(x, z, 1.5)) continue;
      const d = dist(x, z, sp.x, sp.z);
      if (d > best) { best = d; kp = { x, z }; }
    }
    m.spawns = { surv: sp, killer: kp || { x: -sp.x, z: -sp.z } };

    buildGrid(m);
    return m;
  }

  // ---------- grille de navigation ----------
  // 0 libre, 1 bloqué, 2 fenêtre, 3 palette baissée
  function buildGrid(m) {
    const n = Math.ceil((2 * (m.half + 8)) / C.CELL);
    m.grid = { n, o: -(m.half + 8), cells: new Uint8Array(n * n) };
    rasterRegion(m, -m.half - 8, -m.half - 8, m.half + 8, m.half + 8);
  }
  function rasterRegion(m, x0, z0, x1, z1) {
    const G = m.grid, INF = 0.42;
    const cl = (v) => clamp(v, 0, G.n - 1);
    const i0 = cl(Math.floor((x0 - G.o) / C.CELL)), i1 = cl(Math.ceil((x1 - G.o) / C.CELL));
    const j0 = cl(Math.floor((z0 - G.o) / C.CELL)), j1 = cl(Math.ceil((z1 - G.o) / C.CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) G.cells[j * G.n + i] = 0;
    for (const c of m.colliders) {
      if (!c.active) continue;
      const r = (c.type === 'circ' ? c.r : Math.hypot(c.hw, c.hd)) + INF;
      const ci0 = Math.max(i0, Math.floor((c.x - r - G.o) / C.CELL)), ci1 = Math.min(i1, Math.ceil((c.x + r - G.o) / C.CELL));
      const cj0 = Math.max(j0, Math.floor((c.z - r - G.o) / C.CELL)), cj1 = Math.min(j1, Math.ceil((c.z + r - G.o) / C.CELL));
      const v = c.kind === 'window' ? 2 : c.kind === 'pallet' ? 3 : 1;
      for (let j = cj0; j <= cj1; j++) for (let i = ci0; i <= ci1; i++) {
        const k = j * G.n + i;
        if (G.cells[k] === 1) continue;
        const cx = G.o + (i + 0.5) * C.CELL, cz = G.o + (j + 0.5) * C.CELL;
        let inside;
        if (c.type === 'circ') inside = dist(cx, cz, c.x, c.z) < c.r + INF;
        else { const l = toLocal(c, cx, cz); inside = Math.abs(l.x) < c.hw + INF && Math.abs(l.z) < c.hd + INF; }
        if (inside) G.cells[k] = v === 1 ? 1 : Math.max(G.cells[k], v);
      }
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = G.o + (i + 0.5) * C.CELL, cz = G.o + (j + 0.5) * C.CELL;
      if (Math.abs(cx) > m.half - 0.2 || Math.abs(cz) > m.half - 0.2) {
        const inGate = m.gates.some((g) => {
          const along = g.nz !== 0 ? Math.abs(cx - g.x) : Math.abs(cz - g.z);
          const out = g.nz !== 0 ? (cz - g.z) * g.nz : (cx - g.x) * g.nx;
          return along < g.w / 2 - 0.3 && out > -1 && out < 6;
        });
        if (!inGate) G.cells[j * G.n + i] = 1;
      }
    }
  }
  function refreshCollider(m, c) {
    const r = (c.type === 'circ' ? c.r : Math.max(c.hw, c.hd)) + 1.4;
    rasterRegion(m, c.x - r, c.z - r, c.x + r, c.z + r);
  }
  const cellIdx = (m, x, z) => {
    const G = m.grid;
    const i = Math.floor((x - G.o) / C.CELL), j = Math.floor((z - G.o) / C.CELL);
    if (i < 0 || j < 0 || i >= G.n || j >= G.n) return -1;
    return j * G.n + i;
  };
  const cellCenter = (m, idx) => ({ x: m.grid.o + ((idx % m.grid.n) + 0.5) * C.CELL, z: m.grid.o + (Math.floor(idx / m.grid.n) + 0.5) * C.CELL });

  function findPath(m, sx, sz, tx, tz, role) {
    const G = m.grid, n = G.n, cells = G.cells;
    let s = cellIdx(m, sx, sz), t = cellIdx(m, tx, tz);
    if (s < 0 || t < 0) return null;
    const passCost = (v) => (v === 0 ? 0 : v === 1 ? -1 : v === 2 ? 5 : role === 'killer' ? 9 : 3);
    // si la cible est bloquée, prendre la cellule libre la plus proche
    if (cells[t] === 1) {
      let bestI = -1, bd = 1e9;
      const ti = t % n, tj = Math.floor(t / n);
      for (let di = -4; di <= 4; di++) for (let dj = -4; dj <= 4; dj++) {
        const i = ti + di, j = tj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const k = j * n + i;
        if (cells[k] !== 1 && di * di + dj * dj < bd) { bd = di * di + dj * dj; bestI = k; }
      }
      if (bestI < 0) return null;
      t = bestI;
    }
    if (cells[s] === 1) {
      // l'acteur colle à un mur : chercher une cellule voisine libre
      const si = s % n, sj = Math.floor(s / n);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const k = (sj + dj) * n + si + di;
        if (cells[k] !== 1) { s = k; break; }
      }
    }
    const g = new Float32Array(n * n).fill(1e9);
    const from = new Int32Array(n * n).fill(-1);
    const closed = new Uint8Array(n * n);
    const heap = [];
    const push = (k, f) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let mn = i; if (l < heap.length && heap[l][0] < heap[mn][0]) mn = l; if (r < heap.length && heap[r][0] < heap[mn][0]) mn = r; if (mn === i) break; [heap[mn], heap[i]] = [heap[i], heap[mn]]; i = mn; } } return top; };
    const ti = t % n, tj = Math.floor(t / n);
    const h = (k) => { const dx = Math.abs((k % n) - ti), dz = Math.abs(Math.floor(k / n) - tj); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    g[s] = 0; push(s, h(s));
    let it = 0;
    while (heap.length && it++ < 9000) {
      const [, k] = pop();
      if (closed[k]) continue;
      closed[k] = 1;
      if (k === t) break;
      const ki = k % n, kj = Math.floor(k / n);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const i = ki + di, j = kj + dj;
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const nk = j * n + i;
        const pc = passCost(cells[nk]);
        if (pc < 0 || closed[nk]) continue;
        if (di && dj && (cells[kj * n + i] === 1 || cells[j * n + ki] === 1)) continue;
        const ng = g[k] + (di && dj ? 1.414 : 1) + pc;
        if (ng < g[nk]) { g[nk] = ng; from[nk] = k; push(nk, ng + h(nk)); }
      }
    }
    if (from[t] < 0 && t !== s) return null;
    const raw = [];
    for (let k = t; k !== -1 && k !== s; k = from[k]) raw.push(k);
    raw.reverse();
    // lissage : on saute les points en ligne droite sur cellules libres
    const pts = [];
    let anchor = { x: sx, z: sz };
    for (let i = 0; i < raw.length; i++) {
      const c = cellCenter(m, raw[i]);
      const special = cells[raw[i]] >= 2;
      const next = raw[i + 1] !== undefined ? cellCenter(m, raw[i + 1]) : null;
      if (special) { pts.push({ x: c.x, z: c.z, v: cells[raw[i]] }); anchor = c; continue; }
      if (!next || cells[raw[i + 1]] >= 2 || !gridLine(m, anchor.x, anchor.z, next.x, next.z)) { pts.push({ x: c.x, z: c.z, v: 0 }); anchor = c; }
    }
    if (!pts.length || dist(pts[pts.length - 1].x, pts[pts.length - 1].z, tx, tz) > 0.3) pts.push({ x: tx, z: tz, v: 0 });
    return pts;
  }
  function gridLine(m, ax, az, bx, bz) {
    const d = dist(ax, az, bx, bz), steps = Math.ceil(d / (C.CELL * 0.5));
    for (let i = 1; i <= steps; i++) {
      const k = cellIdx(m, ax + ((bx - ax) * i) / steps, az + ((bz - az) * i) / steps);
      if (k < 0 || m.grid.cells[k] !== 0) return false;
    }
    return true;
  }

  // ---------- collisions / vision ----------
  function moveActor(m, x, z, r, ignoreId) {
    for (let pass = 0; pass < 2; pass++) {
      for (const c of m.colliders) {
        if (!c.active || c.id === ignoreId) continue;
        if (c.type === 'circ') {
          const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), rr = c.r + r;
          if (d < rr) { if (d < 1e-6) { x += rr; } else { x = c.x + (dx / d) * rr; z = c.z + (dz / d) * rr; } }
          continue;
        }
        const dx = x - c.x, dz = z - c.z;
        if (Math.abs(dx) > c.hw + c.hd + r + 0.1 || Math.abs(dz) > c.hw + c.hd + r + 0.1) continue;
        let lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
        const qx = clamp(lx, -c.hw, c.hw), qz = clamp(lz, -c.hd, c.hd);
        const ex = lx - qx, ez = lz - qz, d2 = ex * ex + ez * ez;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) { const d = Math.sqrt(d2), k = (r - d) / d; lx += ex * k; lz += ez * k; }
        else {
          const px = c.hw - Math.abs(lx) + r, pz = c.hd - Math.abs(lz) + r;
          if (px < pz) lx += (lx >= 0 ? 1 : -1) * px; else lz += (lz >= 0 ? 1 : -1) * pz;
        }
        x = c.x + lx * c.cos + lz * c.sin;
        z = c.z - lx * c.sin + lz * c.cos;
      }
    }
    // enceinte : hors des couloirs on reste dedans
    const H = m.half - r - 0.3;
    if (Math.abs(x) > H || Math.abs(z) > H) {
      const inGate = m.gates.some((g) => g.open && (g.nz !== 0 ? Math.abs(x - g.x) < g.w / 2 : Math.abs(z - g.z) < g.w / 2));
      if (!inGate) { x = clamp(x, -H, H); z = clamp(z, -H, H); }
    }
    return { x, z };
  }
  function segHitsBox(c, ax, az, bx, bz) {
    const a = toLocal(c, ax, az), b = toLocal(c, bx, bz);
    const dx = b.x - a.x, dz = b.z - a.z;
    let t0 = 0, t1 = 1;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-9) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    return clip(-dx, a.x + c.hw) && clip(dx, c.hw - a.x) && clip(-dz, a.z + c.hd) && clip(dz, c.hd - a.z) && t0 <= t1;
  }
  function segHitsCirc(c, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
    const t = L > 0 ? clamp(((c.x - ax) * dx + (c.z - az) * dz) / L, 0, 1) : 0;
    return dist(ax + dx * t, az + dz * t, c.x, c.z) < c.r;
  }
  function los(m, ax, az, bx, bz) {
    for (const c of m.colliders) {
      if (!c.active || !c.sight) continue;
      if (c.type === 'circ' ? segHitsCirc(c, ax, az, bx, bz) : segHitsBox(c, ax, az, bx, bz)) return false;
    }
    return true;
  }
  const inReeds = (m, x, z) => m.reeds.some((r) => dist(r.x, r.z, x, z) < r.r * 0.85);

  // ---------- état joueurs ----------
  function newPlayer(m, def, idx) {
    const isK = def.role === 'killer';
    const sp = isK ? m.spawns.killer : m.spawns.surv;
    const off = isK ? { x: 0, z: 0 } : { x: Math.cos(idx * 1.7) * 1.6, z: Math.sin(idx * 1.7) * 1.6 };
    const pos = moveActor(m, sp.x + off.x, sp.z + off.z, isK ? C.KILL_R : C.SURV_R);
    return {
      id: def.id, name: def.name, role: def.role, char: def.char | 0, isBot: !!def.isBot,
      x: pos.x, z: pos.z, yaw: yawTo(-sp.x, -sp.z), spd: 0, run: false, crouch: false,
      state: 'ok', health: 2, hookStage: 0, hookT: 0, hookId: -1, bleed: 0, healProg: 0,
      hasteT: 0, invT: 0, act: null, vault: null, atk: null, cdT: 0, stunT: 0, carry: null, carriedBy: null, wiggle: 0,
      skill: null, skillCD: 4 + Math.random() * 4, markT: 0, score: 0, result: null,
      inp: null, lastSpace: 0, lastAtk: 0, lastWig: 0, lastSkill: 0, bot: null,
    };
  }

  function createGame(opts) {
    const m = buildMap(opts.seed);
    const g = { seed: opts.seed, map: m, t: 0, phase: 'intro', introT: C.INTRO, players: [], gensDone: 0, gatesPowered: false, collapse: -1, events: [], marks: [], noise: [], skillSeq: 1, endT: 0 };
    let si = 0;
    for (const def of opts.players) g.players.push(newPlayer(m, def, def.role === 'killer' ? 0 : si++));
    return g;
  }
  const getP = (g, id) => g.players.find((p) => p.id === id);
  const killerOf = (g) => g.players.find((p) => p.role === 'killer');
  const survivors = (g) => g.players.filter((p) => p.role === 'survivor');
  const ev = (g, e) => g.events.push(e);

  function canMove(p) {
    if (p.vault || p.act) return false;
    if (p.role === 'killer') return p.stunT <= 0;
    return p.state === 'ok' || p.state === 'dying';
  }
  function moveSpeed(p, lungeLocal) {
    if (p.role === 'killer') {
      if (p.stunT > 0) return 0;
      if (lungeLocal || (p.atk && p.atk.t < C.LUNGE_T)) return C.LUNGE;
      if (p.cdT > 0) return C.KILLER_SLOW;
      return p.carry != null ? C.KILLER_CARRY : C.KILLER;
    }
    if (p.state === 'dying') return C.CRAWL;
    if (p.hasteT > 0) return C.HASTE;
    if (p.crouch) return C.CROUCH;
    return p.run ? C.RUN : C.WALK;
  }

  // Cherche l'interaction maintenue (E) disponible.
  function findInteraction(g, p, want) {
    const m = g.map;
    const ok = (t) => !want || want === t;
    if (p.role === 'survivor') {
      if (p.state !== 'ok' || p.vault) return null;
      for (const o of g.players) {
        if (o === p || o.role !== 'survivor') continue;
        if (ok('unhook') && o.state === 'hooked') { const h = m.hooks[o.hookId]; if (h && dist(p.x, p.z, h.ax, h.az) < 1.6) return { type: 'unhook', target: o.id }; }
      }
      for (const o of g.players) {
        if (o === p || o.role !== 'survivor') continue;
        if (ok('heal') && (o.state === 'dying' || (o.state === 'ok' && o.health === 1 && !o.vault)) && dist(p.x, p.z, o.x, o.z) < 1.5) return { type: 'heal', target: o.id };
      }
      if (g.gatesPowered && ok('gate')) for (const gt of m.gates) if (!gt.open && dist(p.x, p.z, gt.lever.x, gt.lever.z) < 1.3) return { type: 'gate', target: gt.id };
      if (ok('repair')) {
        let best = null, bd = 1.75;
        for (const gen of m.gens) {
          if (gen.done || gen.blocked) continue;
          const l = toLocal({ x: gen.x, z: gen.z, cos: Math.cos(gen.rot), sin: Math.sin(gen.rot) }, p.x, p.z);
          const d = Math.hypot(Math.max(0, Math.abs(l.x) - 0.9), Math.max(0, Math.abs(l.z) - 0.6));
          if (d < 0.75 && dist(p.x, p.z, gen.x, gen.z) < bd + 0.6 && gen.slots.some((s) => s === null || s === p.id)) { best = gen; bd = dist(p.x, p.z, gen.x, gen.z); }
        }
        if (best) return { type: 'repair', target: best.id };
      }
      return null;
    }
    // tueur
    if (p.stunT > 0 || p.vault || (p.atk && p.atk.t < C.LUNGE_T)) return null;
    if (p.carry != null) {
      if (ok('hook')) for (const h of m.hooks) if (h.occ === null && dist(p.x, p.z, h.x, h.z) < 1.9) return { type: 'hook', target: h.id };
      return null;
    }
    if (ok('pickup')) for (const o of g.players) if (o.role === 'survivor' && o.state === 'dying' && dist(p.x, p.z, o.x, o.z) < 1.6) return { type: 'pickup', target: o.id };
    if (ok('break')) for (const pl of m.pallets) if (pl.state === 'down' && palletNear(pl, p, 1.35)) return { type: 'break', target: pl.id };
    if (ok('kick')) for (const gen of m.gens) if (!gen.done && !gen.blocked && !gen.regress && gen.progress > 0.02 && dist(p.x, p.z, gen.x, gen.z) < 1.9) return { type: 'kick', target: gen.id };
    return null;
  }
  function obsLocal(o, p) { return toLocal({ x: o.x, z: o.z, cos: Math.cos(o.rot), sin: Math.sin(o.rot) }, p.x, p.z); }
  function palletNear(pl, p, range) { const l = obsLocal(pl, p); return Math.abs(l.x) < pl.hw + 0.25 && Math.abs(l.z) < range; }
  // Action « Espace » : baisser une palette, enjamber, casser.
  function findSpace(g, p) {
    const m = g.map;
    if (p.vault || p.act) return null;
    if (p.role === 'survivor') {
      if (p.state !== 'ok') return null;
      for (const pl of m.pallets) {
        if (pl.state === 'up' && palletNear(pl, p, 1.3)) return { type: 'drop', target: pl.id };
      }
      for (const pl of m.pallets) if (pl.state === 'down' && palletNear(pl, p, 1.15)) return { type: 'vault', obs: 'pallet', target: pl.id };
      for (const w of m.windows) { const l = obsLocal(w, p); if (Math.abs(l.x) < w.hw - 0.05 && Math.abs(l.z) < 1.15) return { type: 'vault', obs: 'window', target: w.id }; }
      return null;
    }
    if (p.stunT > 0 || p.carry != null && false) return null;
    for (const w of m.windows) { const l = obsLocal(w, p); if (Math.abs(l.x) < w.hw - 0.05 && Math.abs(l.z) < 1.25) return { type: 'vault', obs: 'window', target: w.id }; }
    for (const pl of m.pallets) if (pl.state === 'down' && palletNear(pl, p, 1.35)) return { type: 'break', target: pl.id };
    return null;
  }

  function startVault(g, p, obs, fast) {
    const o = obs.obs === 'window' ? g.map.windows[obs.target] : g.map.pallets[obs.target];
    const l = obsLocal(o, p);
    const s = l.z >= 0 ? 1 : -1;
    const end = toWorld(o.x, o.z, o.rot, clamp(l.x, -o.hw + 0.3, o.hw - 0.3), -s * 0.95);
    const dur = p.role === 'killer' ? 1.6 : fast ? 0.5 : 1.05;
    p.vault = { sx: p.x, sz: p.z, ex: end.x, ez: end.z, t: 0, dur, fast: !!fast };
    p.yaw = yawTo(end.x - p.x, end.z - p.z);
    if (p.act) cancelAct(g, p);
    ev(g, { type: 'vault', id: p.id, fast: !!fast, x: o.x, z: o.z });
    if (fast) g.noise.push({ x: o.x, z: o.z, t: g.t, kind: 'vault' });
  }

  function cancelAct(g, p) {
    if (!p.act) return;
    if (p.act.type === 'repair') { const gen = g.map.gens[p.act.target]; gen.slots = gen.slots.map((s) => (s === p.id ? null : s)); }
    p.act = null;
    p.skill = null;
  }

  const AUTO_ACTS = ['drop', 'break', 'pickup', 'hook', 'kick'];
  function startAct(g, p, it) {
    const m = g.map;
    const a = { type: it.type, target: it.target, t: 0, dur: 0 };
    if (it.type === 'repair') {
      const gen = m.gens[it.target];
      const slotsL = [[0, -1.05], [0, 1.05], [-1.35, 0], [1.35, 0]];
      let bi = -1, bd = 1e9;
      slotsL.forEach((s, i) => { if (gen.slots[i] !== null && gen.slots[i] !== p.id) return; const w = toWorld(gen.x, gen.z, gen.rot, s[0], s[1]); const d = dist(w.x, w.z, p.x, p.z); if (d < bd) { bd = d; bi = i; } });
      if (bi < 0) return;
      gen.slots[bi] = p.id;
      const w = toWorld(gen.x, gen.z, gen.rot, slotsL[bi][0], slotsL[bi][1]);
      p.x = w.x; p.z = w.z; p.yaw = yawTo(gen.x - w.x, gen.z - w.z);
      a.slot = bi;
      if (gen.regress) { gen.regress = false; }
    } else if (it.type === 'heal') {
      const o = getP(g, it.target); p.yaw = yawTo(o.x - p.x, o.z - p.z);
    } else if (it.type === 'unhook') { a.dur = C.UNHOOK_TIME; const h = m.hooks[getP(g, it.target).hookId]; p.yaw = yawTo(h.ax - p.x, h.az - p.z); }
    else if (it.type === 'gate') { const gt = m.gates[it.target]; p.yaw = yawTo(gt.lever.x - p.x, gt.lever.z - p.z); }
    else if (it.type === 'pickup') { a.dur = C.PICKUP_T; const o = getP(g, it.target); p.yaw = yawTo(o.x - p.x, o.z - p.z); o.healProg = 0; for (const s of survivors(g)) if (s.act && s.act.type === 'heal' && s.act.target === o.id) cancelAct(g, s); }
    else if (it.type === 'hook') { a.dur = C.HOOK_ACT; const h = m.hooks[it.target]; p.yaw = yawTo(h.x - p.x, h.z - p.z); }
    else if (it.type === 'break') { a.dur = C.BREAK_T; const pl = m.pallets[it.target]; p.yaw = yawTo(pl.x - p.x, pl.z - p.z); }
    else if (it.type === 'kick') { a.dur = C.KICK_T; const gen = m.gens[it.target]; p.yaw = yawTo(gen.x - p.x, gen.z - p.z); }
    else if (it.type === 'drop') { a.dur = C.DROP_T; const pl = m.pallets[it.target]; pl.state = 'falling'; ev(g, { type: 'palletFall', id: pl.id }); }
    p.act = a;
    ev(g, { type: 'act', id: p.id, act: a.type });
  }

  function hurt(g, k, s) {
    if (s.act) cancelAct(g, s);
    s.healProg = 0;
    s.health--;
    s.invT = 0.6;
    if (s.health >= 1) { s.hasteT = 1.8; ev(g, { type: 'hit', id: s.id, by: k.id, x: s.x, z: s.z }); }
    else { s.health = 0; s.state = 'dying'; s.bleed = C.BLEED; s.hasteT = 0; ev(g, { type: 'down', id: s.id, x: s.x, z: s.z }); }
    k.score += 300;
  }

  function finishAct(g, p) {
    const a = p.act, m = g.map;
    p.act = null;
    if (a.type === 'unhook') {
      const o = getP(g, a.target); const h = m.hooks[o.hookId];
      h.occ = null; o.state = 'ok'; o.health = 1; o.hookId = -1; o.hasteT = 1.2; o.invT = 1.5;
      const pos = moveActor(m, h.ax + (p.x - h.ax) * 0.5, h.az + (p.z - h.az) * 0.5, C.SURV_R);
      o.x = pos.x; o.z = pos.z;
      p.score += 400;
      ev(g, { type: 'unhook', id: o.id, by: p.id });
    } else if (a.type === 'pickup') {
      const o = getP(g, a.target);
      if (!o || o.state !== 'dying') return;
      o.state = 'carried'; o.carriedBy = p.id; o.wiggle = 0; p.carry = o.id;
      ev(g, { type: 'pickup', id: o.id });
    } else if (a.type === 'hook') {
      const o = getP(g, p.carry); const h = m.hooks[a.target];
      if (!o || h.occ !== null) return;
      p.carry = null; o.carriedBy = null;
      o.hookStage++;
      p.score += 500;
      if (o.hookStage >= 3) { o.state = 'dead'; o.result = 'sacrifié'; o.x = h.ax; o.z = h.az; ev(g, { type: 'sacrifice', id: o.id, hook: h.id }); return; }
      o.state = 'hooked'; o.hookId = h.id; h.occ = o.id; o.hookT = o.hookStage === 1 ? C.HOOK_T1 : C.HOOK_T2;
      o.x = h.ax; o.z = h.az; o.yaw = h.rot + Math.PI;
      ev(g, { type: 'hook', id: o.id, hook: h.id, stage: o.hookStage });
    } else if (a.type === 'break') {
      const pl = m.pallets[a.target]; pl.state = 'broken';
      const c = m.colliders[pl.col]; c.active = false; refreshCollider(m, c);
      ev(g, { type: 'palletBreak', id: pl.id });
    } else if (a.type === 'kick') {
      const gen = m.gens[a.target]; gen.regress = true; gen.progress = Math.max(0, gen.progress - 0.05);
      ev(g, { type: 'kick', id: gen.id });
    } else if (a.type === 'drop') {
      const pl = m.pallets[a.target]; pl.state = 'down';
      const c = m.colliders[pl.col]; c.active = true; refreshCollider(m, c);
      ev(g, { type: 'palletDrop', id: pl.id, x: pl.x, z: pl.z });
      g.noise.push({ x: pl.x, z: pl.z, t: g.t, kind: 'pallet' });
      for (const o of g.players) {
        const l = obsLocal(pl, o);
        if (Math.abs(l.x) < pl.hw + 0.4 && Math.abs(l.z) < 0.95) {
          const s = l.z >= 0 ? 1 : -1;
          const w = toWorld(pl.x, pl.z, pl.rot, l.x, s * 1.0);
          o.x = w.x; o.z = w.z;
          if (o.role === 'killer' && !o.vault) stunKiller(g, o, C.STUN_PALLET, 'pallet');
        }
      }
      p.score += 100;
    }
  }

  function stunKiller(g, k, t, why) {
    if (k.act) cancelAct(g, k);
    k.atk = null; k.cdT = 0;
    k.stunT = Math.max(k.stunT, t);
    if (k.carry != null) {
      const o = getP(g, k.carry);
      k.carry = null;
      if (o) { o.carriedBy = null; o.state = 'ok'; o.health = 1; o.hasteT = 1.5; o.invT = 1.5; const pos = moveActor(g.map, k.x + Math.cos(k.yaw) * 0.9, k.z - Math.sin(k.yaw) * 0.9, C.SURV_R); o.x = pos.x; o.z = pos.z; ev(g, { type: 'wiggleFree', id: o.id }); }
    }
    ev(g, { type: 'stun', id: k.id, why });
  }

  // ---------- entrées ----------
  function setInput(g, id, inp) { const p = getP(g, id); if (p && !p.isBot) p.inp = inp; }

  function applyMove(g, p, dt, inp) {
    const r = p.role === 'killer' ? C.KILL_R : C.SURV_R;
    if (!canMove(p)) { p.spd = 0; return; }
    p.run = !!inp.run; p.crouch = !!inp.crouch && p.state === 'ok';
    let dx, dz;
    const sp = moveSpeed(p);
    if (inp.claim) {
      dx = inp.x - p.x; dz = inp.z - p.z;
      const max = sp * dt * 1.3 + 0.02, d = Math.hypot(dx, dz);
      if (d > 3.5) { dx = 0; dz = 0; } // trop loin : on ignore, le client sera corrigé
      else if (d > max) { dx *= max / d; dz *= max / d; }
    } else {
      dx = (inp.mx || 0) * sp * dt; dz = (inp.mz || 0) * sp * dt;
    }
    const ox = p.x, oz = p.z;
    const pos = moveActor(g.map, p.x + dx, p.z + dz, r);
    p.x = pos.x; p.z = pos.z;
    const moved = Math.hypot(p.x - ox, p.z - oz) / dt;
    p.spd = p.spd * 0.6 + moved * 0.4;
    if (inp.yaw !== undefined && Number.isFinite(inp.yaw)) p.yaw = inp.yaw;
  }

  // ---------- simulation ----------
  function step(g, dt) {
    g.t += dt;
    if (g.phase === 'intro') { g.introT -= dt; if (g.introT <= 0) { g.phase = 'play'; ev(g, { type: 'begin' }); } return; }
    if (g.phase === 'end') return;
    const m = g.map;
    const k = killerOf(g);

    for (const p of g.players) {
      let inp = p.inp || {};
      if (p.isBot) inp = p.role === 'killer' ? botKiller(g, p, dt) : botSurvivor(g, p, dt);
      tickPlayer(g, p, dt, inp);
    }

    // générateurs
    for (const gen of m.gens) {
      if (gen.done || gen.blocked) continue;
      const reps = g.players.filter((p) => p.act && p.act.type === 'repair' && p.act.target === gen.id);
      if (reps.length) {
        const eff = 1 - 0.12 * (reps.length - 1);
        gen.progress += (dt / C.GEN_TIME) * eff * reps.length;
        gen.regress = false;
        for (const r of reps) r.score += dt * 6;
      } else if (gen.regress) {
        gen.progress = Math.max(0, gen.progress - dt / 240);
        if (gen.progress <= 0) gen.regress = false;
      }
      if (gen.progress >= 1) {
        gen.progress = 1; gen.done = true; g.gensDone++;
        for (const r of reps) cancelAct(g, r);
        ev(g, { type: 'genDone', id: gen.id, left: Math.max(0, C.GENS_NEEDED - g.gensDone) });
        if (g.gensDone >= C.GENS_NEEDED && !g.gatesPowered) {
          g.gatesPowered = true; g.collapse = C.COLLAPSE;
          for (const o of m.gens) if (!o.done) { o.blocked = true; for (const p of g.players) if (p.act && p.act.type === 'repair' && p.act.target === o.id) cancelAct(g, p); }
          ev(g, { type: 'gatesPowered' });
        }
      }
    }

    // traces et bruits
    for (const s of survivors(g)) {
      if (s.state === 'ok' && (s.spd > 3.2) && !s.vault) {
        s.markT -= dt;
        if (s.markT <= 0) { s.markT = 0.32; g.marks.push({ x: s.x + (Math.random() - 0.5) * 0.6, z: s.z + (Math.random() - 0.5) * 0.6, t: g.t, r: Math.random() * 6.28 }); }
      }
    }
    while (g.marks.length && g.t - g.marks[0].t > 8) g.marks.shift();
    while (g.noise.length && g.t - g.noise[0].t > 5) g.noise.shift();

    // effondrement
    if (g.collapse > 0) {
      g.collapse -= dt;
      if (g.collapse <= 0) {
        for (const s of survivors(g)) if (['ok', 'dying', 'carried', 'hooked'].includes(s.state)) killSurvivor(g, s, 'mort');
      }
    }

    // fin de partie
    const alive = survivors(g).filter((s) => ['ok', 'dying', 'carried', 'hooked'].includes(s.state));
    if (!alive.length) {
      g.phase = 'end';
      ev(g, { type: 'end', results: results(g) });
    }
  }

  function killSurvivor(g, s, why) {
    if (s.act) cancelAct(g, s);
    if (s.state === 'hooked') { const h = g.map.hooks[s.hookId]; if (h) h.occ = null; }
    if (s.state === 'carried') { const k = getP(g, s.carriedBy); if (k) k.carry = null; }
    s.state = 'dead'; s.result = why;
    ev(g, { type: 'death', id: s.id, why });
  }

  function results(g) {
    const surv = survivors(g);
    const killed = surv.filter((s) => s.state === 'dead').length;
    return {
      killer: killerOf(g) ? { id: killerOf(g).id, name: killerOf(g).name, kills: killed, score: Math.round(killerOf(g).score) } : null,
      survivors: surv.map((s) => ({ id: s.id, name: s.name, char: s.char, result: s.state === 'escaped' ? 'échappé' : s.result || 'mort', score: Math.round(s.score) })),
      time: Math.round(g.t),
    };
  }

  function tickPlayer(g, p, dt, inp) {
    const m = g.map;
    // fronts montants (compteurs envoyés par le client)
    const spaceEdge = inp.bot ? !!inp.space : (inp.space | 0) !== p.lastSpace;
    const atkEdge = inp.bot ? !!inp.attack : (inp.attack | 0) !== p.lastAtk;
    if (!inp.bot) { p.lastSpace = inp.space | 0; p.lastAtk = inp.attack | 0; }

    if (p.role === 'survivor') {
      p.hasteT = Math.max(0, p.hasteT - dt);
      p.invT = Math.max(0, p.invT - dt);
      if (p.state === 'dead' || p.state === 'escaped') return;
      if (p.state === 'hooked') {
        p.hookT -= dt;
        if (p.hookT <= 0) {
          p.hookStage++;
          if (p.hookStage >= 3) { m.hooks[p.hookId].occ = null; p.state = 'dead'; p.result = 'sacrifié'; ev(g, { type: 'sacrifice', id: p.id, hook: p.hookId }); }
          else { p.hookT = C.HOOK_T2; ev(g, { type: 'struggle', id: p.id }); }
        }
        return;
      }
      if (p.state === 'carried') {
        const k = getP(g, p.carriedBy);
        if (!k) { p.state = 'dying'; p.carriedBy = null; return; }
        p.x = k.x; p.z = k.z; p.yaw = k.yaw;
        if (p.isBot) p.wiggle += dt / (C.WIGGLE_T / 0.7);
        else if ((inp.wiggle | 0) !== p.lastWig) { p.wiggle += Math.min(4, Math.abs((inp.wiggle | 0) - p.lastWig)) * 0.018; p.lastWig = inp.wiggle | 0; }
        if (p.wiggle >= 1) stunKiller(g, k, C.STUN_WIGGLE, 'wiggle');
        return;
      }
      if (p.state === 'dying') {
        p.bleed -= dt * (p.healProg > 0 ? 0.3 : 1);
        if (p.bleed <= 0) { killSurvivor(g, p, 'mort'); return; }
      }
      // évasion
      if (p.state === 'ok' && (Math.abs(p.x) > m.half + 1.8 || Math.abs(p.z) > m.half + 1.8)) {
        p.state = 'escaped'; p.result = 'échappé'; p.score += 1000;
        if (p.act) cancelAct(g, p);
        ev(g, { type: 'escape', id: p.id });
        return;
      }
    } else {
      p.stunT = Math.max(0, p.stunT - dt);
      p.cdT = Math.max(0, p.cdT - dt);
    }

    // saut d'obstacle
    if (p.vault) {
      const v = p.vault;
      v.t += dt;
      const u = clamp(v.t / v.dur, 0, 1);
      p.x = v.sx + (v.ex - v.sx) * u; p.z = v.sz + (v.ez - v.sz) * u;
      if (u >= 1) { p.vault = null; const pos = moveActor(m, p.x, p.z, p.role === 'killer' ? C.KILL_R : C.SURV_R); p.x = pos.x; p.z = pos.z; }
      p.spd = 0;
      return;
    }

    // attaque du tueur
    if (p.role === 'killer') {
      if (p.atk) {
        p.atk.t += dt;
        if (p.atk.t < C.LUNGE_T) {
          const f = fwd(p.yaw);
          if (inp.bot || !inp.claim) {
            const pos = moveActor(m, p.x + f.x * C.LUNGE * dt, p.z + f.z * C.LUNGE * dt, C.KILL_R);
            p.x = pos.x; p.z = pos.z;
          }
          for (const s of survivors(g)) {
            if (s.state !== 'ok' || s.invT > 0) continue;
            const dx = s.x - p.x, dz = s.z - p.z, d = Math.hypot(dx, dz);
            if (d > 2.0) continue;
            if (Math.abs(angDiff(yawTo(dx, dz), p.yaw)) > (d < 0.9 ? 1.4 : 0.62)) continue;
            if (!los(m, p.x, p.z, s.x, s.z)) continue;
            hurt(g, p, s);
            p.atk = null; p.cdT = 2.7;
            break;
          }
          if (p.atk && inp.claim && !inp.bot) applyMove(g, p, dt, inp);
          if (p.atk && p.atk.t >= C.LUNGE_T) { p.atk = null; p.cdT = 1.5; ev(g, { type: 'miss', id: p.id }); }
        }
        return;
      }
      if (atkEdge && p.stunT <= 0 && !p.act && p.cdT <= 0 && p.carry == null) {
        p.atk = { t: 0 };
        ev(g, { type: 'swing', id: p.id });
        return;
      }
    }

    // actions maintenues
    if (p.act) {
      const a = p.act;
      a.t += dt;
      const auto = AUTO_ACTS.includes(a.type);
      let still = auto || (inp.interact && p.state === 'ok');
      if (still && a.type !== 'drop') {
        const it = findInteraction(g, p, a.type);
        still = !!(it && it.target === a.target) || (a.type === 'repair' && findInteraction(g, p, 'repair'));
        if (a.type === 'repair' && it && it.target !== a.target) still = false;
      }
      if (!still) { cancelAct(g, p); }
      else {
        if (a.type === 'heal') {
          const o = getP(g, a.target);
          o.healProg += dt / C.HEAL_TIME;
          p.score += dt * 5;
          if (o.healProg >= 1) {
            o.healProg = 0;
            if (o.state === 'dying') { o.state = 'ok'; o.health = 1; } else o.health = 2;
            ev(g, { type: 'healed', id: o.id, by: p.id });
            p.act = null;
          }
        } else if (a.type === 'gate') {
          const gt = m.gates[a.target];
          gt.progress += dt / C.GATE_TIME;
          if (gt.progress >= 1) {
            gt.progress = 1; gt.open = true;
            const c = m.colliders[gt.door]; c.active = false; refreshCollider(m, c);
            ev(g, { type: 'gateOpen', id: gt.id });
            for (const o of survivors(g)) if (o.act && o.act.type === 'gate' && o.act.target === gt.id) o.act = null;
          }
        } else if (a.type === 'repair') {
          // tests d'habileté
          if (p.skill) {
            p.skill.t += dt;
            let res = null;
            if (p.isBot) { if (p.skill.t > 0.9) { const r = Math.random(); res = r < 0.12 ? 'great' : r < 0.9 ? 'good' : 'miss'; } }
            else if (inp.skill && inp.skill.id === p.skill.id) res = inp.skill.res;
            if (!res && p.skill.t > 2.4) res = 'miss';
            if (res) {
              const gen = m.gens[a.target];
              p.skill = null;
              if (res === 'great') { gen.progress = Math.min(0.999, gen.progress + 0.015); p.score += 50; }
              if (res === 'miss') {
                gen.progress = Math.max(0, gen.progress - 0.1); gen.blowT = g.t;
                g.noise.push({ x: gen.x, z: gen.z, t: g.t, kind: 'gen' });
                ev(g, { type: 'genBlow', id: gen.id, by: p.id });
                cancelAct(g, p);
                return;
              }
            }
          } else {
            p.skillCD -= dt;
            if (p.skillCD <= 0) {
              p.skillCD = 4 + Math.random() * 7;
              p.skill = { id: g.skillSeq++, t: 0, zone: 0.55 + Math.random() * 0.3 };
              ev(g, { type: 'skill', to: p.id, sid: p.skill.id, zone: p.skill.zone });
            }
          }
        }
        if (p.act && a.dur > 0 && a.t >= a.dur) finishAct(g, p);
      }
      p.spd = 0;
      return;
    }

    // Espace : palette / saut
    if (spaceEdge) {
      const sp = findSpace(g, p);
      if (sp) {
        if (sp.type === 'drop') { startAct(g, p, sp); return; }
        if (sp.type === 'vault') {
          const o = sp.obs === 'window' ? m.windows[sp.target] : m.pallets[sp.target];
          const l = obsLocal(o, p);
          const facing = Math.abs(angDiff(p.yaw, yawTo(o.x - p.x, o.z - p.z))) < 0.9;
          startVault(g, p, sp, p.role === 'survivor' && p.spd > 3.0 && facing && Math.abs(l.z) > 0.45);
          return;
        }
        if (sp.type === 'break') { startAct(g, p, sp); return; }
      }
    }
    if (inp.interact) {
      const it = findInteraction(g, p, inp.want);
      if (it) { startAct(g, p, it); p.spd = 0; return; }
    }
    applyMove(g, p, dt, inp);
  }

  // ---------- IA ----------
  function botBase(p) {
    if (!p.bot) p.bot = { path: null, pi: 0, goal: null, replan: 0, think: 0, mode: 'idle', seen: -99, lastX: p.x, lastZ: p.z, stuckT: 0, target: null, memX: 0, memZ: 0, wander: null, react: 0, want: null, patrol: null };
    return p.bot;
  }
  function goTo(g, p, b, x, z, dt) {
    b.replan -= dt;
    if (!b.goal || dist(b.goal.x, b.goal.z, x, z) > 1.2 || b.replan <= 0 || !b.path) {
      b.goal = { x, z };
      b.path = findPath(g.map, p.x, p.z, x, z, p.role);
      b.pi = 0;
      b.replan = 0.9 + Math.random() * 0.4;
    }
    if (!b.path || !b.path.length) {
      const d = dist(p.x, p.z, x, z) || 1;
      return { mx: (x - p.x) / d, mz: (z - p.z) / d, near: d < 0.5 };
    }
    while (b.pi < b.path.length - 1 && dist(p.x, p.z, b.path[b.pi].x, b.path[b.pi].z) < 0.55) b.pi++;
    const wp = b.path[b.pi];
    const d = dist(p.x, p.z, wp.x, wp.z);
    // obstacle franchissable devant ?
    let space = false, brk = null;
    const look = b.path.slice(b.pi, b.pi + 2);
    if (look.some((q) => q.v >= 2)) {
      const sp = findSpace(g, p);
      if (sp) {
        if (sp.type === 'vault') {
          const o = sp.obs === 'window' ? g.map.windows[sp.target] : g.map.pallets[sp.target];
          const l = obsLocal(o, p);
          const lw = obsLocal(o, { x: look[look.length - 1].x, z: look[look.length - 1].z });
          if (Math.sign(l.z) !== Math.sign(lw.z) || Math.abs(lw.z) < 0.5) space = true;
        } else if (sp.type === 'break') brk = sp;
      }
    }
    const dd = dist(p.x, p.z, x, z);
    return { mx: d > 0.01 ? (wp.x - p.x) / d : 0, mz: d > 0.01 ? (wp.z - p.z) / d : 0, near: dd < 0.6, space, brk };
  }
  function stuckCheck(p, b, dt, trying) {
    if (!trying) { b.stuckT = 0; b.lastX = p.x; b.lastZ = p.z; return false; }
    b.stuckT += dt;
    if (b.stuckT > 1.4) {
      const moved = dist(p.x, p.z, b.lastX, b.lastZ);
      b.stuckT = 0; b.lastX = p.x; b.lastZ = p.z;
      if (moved < 0.35) { b.path = null; b.replan = 0; return true; }
    }
    return false;
  }
  function faceMove(p, mv, dt) {
    if (Math.abs(mv.mx) + Math.abs(mv.mz) > 0.01) {
      const target = yawTo(mv.mx, mv.mz);
      p.yaw += angDiff(target, p.yaw) * Math.min(1, dt * 10);
    }
  }

  function botSurvivor(g, p, dt) {
    const b = botBase(p), m = g.map, k = killerOf(g);
    const out = { bot: true, mx: 0, mz: 0, run: false, crouch: false, interact: false, space: false, want: null };
    if (p.state !== 'ok' && p.state !== 'dying') return out;
    const kd = k ? dist(p.x, p.z, k.x, k.z) : 99;
    const sees = k && kd < 22 && los(m, p.x + 0, p.z, k.x, k.z);
    const kChasing = k && k.carry == null && k.stunT <= 0;
    if (k && sees && kChasing && (kd < 13 || (kd < 18 && Math.abs(angDiff(k.yaw, yawTo(p.x - k.x, p.z - k.z))) < 0.5))) b.seen = g.t;
    const fleeing = kChasing && (g.t - b.seen < 3.5 || kd < 6);

    if (p.state === 'dying') {
      // ramper vers un coéquipier, loin du tueur
      const mate = survivors(g).filter((o) => o !== p && o.state === 'ok').sort((a, c) => dist(a.x, a.z, p.x, p.z) - dist(c.x, c.z, p.x, p.z))[0];
      let tx = p.x, tz = p.z;
      if (k && kd < 14) { tx = p.x + (p.x - k.x); tz = p.z + (p.z - k.z); }
      else if (mate) { tx = mate.x; tz = mate.z; }
      const mv = goTo(g, p, b, clamp(tx, -40, 40), clamp(tz, -40, 40), dt);
      if (dist(p.x, p.z, tx, tz) > 1.5) { out.mx = mv.mx; out.mz = mv.mz; }
      faceMove(p, out, dt);
      return out;
    }

    // en action : continuer sauf danger
    if (p.act) {
      if (fleeing && p.act.type !== 'drop') { out.interact = false; }
      else {
        out.interact = true; out.want = p.act.type;
        if (p.act.type === 'heal') { const o = getP(g, p.act.target); if (!o || (o.state !== 'dying' && o.health >= 2)) out.interact = false; }
        return out;
      }
    }

    if (fleeing) {
      b.mode = 'flee';
      out.run = true;
      // palette entre nous ?
      for (const pl of m.pallets) {
        if (pl.state !== 'up') continue;
        const lp = obsLocal(pl, p), lk = obsLocal(pl, k);
        if (Math.abs(lp.x) < pl.hw + 0.2 && Math.abs(lp.z) < 1.25 && Math.sign(lp.z) !== Math.sign(lk.z) && kd < 4.2 && Math.abs(lk.x) < 3) { out.space = true; return out; }
      }
      // choix d'une destination : palette ou fenêtre du bon côté, sinon loin du tueur
      if (!b.target || g.t > b.target.until || dist(p.x, p.z, b.target.x, b.target.z) < 1.0) {
        let best = null, bs = -1e9;
        const opts = [];
        for (const pl of m.pallets) if (pl.state === 'up' || pl.state === 'down') opts.push({ o: pl, kind: 'pallet' });
        for (const w of m.windows) opts.push({ o: w, kind: 'window' });
        for (const op of opts) {
          const d = dist(p.x, p.z, op.o.x, op.o.z);
          if (d > 16 || d < 1.2) continue;
          const lk = obsLocal(op.o, k);
          const side = obsLocal(op.o, p).z >= 0 ? 1 : -1;
          const far = toWorld(op.o.x, op.o.z, op.o.rot, 0, -side * 1.6);
          const kTo = dist(k.x, k.z, op.o.x, op.o.z);
          if (kTo < d + 1.5) continue; // le tueur y arrive avant
          let s = 10 - d + (op.kind === 'pallet' && op.o.state === 'up' ? 4 : 1) + (Math.sign(lk.z) === side ? 3 : -2);
          if (s > bs) { bs = s; best = { x: far.x, z: far.z, until: g.t + 3.5 }; }
        }
        if (!best) {
          for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2, r = 8 + Math.random() * 8;
            const x = clamp(p.x + Math.cos(a) * r, -m.half + 3, m.half - 3), z = clamp(p.z + Math.sin(a) * r, -m.half + 3, m.half - 3);
            const ci = cellIdx(m, x, z);
            if (ci < 0 || m.grid.cells[ci] === 1) continue;
            const s = dist(x, z, k.x, k.z) - dist(x, z, p.x, p.z) * 0.3;
            if (s > bs) { bs = s; best = { x, z, until: g.t + 2.2 }; }
          }
        }
        b.target = best || { x: p.x - (k.x - p.x), z: p.z - (k.z - p.z), until: g.t + 1.5 };
      }
      const mv = goTo(g, p, b, b.target.x, b.target.z, dt);
      out.mx = mv.mx; out.mz = mv.mz;
      if (mv.space) out.space = true;
      if (stuckCheck(p, b, dt, true)) b.target = null;
      faceMove(p, out, dt);
      return out;
    }
    b.target = null;

    // quelqu'un me soigne : ne pas bouger
    if (survivors(g).some((o) => o.act && o.act.type === 'heal' && o.act.target === p.id)) return out;

    // portes alimentées : ouvrir / sortir
    let goal = null;
    if (g.gatesPowered) {
      const openG = m.gates.find((gt) => gt.open);
      if (openG) goal = { x: openG.x + openG.nx * 4.5, z: openG.z + openG.nz * 4.5, type: null, run: true };
      else {
        const gt = m.gates.slice().sort((a, c) => dist(p.x, p.z, a.lever.x, a.lever.z) - dist(p.x, p.z, c.lever.x, c.lever.z))[0];
        goal = { x: gt.lever.x - gt.nx * 0.5, z: gt.lever.z - gt.nz * 0.5, type: 'gate', run: true };
      }
    }
    // sauvetage
    const hooked = survivors(g).filter((o) => o.state === 'hooked');
    if (!goal && hooked.length) {
      const o = hooked[0];
      const h = m.hooks[o.hookId];
      const closest = survivors(g).filter((s) => s.state === 'ok' && s.isBot).sort((a, c) => dist(a.x, a.z, h.ax, h.az) - dist(c.x, c.z, h.ax, h.az))[0];
      const kh = k ? dist(k.x, k.z, h.x, h.z) : 99;
      if (closest === p && (kh > 8 || o.hookT < 20)) {
        const ap = toWorld(h.x, h.z, h.rot, 0, 1.3);
        goal = { x: ap.x, z: ap.z, type: 'unhook', run: true };
      }
    }
    // soins
    if (!goal) {
      const hurtMate = survivors(g).filter((o) => o !== p && (o.state === 'dying' || (o.state === 'ok' && o.health === 1)) && dist(o.x, o.z, p.x, p.z) < (o.state === 'dying' ? 30 : 9) && (!k || dist(o.x, o.z, k.x, k.z) > 12))[0];
      if (hurtMate && !(hurtMate.isBot === false && hurtMate.state === 'ok' && hurtMate.spd > 0.5)) goal = { x: hurtMate.x, z: hurtMate.z, type: 'heal', run: hurtMate.state === 'dying', stopAt: 1.1 };
    }
    // réparation
    if (!goal) {
      let best = null, bs = 1e9;
      for (const gen of m.gens) {
        if (gen.done || gen.blocked) continue;
        if (!gen.slots.some((s) => s === null || s === p.id)) continue;
        let s = dist(p.x, p.z, gen.x, gen.z) - gen.progress * 25;
        if (k && dist(k.x, k.z, gen.x, gen.z) < 14) s += 40;
        if (g.t - gen.blowT < 6) s += 25;
        if (b.patrol === gen.id) s -= 6;
        if (s < bs) { bs = s; best = gen; }
      }
      if (best) { b.patrol = best.id; goal = { x: best.x, z: best.z, type: 'repair', run: dist(p.x, p.z, best.x, best.z) > 25, stopAt: 1.5 }; }
    }
    if (!goal) {
      if (!b.wander || dist(p.x, p.z, b.wander.x, b.wander.z) < 1.5) b.wander = { x: (Math.random() - 0.5) * 70, z: (Math.random() - 0.5) * 70 };
      goal = { x: b.wander.x, z: b.wander.z };
    }
    // si on a l'interaction disponible, on la lance
    if (goal.type) {
      const it = findInteraction(g, p, goal.type);
      if (it && (goal.type !== 'heal' || dist(p.x, p.z, goal.x, goal.z) < 1.5)) { out.interact = true; out.want = goal.type; return out; }
    }
    const dg = dist(p.x, p.z, goal.x, goal.z);
    if (dg > (goal.stopAt || 0.6) * 0.6) {
      const mv = goTo(g, p, b, goal.x, goal.z, dt);
      out.mx = mv.mx; out.mz = mv.mz; if (mv.space) out.space = true;
      stuckCheck(p, b, dt, true);
    }
    const kNear = k && kd < 24 && !sees;
    out.run = !!goal.run && !kNear;
    out.crouch = kNear && kd < 16 && !goal.run;
    if (goal.type === 'heal' && dg < 1.4) { out.mx = 0; out.mz = 0; out.interact = true; out.want = 'heal'; }
    faceMove(p, out, dt);
    return out;
  }

  function botKiller(g, p, dt) {
    const b = botBase(p), m = g.map;
    const out = { bot: true, mx: 0, mz: 0, interact: false, space: false, attack: false, want: null };
    if (p.stunT > 0 || p.vault) return out;
    if (p.act) { out.interact = true; out.want = p.act.type; return out; }

    // porte une victime → crochet
    if (p.carry != null) {
      const free = m.hooks.filter((h) => h.occ === null);
      if (!b.hook || m.hooks[b.hook].occ !== null) b.hook = free.length ? free.sort((a, c) => dist(p.x, p.z, a.x, a.z) - dist(p.x, p.z, c.x, c.z))[0].id : null;
      if (b.hook != null) {
        const h = m.hooks[b.hook];
        if (dist(p.x, p.z, h.x, h.z) < 1.7) { out.interact = true; out.want = 'hook'; return out; }
        const mv = goTo(g, p, b, h.x, h.z, dt);
        out.mx = mv.mx; out.mz = mv.mz; if (mv.space) out.space = true;
        if (mv.brk) out.space = true;
        stuckCheck(p, b, dt, true);
        faceMove(p, out, dt);
      }
      return out;
    }

    // perception
    let target = null, td = 1e9;
    for (const s of survivors(g)) {
      if (s.state !== 'ok') continue;
      const d = dist(p.x, p.z, s.x, s.z);
      if (d > 30) continue;
      const hidden = s.crouch && inReeds(m, s.x, s.z) && d > 5;
      if (hidden) continue;
      const front = Math.abs(angDiff(yawTo(s.x - p.x, s.z - p.z), p.yaw)) < 1.25 || d < 7;
      if (!front && b.target !== s.id) continue;
      if (!los(m, p.x, p.z, s.x, s.z)) continue;
      const score = d - (s.health === 1 ? 4 : 0) - (b.target === s.id ? 6 : 0);
      if (score < td) { td = score; target = s; }
    }
    if (target) {
      if (b.target !== target.id) b.react = 0.55;
      b.target = target.id; b.memX = target.x; b.memZ = target.z; b.seen = g.t;
    }
    if (b.react > 0) { b.react -= dt; }

    // ramasser un survivant à terre
    const downed = survivors(g).filter((s) => s.state === 'dying').sort((a, c) => dist(p.x, p.z, a.x, a.z) - dist(p.x, p.z, c.x, c.z))[0];
    if (downed && (!target || dist(p.x, p.z, target.x, target.z) > 9 || dist(p.x, p.z, downed.x, downed.z) < 4)) {
      if (dist(p.x, p.z, downed.x, downed.z) < 1.4) { out.interact = true; out.want = 'pickup'; p.yaw = yawTo(downed.x - p.x, downed.z - p.z); return out; }
      const mv = goTo(g, p, b, downed.x, downed.z, dt);
      out.mx = mv.mx; out.mz = mv.mz; if (mv.space || mv.brk) out.space = true;
      stuckCheck(p, b, dt, true); faceMove(p, out, dt);
      return out;
    }

    if (b.target != null) {
      const s = getP(g, b.target);
      const lost = !s || s.state !== 'ok' || g.t - b.seen > 6;
      if (lost) { b.target = null; }
      else {
        const tx = target ? s.x : b.memX, tz = target ? s.z : b.memZ;
        const d = dist(p.x, p.z, tx, tz);
        if (target && d < 2.35 && b.react <= 0 && p.cdT <= 0 && !p.atk) {
          const want = yawTo(s.x - p.x + Math.sin(s.yaw) * s.spd * 0.25, s.z - p.z + Math.cos(s.yaw) * s.spd * 0.25);
          p.yaw += angDiff(want, p.yaw) * Math.min(1, dt * 14);
          if (Math.abs(angDiff(want, p.yaw)) < 0.35) out.attack = true;
          return out;
        }
        // suivre les traces si perdu de vue
        let gx = tx, gz = tz;
        if (!target) {
          const mk = g.marks.filter((mm) => dist(mm.x, mm.z, b.memX, b.memZ) < 7 && g.t - mm.t < 4).sort((a, c) => c.t - a.t)[0];
          if (mk) { b.memX = mk.x; b.memZ = mk.z; gx = mk.x; gz = mk.z; b.seen = Math.max(b.seen, g.t - 4); }
          if (dist(p.x, p.z, gx, gz) < 1.2 && !mk) b.target = null;
        }
        const mv = goTo(g, p, b, gx, gz, dt);
        if (target && d < 6 && los(m, p.x, p.z, tx, tz)) {
          const dd = d || 1;
          out.mx = (tx - p.x) / dd; out.mz = (tz - p.z) / dd;
          // la palette se trouve entre nous : la casser
          const sp = findSpace(g, p);
          if (sp && sp.type === 'break') out.space = true;
        } else { out.mx = mv.mx; out.mz = mv.mz; if (mv.space || mv.brk) out.space = true; }
        b.replan = Math.min(b.replan, 0.45);
        if (stuckCheck(p, b, dt, true)) { const sp = findSpace(g, p); if (sp) out.space = true; }
        faceMove(p, out, dt);
        return out;
      }
    }

    // bruits récents
    const noise = g.noise.filter((n) => g.t - n.t < 4 && dist(n.x, n.z, p.x, p.z) < 45).sort((a, c) => c.t - a.t)[0];
    if (noise && (!b.noiseGoal || b.noiseGoal.t !== noise.t)) b.noiseGoal = { x: noise.x, z: noise.z, t: noise.t };
    // traces fraîches proches
    if (!b.noiseGoal) {
      const mk = g.marks.filter((mm) => dist(mm.x, mm.z, p.x, p.z) < 14 && g.t - mm.t < 3).sort((a, c) => c.t - a.t)[0];
      if (mk) b.noiseGoal = { x: mk.x, z: mk.z, t: mk.t };
    }
    if (b.noiseGoal) {
      const d = dist(p.x, p.z, b.noiseGoal.x, b.noiseGoal.z);
      if (d < 2.0) b.noiseGoal = null;
      else {
        const mv = goTo(g, p, b, b.noiseGoal.x, b.noiseGoal.z, dt);
        out.mx = mv.mx; out.mz = mv.mz; if (mv.space) out.space = true;
        if (stuckCheck(p, b, dt, true)) b.noiseGoal = null;
        faceMove(p, out, dt);
        return out;
      }
    }

    // patrouille : générateurs avancés ; donner un coup si personne
    if (b.patrol == null || m.gens[b.patrol].done || m.gens[b.patrol].blocked || (b.patrolT && g.t > b.patrolT)) {
      const gens = m.gens.filter((x) => !x.done && !x.blocked);
      if (gens.length) {
        const pick = gens.map((x) => ({ x, s: x.progress * 40 - dist(p.x, p.z, x.x, x.z) * 0.5 + Math.random() * 14 })).sort((a, c) => c.s - a.s)[0].x;
        b.patrol = pick.id; b.patrolT = g.t + 25;
      } else {
        // portes alimentées : garder la porte la plus avancée
        const gt = m.gates.slice().sort((a, c) => c.progress - a.progress)[0];
        b.patrolPt = { x: gt.lever.x, z: gt.lever.z };
        b.patrol = null;
      }
    }
    let px, pz;
    if (b.patrol != null) { const gen = m.gens[b.patrol]; px = gen.x; pz = gen.z; }
    else if (b.patrolPt) { px = b.patrolPt.x; pz = b.patrolPt.z; }
    else { px = 0; pz = 0; }
    if (dist(p.x, p.z, px, pz) < 2.0) {
      const it = findInteraction(g, p, 'kick');
      if (it && b.patrol != null && m.gens[b.patrol].progress > 0.15) { out.interact = true; out.want = 'kick'; return out; }
      b.patrolT = g.t; // passer au suivant
      if (b.patrolPt) { const a = Math.random() * 6.28; b.patrolPt = { x: px + Math.cos(a) * 8, z: pz + Math.sin(a) * 8 }; }
    }
    const mv = goTo(g, p, b, px, pz, dt);
    out.mx = mv.mx; out.mz = mv.mz; if (mv.space || mv.brk) out.space = true;
    if (stuckCheck(p, b, dt, true)) { b.patrolT = g.t; }
    faceMove(p, out, dt);
    return out;
  }

  // ---------- réseau ----------
  function snapshot(g) {
    const m = g.map;
    return {
      t: Math.round(g.t * 100) / 100, phase: g.phase, introT: g.introT, gensDone: g.gensDone, gatesPowered: g.gatesPowered, collapse: g.collapse,
      players: g.players.map((p) => ({
        id: p.id, name: p.name, role: p.role, char: p.char, isBot: p.isBot,
        x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, yaw: Math.round(p.yaw * 1000) / 1000, spd: Math.round(p.spd * 10) / 10,
        run: p.run, crouch: p.crouch, state: p.state, health: p.health, hookStage: p.hookStage, hookT: p.hookT, hookId: p.hookId,
        bleed: p.bleed, healProg: p.healProg, hasteT: p.hasteT, invT: p.invT, wiggle: p.wiggle,
        act: p.act ? { type: p.act.type, target: p.act.target, t: p.act.t, dur: p.act.dur } : null,
        vault: p.vault ? { sx: p.vault.sx, sz: p.vault.sz, ex: p.vault.ex, ez: p.vault.ez, t: p.vault.t, dur: p.vault.dur, fast: p.vault.fast } : null,
        atk: p.atk ? { t: p.atk.t } : null, cdT: p.cdT, stunT: p.stunT, carry: p.carry, carriedBy: p.carriedBy, score: Math.round(p.score),
      })),
      gens: m.gens.map((x) => [Math.round(x.progress * 1000) / 1000, x.done ? 1 : 0, x.blocked ? 1 : 0, x.regress ? 1 : 0, Math.round(x.blowT * 10) / 10]),
      pallets: m.pallets.map((x) => x.state),
      gates: m.gates.map((x) => [Math.round(x.progress * 1000) / 1000, x.open ? 1 : 0]),
      hooks: m.hooks.map((x) => x.occ),
      marks: g.marks.map((x) => [Math.round(x.x * 10) / 10, Math.round(x.z * 10) / 10, Math.round(x.t * 10) / 10, Math.round(x.r * 10) / 10]),
    };
  }
  // applique un instantané à une « vue » cliente {map, players, ...}
  function applySnapshot(view, s) {
    const m = view.map;
    view.t = s.t; view.phase = s.phase; view.introT = s.introT; view.gensDone = s.gensDone; view.gatesPowered = s.gatesPowered; view.collapse = s.collapse;
    view.players = s.players;
    s.gens.forEach((a, i) => { const x = m.gens[i]; x.progress = a[0]; x.done = !!a[1]; x.blocked = !!a[2]; x.regress = !!a[3]; x.blowT = a[4]; });
    s.pallets.forEach((st, i) => {
      const pl = m.pallets[i];
      const wasDown = pl.state === 'down';
      pl.state = st;
      const c = m.colliders[pl.col];
      const on = st === 'down';
      if (on !== c.active) { c.active = on; }
      if (wasDown !== on) refreshCollider(m, c);
    });
    s.gates.forEach((a, i) => { const gt = m.gates[i]; gt.progress = a[0]; if (!!a[1] !== gt.open) { gt.open = !!a[1]; const c = m.colliders[gt.door]; c.active = !gt.open; refreshCollider(m, c); } });
    s.hooks.forEach((o, i) => { m.hooks[i].occ = o; });
    view.marks = s.marks.map((a) => ({ x: a[0], z: a[1], t: a[2], r: a[3] }));
  }

  function replaceWithBot(g, id) {
    const p = getP(g, id);
    if (!p) return;
    p.isBot = true; p.inp = null; p.bot = null;
    p.name = p.name + ' (bot)';
  }

  return {
    C, SURVIVORS, KILLER, BOT_NAMES, rng, buildMap, createGame, step, snapshot, applySnapshot, setInput, replaceWithBot,
    moveActor, moveSpeed, canMove, findInteraction, findSpace, los, getP, killerOf, survivors, toWorld, toLocal, yawTo, angDiff, fwd, dist, clamp, inReeds,
  };
});
