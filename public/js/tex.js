// Textures procédurales (canvas) : couleur + normales. Tout est généré au lancement.
import * as THREE from 'three';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function makeNoise(seed) {
  const R = rng(seed), N = 256, P = new Float32Array(N * N);
  for (let i = 0; i < P.length; i++) P[i] = R();
  const at = (x, y, px, py) => P[((((y % py) + py) % py) & 255) * N + ((((x % px) + px) % px) & 255)];
  const n = (x, y, per, perY) => {
    const py = perY || per;
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi, per, py), b = at(xi + 1, yi, per, py), c = at(xi, yi + 1, per, py), d = at(xi + 1, yi + 1, per, py);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  // fbm périodique : (u,v) dans [0,1), base = nombre de cellules
  const fbm = (u, v, base, oct = 5, sx = 1, sy = 1) => {
    let s = 0, amp = 0.5, norm = 0, f = 1;
    for (let o = 0; o < oct; o++) {
      const px = Math.max(1, Math.round(base * sx * f)), py = Math.max(1, Math.round(base * sy * f));
      s += amp * n(u * px, v * py, px, py); norm += amp; amp *= 0.5; f *= 2;
    }
    return s / norm;
  };
  return { n, fbm, R };
}
const mix = (a, b, t) => a + (b - a) * t;
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mixc = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

function canvas(size) { const c = document.createElement('canvas'); c.width = c.height = size; return c; }

function toTextures(size, colorFn, heightFn, opts = {}) {
  const c = canvas(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const h = heightFn(u, v);
    H[y * size + x] = h;
    const col = colorFn(u, v, h);
    const i = (y * size + x) * 4;
    img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (opts.post) opts.post(ctx, size);
  // normales (Sobel, bords repliés)
  const nc = canvas(size), nctx = nc.getContext('2d'), nimg = nctx.createImageData(size, size);
  const str = opts.normal || 2.5;
  const hh = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (hh(x + 1, y) - hh(x - 1, y)) * str, dy = (hh(x, y + 1) - hh(x, y - 1)) * str;
    let nx = -dx, ny = -dy, nz = 1 / Math.max(0.0001, 1);
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * size + x) * 4;
    nimg.data[i] = (nx * 0.5 + 0.5) * 255; nimg.data[i + 1] = (ny * 0.5 + 0.5) * 255; nimg.data[i + 2] = (nz * 0.5 + 0.5) * 255; nimg.data[i + 3] = 255;
  }
  nctx.putImageData(nimg, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(nc);
  for (const t of [map, normalMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
  return { map, normalMap };
}

export function makeTextures() {
  const T = {};
  const N = makeNoise(7);

  // sol : boue, mousse, herbe morte
  {
    const mud = hex(0x2b241a), moss = hex(0x29311d), dry = hex(0x4d4630), wet = hex(0x13110c), peat = hex(0x1e1912);
    T.ground = toTextures(1024, (u, v, h) => {
      const a = N.fbm(u, v, 6, 5), b = N.fbm(u + 0.37, v + 0.11, 10, 4), c = N.fbm(u, v, 48, 3);
      let col = mixc(mud, moss, sat((a - 0.45) * 3));
      col = mixc(col, dry, sat((b - 0.56) * 4) * 0.8);
      col = mixc(col, peat, sat((0.42 - a) * 4));
      col = mixc(col, wet, sat((h - 0.62) * 5) * 0.5);
      const k = 0.78 + c * 0.42;
      return [col[0] * k, col[1] * k, col[2] * k];
    }, (u, v) => N.fbm(u, v, 12, 5) * 0.7 + N.fbm(u, v, 64, 2) * 0.3, {
      normal: 3.2,
      post(ctx, s) {
        const R = rng(3);
        for (let i = 0; i < 9000; i++) {
          const x = R() * s, y = R() * s, l = 3 + R() * 9, a = R() * Math.PI * 2;
          const t = R();
          ctx.strokeStyle = t < 0.6 ? `rgba(92,84,58,${0.25 + R() * 0.35})` : `rgba(40,48,28,${0.3 + R() * 0.3})`;
          ctx.lineWidth = 0.6 + R() * 0.8;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
        }
        for (let i = 0; i < 260; i++) {
          const x = R() * s, y = R() * s, r = 1 + R() * 3;
          ctx.fillStyle = `rgba(20,18,14,${0.4 + R() * 0.3})`;
          ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.7, R() * 3, 0, Math.PI * 2); ctx.fill();
        }
      },
    });
  }
  // écorce
  {
    const d = hex(0x1d1914), l = hex(0x4a443a), lich = hex(0x55603d);
    T.bark = toTextures(256, (u, v, h) => {
      let col = mixc(d, l, h);
      col = mixc(col, lich, sat((N.fbm(u, v, 5, 3) - 0.62) * 5) * 0.7);
      return col;
    }, (u, v) => {
      const r = N.fbm(u, v, 6, 4, 6, 0.6);
      return Math.pow(Math.abs(Math.sin((u * 18 + r * 3) * Math.PI)), 0.4) * 0.6 + r * 0.4;
    }, { normal: 4 });
  }
  // planches grises patinées
  {
    const R = rng(11);
    const planks = []; for (let i = 0; i < 8; i++) planks.push({ tint: 0.75 + R() * 0.4, off: R() });
    const g0 = hex(0x3a342d), g1 = hex(0x6b6255), moss = hex(0x34402a);
    T.planks = toTextures(512, (u, v, h) => {
      const pi = Math.floor(u * 8), p = planks[pi];
      const fu = u * 8 - pi;
      const grain = N.fbm(u, v + p.off, 4, 4, 8, 0.5);
      let col = mixc(g0, g1, grain * p.tint);
      col = mixc(col, moss, sat((v - 0.78) * 5) * sat((N.fbm(u, v, 8, 3) - 0.4) * 3));
      if (fu < 0.04 || fu > 0.96) col = mixc(col, [12, 10, 8], 0.85);
      const nail = (Math.hypot(fu - 0.5, ((v * 4) % 1) - 0.12) < 0.03) ? 0.4 : 1;
      return [col[0] * nail, col[1] * nail, col[2] * nail];
    }, (u, v) => {
      const pi = Math.floor(u * 8), fu = u * 8 - pi;
      const edge = fu < 0.04 || fu > 0.96 ? 0 : 1;
      return edge * (0.6 + N.fbm(u, v + planks[pi].off, 4, 4, 8, 0.5) * 0.4);
    }, { normal: 3 });
  }
  // pierre de la scierie
  {
    const R = rng(21);
    const rows = 8, rowsData = [];
    for (let r = 0; r < rows; r++) { const cuts = [0]; let x = R() * 0.2; while (x < 1) { cuts.push(x); x += 0.16 + R() * 0.14; } cuts.push(1); rowsData.push({ cuts, tints: cuts.map(() => 0.7 + R() * 0.5) }); }
    const s0 = hex(0x3b3b36), s1 = hex(0x6a675c), grime = hex(0x26301f);
    const blockAt = (u, v) => {
      const r = Math.floor(v * rows), rd = rowsData[r], fv = v * rows - r;
      const uu = (u + (r % 2) * 0.08) % 1;
      let bi = 0; while (bi < rd.cuts.length - 1 && rd.cuts[bi + 1] < uu) bi++;
      const du = Math.min(uu - rd.cuts[bi], rd.cuts[bi + 1] - uu) * 8;
      return { tint: rd.tints[bi], mortar: Math.min(du, Math.min(fv, 1 - fv)) };
    };
    T.stone = toTextures(512, (u, v, h) => {
      const b = blockAt(u, v);
      let col = mixc(s0, s1, N.fbm(u, v, 8, 4) * b.tint);
      col = mixc(col, grime, sat((v - 0.55) * 2) * sat((N.fbm(u, v, 6, 3) - 0.35) * 2));
      if (b.mortar < 0.06) col = mixc(col, [28, 27, 24], 0.8);
      return col;
    }, (u, v) => { const b = blockAt(u, v); return sat(b.mortar * 12) * (0.7 + N.fbm(u, v, 16, 3) * 0.3); }, { normal: 4 });
  }
  // métal rouillé
  {
    const paint = hex(0x3c4239), rust = hex(0x6a3b1f), dark = hex(0x1d1a16);
    T.metal = toTextures(512, (u, v, h) => {
      const r = N.fbm(u, v, 5, 5);
      let col = mixc(paint, rust, sat((r - 0.48) * 4));
      col = mixc(col, dark, sat((N.fbm(u * 0.2 + 0.3, v, 3, 4, 8, 1) - 0.6) * 3) * 0.6);
      const k = 0.85 + N.fbm(u, v, 40, 2) * 0.3;
      return [col[0] * k, col[1] * k, col[2] * k];
    }, (u, v) => N.fbm(u, v, 5, 5) * 0.6 + N.fbm(u, v, 30, 2) * 0.4, { normal: 2.2 });
  }
  // béton
  {
    const c0 = hex(0x48463f), c1 = hex(0x76736a), st = hex(0x2a2a24);
    T.concrete = toTextures(512, (u, v) => {
      let col = mixc(c0, c1, N.fbm(u, v, 10, 5));
      col = mixc(col, st, sat((N.fbm(u, v * 0.3, 6, 4, 1, 4) - 0.55) * 3) * 0.7);
      return col;
    }, (u, v) => N.fbm(u, v, 24, 4), { normal: 2 });
  }
  // tourbe (mottes)
  {
    const p0 = hex(0x17120d), p1 = hex(0x3b2e20);
    T.peat = toTextures(256, (u, v, h) => mixc(p0, p1, h), (u, v) => N.fbm(u, v, 8, 5, 1, 2.5), { normal: 5 });
  }
  // tissu (multiplié par la couleur du matériau)
  {
    T.fabric = toTextures(256, (u, v, h) => { const k = 170 + h * 70; return [k, k, k]; }, (u, v) => {
      const w = (Math.sin(u * 256 * Math.PI) * Math.sin(v * 256 * Math.PI)) * 0.25 + 0.5;
      return w * 0.5 + N.fbm(u, v, 16, 3) * 0.5;
    }, { normal: 1.5 });
    T.burlap = toTextures(256, (u, v, h) => mixc(hex(0x4a3b28), hex(0x7b6644), h), (u, v) => {
      const a = Math.abs(Math.sin(u * 64 * Math.PI)), b = Math.abs(Math.sin(v * 64 * Math.PI));
      return (a * 0.5 + b * 0.5) * 0.6 + N.fbm(u, v, 8, 4) * 0.4;
    }, { normal: 3 });
    T.skin = toTextures(128, (u, v, h) => { const k = 205 + h * 50; return [k, k * 0.96, k * 0.93]; }, (u, v) => N.fbm(u, v, 16, 3), { normal: 0.6 });
  }
  // brume (alpha doux)
  {
    const s = 256, c = canvas(s), ctx = c.getContext('2d'), img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const u = x / s, v = y / s, r = Math.hypot(u - 0.5, v - 0.5) * 2;
      const n = N.fbm(u, v, 4, 5);
      const a = sat(1 - r) ** 1.6 * sat(n * 1.6 - 0.25);
      const i = (y * s + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a * 255;
    }
    ctx.putImageData(img, 0, 0);
    T.fog = new THREE.CanvasTexture(c);
  }
  // herbe (brins)
  {
    const s = 256, c = canvas(s), ctx = c.getContext('2d'), R = rng(5);
    for (let i = 0; i < 46; i++) {
      const x = 20 + R() * (s - 40), h = s * (0.45 + R() * 0.55), bend = (R() - 0.5) * 50, w = 3 + R() * 4;
      const t = R();
      ctx.fillStyle = t < 0.5 ? `rgb(${70 + R() * 30},${66 + R() * 20},${40})` : `rgb(${46},${56 + R() * 16},${30})`;
      ctx.beginPath(); ctx.moveTo(x - w, s); ctx.quadraticCurveTo(x + bend * 0.3, s - h * 0.6, x + bend, s - h); ctx.quadraticCurveTo(x + bend * 0.3 + w * 0.3, s - h * 0.6, x + w, s); ctx.fill();
    }
    T.grass = new THREE.CanvasTexture(c); T.grass.colorSpace = THREE.SRGBColorSpace;
  }
  // roseaux
  {
    const s = 256, c = canvas(s), ctx = c.getContext('2d'), R = rng(9);
    for (let i = 0; i < 26; i++) {
      const x = 16 + R() * (s - 32), h = s * (0.6 + R() * 0.4), bend = (R() - 0.5) * 30;
      ctx.strokeStyle = `rgb(${88 + R() * 30},${78 + R() * 20},${52})`; ctx.lineWidth = 2 + R() * 2;
      ctx.beginPath(); ctx.moveTo(x, s); ctx.quadraticCurveTo(x, s - h * 0.5, x + bend, s - h); ctx.stroke();
      if (R() < 0.45) { ctx.fillStyle = 'rgb(58,40,26)'; ctx.beginPath(); ctx.ellipse(x + bend * 0.92, s - h * 0.93, 4, 14, bend * 0.01, 0, Math.PI * 2); ctx.fill(); }
    }
    T.reed = new THREE.CanvasTexture(c); T.reed.colorSpace = THREE.SRGBColorSpace;
  }
  // traces de course (vues par le tueur)
  {
    const s = 128, c = canvas(s), ctx = c.getContext('2d'), R = rng(13);
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.6 + R() * 0.4})`; ctx.lineWidth = 2 + R() * 3; ctx.lineCap = 'round';
      const y = 30 + i * 16 + R() * 6;
      ctx.beginPath(); ctx.moveTo(10 + R() * 20, y); ctx.bezierCurveTo(50, y - 10 + R() * 20, 80, y + R() * 16 - 8, 110 + R() * 10, y + R() * 10 - 5); ctx.stroke();
    }
    T.scratch = new THREE.CanvasTexture(c);
  }
  return T;
}

export function repeatTex(set, rx, ry) {
  const out = {};
  for (const k of ['map', 'normalMap']) { const t = set[k].clone(); t.needsUpdate = true; t.repeat.set(rx, ry); out[k] = t; }
  return out;
}
