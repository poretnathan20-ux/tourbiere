// Sons synthétisés (WebAudio) : rien à télécharger.
let ctx = null, master = null, sfxBus = null, musicBus = null;
const S = { ready: false };

function noiseBuffer(sec, brown) {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return b;
}
let whiteBuf, brownBuf;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = 0.8; master.connect(ctx.destination);
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.connect(master);
  sfxBus = ctx.createGain(); sfxBus.connect(comp);
  musicBus = ctx.createGain(); musicBus.gain.value = 0.9; musicBus.connect(comp);
  whiteBuf = noiseBuffer(2, false); brownBuf = noiseBuffer(4, true);
  buildAmbient(); buildHeart(); buildChase(); buildGenLoop();
  S.ready = true;
}
export function setMasterVolume(v) { if (master) master.gain.value = v; }

// vent + grenouilles lointaines
let wind;
function buildAmbient() {
  const src = ctx.createBufferSource(); src.buffer = brownBuf; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
  const g = ctx.createGain(); g.gain.value = 0.22;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 180; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
  src.connect(lp); lp.connect(g); g.connect(musicBus); src.start();
  wind = g;
  const frog = () => {
    if (!ctx) return;
    if (S.ambientOn !== false) {
      const t = ctx.currentTime, n = 2 + Math.floor(Math.random() * 4), f = 90 + Math.random() * 60;
      const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 2 - 1; pan.connect(musicBus);
      for (let i = 0; i < n; i++) {
        const o = ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(f, t + i * 0.16); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + i * 0.16 + 0.09);
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 3;
        const e = ctx.createGain(); e.gain.setValueAtTime(0, t + i * 0.16); e.gain.linearRampToValueAtTime(0.035, t + i * 0.16 + 0.015); e.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.12);
        o.connect(bp); bp.connect(e); e.connect(pan); o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.14);
      }
    }
    setTimeout(frog, 2500 + Math.random() * 7000);
  };
  setTimeout(frog, 3000);
}

// cœur qui bat (rayon de terreur)
let heart = { level: 0, next: 0, beat: 0 };
function buildHeart() {
  const tick = () => {
    if (!ctx) return;
    const L = heart.level;
    if (L > 0.02) {
      const t = ctx.currentTime;
      const thump = (when, vol) => {
        const o = ctx.createOscillator(); o.frequency.setValueAtTime(70, when); o.frequency.exponentialRampToValueAtTime(38, when + 0.14);
        const g = ctx.createGain(); g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(vol, when + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.22);
        o.connect(g); g.connect(musicBus); o.start(when); o.stop(when + 0.25);
      };
      thump(t, 0.55 * L); thump(t + 0.2, 0.38 * L);
      heart.beat = 1;
    }
    const interval = 1.15 - Math.min(1, L) * 0.62;
    setTimeout(tick, interval * 1000);
  };
  setTimeout(tick, 500);
}
export function setHeart(level) { heart.level = Math.max(0, Math.min(1, level)); }
export function beatPulse(dt) { heart.beat = Math.max(0, heart.beat - dt * 3.2); return heart.beat; }

// poursuite : bourdon dissonant + trémolo
let chase;
function buildChase() {
  const g = ctx.createGain(); g.gain.value = 0;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 2;
  const trem = ctx.createGain(); trem.gain.value = 0.6;
  const tl = ctx.createOscillator(); tl.frequency.value = 7.5; const tlg = ctx.createGain(); tlg.gain.value = 0.4; tl.connect(tlg); tlg.connect(trem.gain); tl.start();
  for (const f of [55, 58.3, 82.4, 164.8 * 1.06]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const og = ctx.createGain(); og.gain.value = 0.12; o.connect(og); og.connect(trem); o.start(); }
  trem.connect(lp); lp.connect(g); g.connect(musicBus);
  chase = g;
}
export function setChase(v) { if (chase) chase.gain.setTargetAtTime(v * 0.32, ctx.currentTime, 0.4); }

// générateur proche
let genLoop;
function buildGenLoop() {
  const src = ctx.createBufferSource(); src.buffer = whiteBuf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 220; bp.Q.value = 1.4;
  const am = ctx.createGain(); am.gain.value = 0.5;
  const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 16; const lg = ctx.createGain(); lg.gain.value = 0.5; lfo.connect(lg); lg.connect(am.gain); lfo.start();
  const hum = ctx.createOscillator(); hum.type = 'triangle'; hum.frequency.value = 48; const hg = ctx.createGain(); hg.gain.value = 0.25; hum.connect(hg); hum.start();
  const g = ctx.createGain(); g.gain.value = 0;
  src.connect(bp); bp.connect(am); am.connect(g); hg.connect(g); g.connect(sfxBus); src.start();
  genLoop = g;
}
export function setGenLoop(v) { if (genLoop) genLoop.gain.setTargetAtTime(v * 0.4, ctx.currentTime, 0.15); }

// ---------- effets ponctuels ----------
function env(node, t, a, peak, d) { const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); node.connect(g); return g; }
function out(node, vol = 1, pan = 0) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); const g = ctx.createGain(); g.gain.value = vol; node.connect(g); g.connect(p); p.connect(sfxBus); }
function noise(t, dur, type, freq, q) { const s = ctx.createBufferSource(); s.buffer = whiteBuf; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 1; s.connect(f); s.start(t); s.stop(t + dur + 0.05); return f; }

export function play(name, vol = 1, pan = 0, opt = {}) {
  if (!ctx || vol < 0.01) return;
  const t = ctx.currentTime;
  switch (name) {
    case 'step': { const n = noise(t, 0.08, 'lowpass', opt.heavy ? 260 : 600); out(env(n, t, 0.005, opt.heavy ? 0.9 : 0.35, 0.09), vol, pan); if (opt.heavy) { const o = ctx.createOscillator(); o.frequency.setValueAtTime(60, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.12); out(env(o, t, 0.005, 0.5, 0.14), vol, pan); o.start(t); o.stop(t + 0.2); } break; }
    case 'skillWarn': { const o = ctx.createOscillator(); o.frequency.value = 1560; out(env(o, t, 0.004, 0.25, 0.12), vol, pan); o.start(t); o.stop(t + 0.15); break; }
    case 'great': { for (const [f, d] of [[880, 0], [1318, 0.06]]) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; out(env(o, t + d, 0.005, 0.3, 0.35), vol, pan); o.start(t + d); o.stop(t + d + 0.4); } break; }
    case 'good': { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 660; out(env(o, t, 0.005, 0.2, 0.2), vol, pan); o.start(t); o.stop(t + 0.25); break; }
    case 'blow': { const n = noise(t, 0.7, 'lowpass', 900); out(env(n, t, 0.005, 1.0, 0.6), vol, pan); const n2 = noise(t + 0.05, 0.5, 'bandpass', 2400, 3); out(env(n2, t + 0.05, 0.005, 0.4, 0.4), vol, pan); const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.5); out(env(o, t, 0.005, 0.3, 0.5), vol, pan); o.start(t); o.stop(t + 0.6); break; }
    case 'genDone': { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(40, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.6); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; o.connect(f); out(env(f, t, 0.05, 0.6, 1.6), vol, pan); o.start(t); o.stop(t + 1.8); const n = noise(t, 0.3, 'highpass', 3000); out(env(n, t, 0.002, 0.3, 0.25), vol, pan); break; }
    case 'siren': { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(380, t); for (let i = 0; i < 6; i++) { o.frequency.linearRampToValueAtTime(520, t + i * 0.8 + 0.4); o.frequency.linearRampToValueAtTime(380, t + i * 0.8 + 0.8); } const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 2; o.connect(f); const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25, t + 0.3); g.gain.linearRampToValueAtTime(0.25, t + 4.4); g.gain.linearRampToValueAtTime(0, t + 4.8); f.connect(g); out(g, vol, pan); o.start(t); o.stop(t + 5); break; }
    case 'hit': { const n = noise(t, 0.2, 'lowpass', 1200); out(env(n, t, 0.002, 1, 0.18), vol, pan); const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.2); out(env(o, t, 0.002, 0.8, 0.25), vol, pan); o.start(t); o.stop(t + 0.3); scream(t + 0.03, vol, pan, opt.pitch || 1, 0.7); break; }
    case 'swing': { const n = noise(t, 0.3, 'bandpass', 900, 1.2); const f = n; out(env(f, t, 0.08, 0.45, 0.18), vol, pan); break; }
    case 'palletDrop': { const n = noise(t, 0.4, 'bandpass', 700, 1.5); out(env(n, t, 0.002, 1, 0.35), vol, pan); const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.25); out(env(o, t, 0.002, 0.9, 0.3), vol, pan); o.start(t); o.stop(t + 0.35); break; }
    case 'palletBreak': { for (let i = 0; i < 4; i++) { const tt = t + i * 0.06 + Math.random() * 0.04; const n = noise(tt, 0.15, 'bandpass', 900 + Math.random() * 800, 2); out(env(n, tt, 0.002, 0.8, 0.14), vol, pan); } break; }
    case 'vault': { const n = noise(t, 0.35, 'bandpass', opt.fast ? 1400 : 700, 1); out(env(n, t, 0.05, opt.fast ? 0.7 : 0.3, 0.25), vol, pan); if (opt.fast) { const n2 = noise(t + 0.25, 0.1, 'lowpass', 500); out(env(n2, t + 0.25, 0.002, 0.6, 0.1), vol, pan); } break; }
    case 'hook': { for (const f of [312, 471, 733, 1102]) { const o = ctx.createOscillator(); o.frequency.value = f; out(env(o, t, 0.002, 0.18, 1.4), vol, pan); o.start(t); o.stop(t + 1.5); } scream(t + 0.05, vol, pan, opt.pitch || 1, 1.4); break; }
    case 'stun': { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(90, t); o.frequency.linearRampToValueAtTime(70, t + 0.6); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400; o.connect(f); out(env(f, t, 0.02, 0.6, 0.7), vol, pan); o.start(t); o.stop(t + 0.8); break; }
    case 'gateOpen': { const n = noise(t, 2.5, 'lowpass', 300); const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.7, t + 0.3); g.gain.linearRampToValueAtTime(0, t + 2.5); n.connect(g); out(g, vol, pan); break; }
    case 'death': { scream(t, vol, pan, opt.pitch || 1, 2.0); const o = ctx.createOscillator(); o.frequency.setValueAtTime(50, t + 0.3); out(env(o, t + 0.3, 0.3, 0.6, 2.5), vol, pan); o.start(t + 0.3); o.stop(t + 3.2); break; }
    case 'click': { const o = ctx.createOscillator(); o.frequency.value = 520; out(env(o, t, 0.002, 0.12, 0.05), vol, pan); o.start(t); o.stop(t + 0.08); break; }
    case 'begin': { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 41; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(120, t); f.frequency.linearRampToValueAtTime(900, t + 2.2); o.connect(f); const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 1.6); g.gain.exponentialRampToValueAtTime(0.001, t + 3.6); f.connect(g); out(g, vol, 0); o.start(t); o.stop(t + 3.7); break; }
    default: break;
  }
}
function scream(t, vol, pan, pitch, dur) {
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  const f0 = 380 * pitch;
  o.frequency.setValueAtTime(f0 * 0.8, t); o.frequency.linearRampToValueAtTime(f0 * 1.15, t + 0.08); o.frequency.linearRampToValueAtTime(f0 * 0.75, t + dur);
  const vib = ctx.createOscillator(); vib.frequency.value = 6.5; const vg = ctx.createGain(); vg.gain.value = 14 * pitch; vib.connect(vg); vg.connect(o.frequency); vib.start(t); vib.stop(t + dur + 0.1);
  const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35, t + 0.05); g.gain.setValueAtTime(0.3, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const mixG = ctx.createGain(); mixG.gain.value = 1;
  for (const [f, q, a] of [[800, 6, 1], [1150, 8, 0.7], [2600, 10, 0.35]]) { const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f * Math.sqrt(pitch); b.Q.value = q; const bg = ctx.createGain(); bg.gain.value = a; o.connect(b); b.connect(bg); bg.connect(mixG); }
  mixG.connect(g);
  const n = noise(t, dur, 'bandpass', 2500, 1); const ng = ctx.createGain(); ng.gain.value = 0.12; n.connect(ng); ng.connect(g);
  out(g, vol * 0.9, pan);
  o.start(t); o.stop(t + dur + 0.05);
}
export const audio = S;
