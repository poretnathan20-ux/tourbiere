// Tourbière — client : menu, réseau, contrôles, caméra, HUD.
import * as THREE from 'three';
import { makeTextures } from './tex.js';
import { createRenderer, createWorld, setEnvironment } from './world.js';
import { createSurvivor, createKiller, createViewModel } from './actors.js';
import * as AU from './audio.js';

const Sim = window.TourbiereSim;
const C = Sim.C;
const $ = (s) => document.querySelector(s);
const STEP = 1 / 30;

// ---------- préférences ----------
const prefs = Object.assign({ name: '', role: 'survivor', char: 0, sens: 1, vol: 0.8 }, JSON.parse(localStorage.getItem('tourbiere') || '{}'));
const savePrefs = () => localStorage.setItem('tourbiere', JSON.stringify(prefs));

// ---------- rendu ----------
const R = createRenderer($('#gl'));
const T = makeTextures();
const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 420);
const viewModel = createViewModel(T);
camera.add(viewModel.grp);
let world = null;
let actors = new Map();

function buildWorld(map) {
  if (world) { world.scene.remove(camera); world.dispose(); }
  for (const a of actors.values()) a.root.removeFromParent();
  actors = new Map();
  world = createWorld(map, T);
  setEnvironment(R.renderer, world);
  world.scene.add(camera);
  R.set(world.scene, camera);
  R.resize();
}

// ---------- état ----------
let mode = 'menu'; // menu | lobby | game
let S = null;       // session de jeu
let socket = null, serverOk = false;
const keys = {};
let pointerLocked = false, lockedAt = 0;
const input = { space: 0, attack: 0, wiggle: 0, lastWigKey: '', skill: null };
const cam = { yaw: 0, pitch: 0.18, dist: 3.2 };

// ---------- menu ----------
function renderMenu() {
  $('#name').value = prefs.name;
  document.querySelectorAll('.role').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.role === prefs.role)));
  $('#chars-field').hidden = prefs.role !== 'survivor';
  $('#killer-field').hidden = prefs.role !== 'killer';
  const ol = $('#chars');
  ol.innerHTML = '';
  Sim.SURVIVORS.forEach((c, i) => {
    const li = document.createElement('li');
    li.setAttribute('aria-selected', String(i === prefs.char));
    li.innerHTML = `<b>${c.name}</b><i>${c.job}</i><p>${c.bio}</p>`;
    li.onclick = () => { prefs.char = i; savePrefs(); renderMenu(); AU.play('click', 0.6); menuShowcase(); };
    ol.appendChild(li);
  });
}
document.querySelectorAll('.role').forEach((b) => (b.onclick = () => { prefs.role = b.dataset.role; savePrefs(); renderMenu(); AU.play('click', 0.6); menuShowcase(); }));
$('#name').addEventListener('input', (e) => { prefs.name = e.target.value.slice(0, 16); savePrefs(); });
document.addEventListener('pointerdown', () => { AU.initAudio(); AU.setMasterVolume(prefs.vol); }, { once: false });

let menuMap = null, menuActors = [];
function enterMenu() {
  mode = 'menu';
  S = null;
  document.exitPointerLock?.();
  $('#menu').hidden = false; $('#hud').hidden = true; $('#end').hidden = true; $('#lobby').hidden = true; $('#pause').hidden = true;
  menuMap = Sim.buildMap(48213);
  buildWorld(menuMap);
  menuShowcase();
  renderMenu();
  if (AU.audio.ready) { AU.setHeart(0); AU.setChase(0); AU.setGenLoop(0); }
}
function menuShowcase() {
  if (mode !== 'menu') return;
  for (const a of menuActors) a.root.removeFromParent();
  menuActors = [];
  const g = menuMap.gens[1];
  const sv = createSurvivor(prefs.char, T);
  const slot = Sim.toWorld(g.x, g.z, g.rot, 0, 1.05);
  sv.root.position.set(slot.x, 0, slot.z); sv.root.rotation.y = Sim.yawTo(g.x - slot.x, g.z - slot.z);
  sv.mode = 'repair';
  const k = createKiller(T);
  const kp = Sim.toWorld(g.x, g.z, g.rot, 2.6, 5.5);
  k.root.position.set(kp.x, 0, kp.z); k.root.rotation.y = Sim.yawTo(slot.x - kp.x, slot.z - kp.z);
  k.mode = 'loco';
  world.scene.add(sv.root); world.scene.add(k.root);
  menuActors.push(sv, k);
  menuMap.gens[1].progress = 0.3;
}

// ---------- serveur ----------
async function detectServer() {
  try {
    const r = await fetch('/health', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    const j = await r.json(); // un serveur statique renvoie du HTML ici
    if (!j || !j.ok) throw new Error();
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/socket.io/socket.io.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    serverOk = true;
    $('#net').textContent = 'Serveur en ligne. Les places vides seront tenues par des bots.';
  } catch {
    serverOk = false;
    $('#net').textContent = 'Hors ligne : seul le mode contre des bots est disponible. Le multijoueur marche sur la version hébergée.';
  }
  for (const id of ['#play-quick', '#play-create', '#play-join', '#code']) $(id).disabled = !serverOk;
}
function connect() {
  if (socket) return socket;
  socket = window.io({ transports: ['websocket', 'polling'] });
  socket.on('lobby', showLobby);
  socket.on('err', (m) => toast(m, 'bad', true));
  socket.on('gameStart', (o) => startOnline(o));
  socket.on('snap', (o) => onSnap(o));
  socket.on('disconnect', () => { if (mode !== 'menu') { toast('Connexion perdue.', 'bad', true); enterMenu(); } });
  return socket;
}
const hello = () => socket.emit('hello', { name: prefs.name, role: prefs.role, char: prefs.char });
$('#play-quick').onclick = () => { connect(); hello(); socket.emit('quick'); };
$('#play-create').onclick = () => { connect(); hello(); socket.emit('create'); };
$('#play-join').onclick = () => { const c = $('#code').value.trim().toUpperCase(); if (c.length !== 5) return; connect(); hello(); socket.emit('join', c); };
$('#lobby-leave').onclick = () => { socket?.emit('leave'); enterMenu(); };
$('#lobby-launch').onclick = () => socket?.emit('launch');

function showLobby(l) {
  mode = 'lobby';
  $('#menu').hidden = true; $('#lobby').hidden = false;
  $('#lobby-kind').textContent = l.isPublic ? 'Partie publique' : 'Salon privé : donne ce code à tes amis';
  $('#lobby-code').textContent = l.code;
  $('#lobby-hint').textContent = l.isPublic ? (l.startsIn != null ? `Départ dans ${l.startsIn} s.` : '') : (l.host === socket.id ? 'Tu es l’hôte : lance quand tout le monde est là.' : 'En attente de l’hôte.');
  const ul = $('#lobby-list'); ul.innerHTML = '';
  for (const m of l.members) {
    const li = document.createElement('li');
    li.innerHTML = `<b></b><span></span>`;
    li.querySelector('b').textContent = m.name + (m.id === socket.id ? ' (toi)' : '');
    li.querySelector('span').textContent = m.role === 'killer' ? 'veut être le tueur' : Sim.SURVIVORS[m.char].name;
    ul.appendChild(li);
  }
  for (let i = l.members.length; i < 5; i++) { const li = document.createElement('li'); li.className = 'bot'; li.innerHTML = '<b>Place libre</b><span>bot</span>'; ul.appendChild(li); }
  $('#lobby-launch').hidden = l.host !== socket.id;
}

// ---------- démarrage d'une partie ----------
$('#play-bots').onclick = () => startOffline();

function baseSession(seed, defs, you, online) {
  const view = Sim.createGame({ seed, players: defs });
  const me = view.players.find((p) => p.id === you);
  S = {
    online, view, you, game: online ? null : view, acc: 0, buf: [], lastSend: 0,
    lp: { x: me.x, z: me.z, yaw: me.yaw }, lunge: 0, swingT: -1, results: null, specIdx: 0, lastAct: null, vaultT: new Map(),
    skill: null, skillFlash: 0, beginShown: false, toastQ: [], lastGensDone: 0, ended: false, prevSpeed: new Map(), hurtLevel: 0,
  };
  cam.yaw = me.yaw; cam.pitch = me.role === 'killer' ? 0.05 : 0.2;
  buildWorld(view.map);
  pushInterp(performance.now());
  mode = 'game';
  $('#menu').hidden = true; $('#lobby').hidden = true; $('#end').hidden = true; $('#pause').hidden = true; $('#hud').hidden = false;
  titleCard(me.role === 'killer' ? 'Tu es le Tourbier' : 'Survivant', 'La tourbière de Vaulx', me.role === 'killer' ? 'Accroche-les avant que les portes ne s’ouvrent.' : 'Répare 5 générateurs, ouvre une porte, sors.');
  AU.initAudio(); AU.play('begin', 0.7);
  lockPointer();
}

function startOffline() {
  const seed = Math.floor(Math.random() * 1e9);
  const name = (prefs.name || '').trim() || 'Toi';
  const bots = Sim.BOT_NAMES.slice().sort(() => Math.random() - 0.5);
  const defs = [];
  if (prefs.role === 'killer') {
    for (let i = 0; i < 4; i++) defs.push({ id: 'b' + i, name: bots.pop(), role: 'survivor', char: i, isBot: true });
    defs.push({ id: 'me', name, role: 'killer', char: 0, isBot: false });
  } else {
    defs.push({ id: 'me', name, role: 'survivor', char: prefs.char, isBot: false });
    const others = [0, 1, 2, 3].filter((c) => c !== prefs.char);
    others.forEach((c, i) => defs.push({ id: 'b' + i, name: bots.pop(), role: 'survivor', char: c, isBot: true }));
    defs.push({ id: 'k', name: Sim.KILLER.name, role: 'killer', char: 0, isBot: true });
  }
  baseSession(seed, defs, 'me', false);
}
function startOnline(o) { baseSession(o.seed, o.players, o.you, true); }

function onSnap(o) {
  if (!S || !S.online) return;
  Sim.applySnapshot(S.view, o.s);
  pushInterp(performance.now());
  handleEvents(o.e || []);
}

// ---------- interpolation ----------
function pushInterp(now) {
  const m = new Map();
  for (const p of S.view.players) m.set(p.id, { x: p.x, z: p.z, yaw: p.yaw });
  S.buf.push({ t: now, m });
  while (S.buf.length > 12) S.buf.shift();
}
function interpPos(id, now) {
  const delay = S.online ? 120 : STEP * 1000;
  const rt = now - delay;
  const b = S.buf;
  if (!b.length) return null;
  let i = b.length - 1;
  while (i > 0 && b[i - 1].t > rt) i--;
  const B = b[i], A = b[i - 1];
  const pb = B.m.get(id);
  if (!A || !pb) return pb;
  const pa = A.m.get(id);
  if (!pa) return pb;
  const u = Math.max(0, Math.min(1, (rt - A.t) / Math.max(1, B.t - A.t)));
  return { x: pa.x + (pb.x - pa.x) * u, z: pa.z + (pb.z - pa.z) * u, yaw: pa.yaw + Sim.angDiff(pb.yaw, pa.yaw) * u };
}

// ---------- entrées ----------
// Capture de la souris : « unadjustedMovement » évite les sauts de caméra de Chrome sous Windows.
function lockPointer() {
  const el = $('#gl');
  try {
    const p = el.requestPointerLock({ unadjustedMovement: true });
    if (p && p.catch) p.catch(() => { try { const q = el.requestPointerLock(); if (q && q.catch) q.catch(() => {}); } catch {} });
  } catch { try { el.requestPointerLock(); } catch {} }
}
const SPACE_CODES = ['Space'];
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true;
  if (mode !== 'game') return;
  if (SPACE_CODES.includes(e.code)) {
    e.preventDefault();
    if (S.skill && !S.skill.done) resolveSkill();
    else input.space++;
  }
  if ((e.code === 'KeyA' || e.code === 'KeyD') && me()?.state === 'carried' && input.lastWigKey !== e.code) { input.wiggle++; input.lastWigKey = e.code; }
  if (e.code === 'KeyE' && me()?.role === 'killer') keys.ePressed = true;
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('mousedown', (e) => {
  if (mode !== 'game') return;
  if (!pointerLocked) { lockPointer(); return; }
  if (e.button === 0) {
    keys.Mouse0 = true;
    const m = me();
    if (m && m.role === 'killer' && canAttack(m)) { input.attack++; S.lunge = C.LUNGE_T; S.swingT = 0; AU.play('swing', 0.7); }
  }
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) keys.Mouse0 = false; });
window.addEventListener('mousemove', (e) => {
  if (!pointerLocked || mode !== 'game') return;
  // un déplacement aberrant (bug connu des navigateurs) est ignoré
  if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
  if (performance.now() - lockedAt < 120) return;
  const k = 0.0022 * prefs.sens;
  cam.yaw -= e.movementX * k;
  cam.pitch = Math.max(-1.0, Math.min(1.1, cam.pitch + e.movementY * k));
});
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === $('#gl');
  if (pointerLocked) lockedAt = performance.now();
  if (pointerLocked && S) S.wasLocked = true;
  if (mode === 'game' && S && S.wasLocked && !S.ended) $('#pause').hidden = pointerLocked;
});
$('#resume').onclick = () => lockPointer();
$('#quit').onclick = () => { if (S?.online) socket?.emit('leave'); enterMenu(); };
$('#sens').value = prefs.sens; $('#vol').value = prefs.vol;
$('#sens').oninput = (e) => { prefs.sens = +e.target.value; savePrefs(); };
$('#vol').oninput = (e) => { prefs.vol = +e.target.value; AU.setMasterVolume(prefs.vol); savePrefs(); };
$('#end-back').onclick = () => { if (S?.online) socket?.emit('leave'); enterMenu(); };

const me = () => S && S.view.players.find((p) => p.id === S.you);
function canAttack(m) { return m.stunT <= 0 && !m.act && m.cdT <= 0 && !m.atk && m.carry == null && !m.vault && S.lunge <= 0 && S.view.phase === 'play'; }
const interactHeld = () => !!(keys.KeyE || keys.Mouse0);

function buildInput() {
  const m = me();
  const it = m && m.role === 'killer' ? !!keys.ePressed || !!keys.KeyE : interactHeld();
  keys.ePressed = false;
  return {
    claim: true, x: S.lp.x, z: S.lp.z, yaw: S.lp.yaw,
    run: !!(keys.ShiftLeft || keys.ShiftRight), crouch: !!keys.KeyC,
    interact: it, space: input.space, attack: input.attack, wiggle: input.wiggle, skill: input.skill,
  };
}

// ---------- tests d'habileté ----------
function startSkill(e) {
  S.skill = { id: e.sid, zone: e.zone, t0: performance.now(), delay: 420, dur: 1050, done: false };
  AU.play('skillWarn', 0.8);
}
function skillAngle() { const s = S.skill; return ((performance.now() - s.t0 - s.delay) / s.dur) * Math.PI * 2; }
const GOOD_W = 0.62, GREAT_W = 0.14;
function resolveSkill(timeout) {
  const s = S.skill;
  const a = skillAngle(), z0 = s.zone * Math.PI * 2;
  let res = 'miss';
  if (!timeout && a >= z0 && a <= z0 + GOOD_W) res = a <= z0 + GREAT_W ? 'great' : 'good';
  s.done = true; s.res = res; s.doneAt = performance.now();
  input.skill = { id: s.id, res };
  AU.play(res === 'miss' ? 'blow' : res, res === 'miss' ? 0.9 : 0.7);
}
function drawSkill() {
  const cv = $('#skill');
  const s = S.skill;
  if (!s || (s.done && performance.now() - s.doneAt > 450)) { cv.classList.remove('on'); if (s && s.done) S.skill = null; return; }
  cv.classList.add('on');
  const ctx = cv.getContext('2d'), w = cv.width, c = w / 2, r = 64;
  ctx.clearRect(0, 0, w, w);
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(232,227,212,0.45)';
  ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke();
  const z0 = s.zone * Math.PI * 2 - Math.PI / 2;
  ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(232,227,212,0.85)';
  ctx.beginPath(); ctx.arc(c, c, r, z0 + GREAT_W, z0 + GOOD_W); ctx.stroke();
  ctx.strokeStyle = '#c4ce6c';
  ctx.beginPath(); ctx.arc(c, c, r, z0, z0 + GREAT_W); ctx.stroke();
  const a = Math.max(0, skillAngle());
  if (!s.done && a > s.zone * Math.PI * 2 + GOOD_W + 0.25) resolveSkill(true);
  const na = Math.min(a, Math.PI * 2) - Math.PI / 2;
  ctx.lineWidth = 3; ctx.strokeStyle = s.done ? (s.res === 'miss' ? '#b8281f' : '#c4ce6c') : '#ff4a36';
  ctx.beginPath(); ctx.moveTo(c + Math.cos(na) * (r - 16), c + Math.sin(na) * (r - 16)); ctx.lineTo(c + Math.cos(na) * (r + 12), c + Math.sin(na) * (r + 12)); ctx.stroke();
  ctx.fillStyle = 'rgba(232,227,212,0.9)'; ctx.font = '600 15px "IBM Plex Sans Condensed"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(s.done ? (s.res === 'great' ? 'Excellent' : s.res === 'good' ? 'Bien' : 'Raté') : 'Espace', c, c);
}

// ---------- événements ----------
const nameOf = (id) => S.view.players.find((p) => p.id === id)?.name || '?';
function soundAt(name, x, z, vol = 1, opt) {
  const L = listener();
  const d = Math.hypot(x - L.x, z - L.z);
  const v = vol * Math.max(0, 1 - d / 45) ** 1.3;
  const ang = Math.atan2(x - L.x, z - L.z) - L.yaw;
  AU.play(name, v, -Math.sin(ang) * 0.8, opt);
}
function listener() { return { x: camera.position.x, z: camera.position.z, yaw: cam.yaw }; }
const pitchOf = (id) => { const p = S.view.players.find((q) => q.id === id); return p ? [1.05, 0.82, 1.12, 0.72][p.char] || 1 : 1; };
function handleEvents(evs) {
  const m = me();
  const iAmKiller = m && m.role === 'killer';
  const map = S.view.map;
  for (const e of evs) {
    switch (e.type) {
      case 'skill': if (e.to === S.you) startSkill(e); break;
      case 'begin': titleCard(null); break;
      case 'hit': soundAt('hit', e.x, e.z, 1, { pitch: pitchOf(e.id) }); if (e.id === S.you) S.hurtLevel = 1; break;
      case 'down': soundAt('hit', e.x, e.z, 1, { pitch: pitchOf(e.id) }); toast(`${nameOf(e.id)} est à terre`, 'bad'); break;
      case 'swing': if (e.id !== S.you) { const p = S.view.players.find((q) => q.id === e.id); if (p) soundAt('swing', p.x, p.z, 0.8); } break;
      case 'hook': { const h = map.hooks[e.hook]; soundAt('hook', h.x, h.z, 1, { pitch: pitchOf(e.id) }); toast(`${nameOf(e.id)} est sur un crochet`, 'bad'); break; }
      case 'sacrifice': { const h = map.hooks[e.hook]; if (h) soundAt('death', h.x, h.z, 1, { pitch: pitchOf(e.id) }); toast(`Le marais a pris ${nameOf(e.id)}`, 'bad'); break; }
      case 'death': toast(e.why === 'mort' ? `${nameOf(e.id)} n’a pas survécu` : `${nameOf(e.id)} : ${e.why}`, 'bad'); break;
      case 'unhook': toast(`${nameOf(e.by)} a décroché ${nameOf(e.id)}`, 'good'); break;
      case 'healed': if (e.id === S.you) toast('On t’a soigné', 'good'); break;
      case 'escape': toast(`${nameOf(e.id)} a passé la porte`, 'good'); break;
      case 'genDone': { const g = map.gens[e.id]; soundAt('genDone', g.x, g.z, 1.2); AU.play('genDone', 0.25); toast(e.left > 0 ? `Générateur réparé. Encore ${e.left}.` : 'Le dernier générateur tourne.', iAmKiller ? 'bad' : 'good'); break; }
      case 'gatesPowered': AU.play('siren', 0.6); toast(iAmKiller ? 'Les portes sont alimentées.' : 'Les portes sont alimentées. Trouve un levier.', iAmKiller ? 'bad' : 'good'); break;
      case 'gateOpen': { const g = map.gates[e.id]; soundAt('gateOpen', g.x, g.z, 1.2); toast('Une porte est ouverte', iAmKiller ? 'bad' : 'good'); break; }
      case 'genBlow': { const g = map.gens[e.id]; soundAt('blow', g.x, g.z, 1.1); if (iAmKiller) { AU.play('blow', 0.35); toast('Un générateur a explosé', 'good'); } break; }
      case 'palletDrop': soundAt('palletDrop', e.x, e.z, 1.1); break;
      case 'palletBreak': { const p = map.pallets[e.id]; soundAt('palletBreak', p.x, p.z, 1); break; }
      case 'vault': soundAt('vault', e.x, e.z, e.fast ? 1 : 0.6, { fast: e.fast }); break;
      case 'stun': { const p = S.view.players.find((q) => q.id === e.id); if (p) soundAt('stun', p.x, p.z, 1); if (e.why === 'pallet') toast(iAmKiller ? 'Assommé par une palette' : 'Le tueur est assommé', iAmKiller ? 'bad' : 'good'); break; }
      case 'wiggleFree': toast(`${nameOf(e.id)} s’est libéré`, 'good'); break;
      case 'kick': { const g = map.gens[e.id]; soundAt('palletBreak', g.x, g.z, 0.7); break; }
      case 'pickup': break;
      case 'left': toast(`${nameOf(e.id)} a quitté la partie, un bot prend sa place`); break;
      case 'end': endScreen(e.results); break;
      default: break;
    }
  }
}

// ---------- HUD ----------
function toast(msg, cls = '', force) {
  if (!force && mode !== 'game') return;
  const p = document.createElement('p'); p.textContent = msg; if (cls) p.className = cls;
  const box = $('#toasts');
  box.appendChild(p);
  while (box.children.length > 5) box.firstChild.remove();
  setTimeout(() => p.remove(), 5200);
}
let titleTimer = null;
function titleCard(over, title, sub) {
  const tc = $('#title-card');
  if (over === null) { tc.classList.remove('on'); return; }
  $('#tc-over').textContent = over; $('#tc-title').textContent = title; $('#tc-sub').textContent = sub;
  tc.classList.add('on');
  clearTimeout(titleTimer); titleTimer = setTimeout(() => tc.classList.remove('on'), 5200);
}
const ICON = { ok: 'i-ok', hurt: 'i-hurt', dying: 'i-down', hooked: 'i-hook', dead: 'i-dead', escaped: 'i-out', carried: 'i-carry' };
function updateHUD() {
  const v = S.view, m = me();
  // objectif
  const left = Math.max(0, C.GENS_NEEDED - v.gensDone);
  const ob = $('#objective');
  if (v.gatesPowered) {
    const col = Math.max(0, v.collapse);
    const anyOpen = v.map.gates.some((g) => g.open);
    $('#gen-count').textContent = `${Math.floor(col / 60)}:${String(Math.floor(col % 60)).padStart(2, '0')}`;
    $('#gen-label').textContent = anyOpen ? 'une porte est ouverte' : 'avant l’effondrement';
    ob.className = col < 60 ? 'collapse' : 'powered';
  } else { $('#gen-count').textContent = left; $('#gen-label').textContent = left > 1 ? 'générateurs à réparer' : 'générateur à réparer'; ob.className = ''; }
  // équipe
  const ul = $('#team');
  const surv = v.players.filter((p) => p.role === 'survivor');
  if (ul.children.length !== surv.length) { ul.innerHTML = ''; for (const _ of surv) { const li = document.createElement('li'); li.innerHTML = '<div class="st"><svg><use/></svg></div><div><div class="nm"></div><div class="tb"><i></i></div></div>'; ul.appendChild(li); } }
  surv.forEach((p, i) => {
    const li = ul.children[i];
    const st = p.state === 'ok' ? (p.health === 1 ? 'hurt' : 'ok') : p.state;
    li.className = `${p.state}${p.id === S.you ? ' me' : ''}`;
    li.querySelector('use').setAttribute('href', '#' + ICON[st]);
    li.querySelector('svg').setAttribute('viewBox', '0 0 24 24');
    const pips = `<span class="pips"><i class="${p.hookStage >= 1 ? 'on' : ''}"></i><i class="${p.hookStage >= 2 ? 'on' : ''}"></i></span>`;
    li.querySelector('.nm').innerHTML = `${esc(p.name)}${pips}`;
    const tb = li.querySelector('.tb');
    let frac = -1;
    if (p.state === 'hooked') frac = p.hookT / (p.hookStage === 1 ? C.HOOK_T1 : C.HOOK_T2);
    else if (p.state === 'dying') frac = p.bleed / C.BLEED;
    tb.style.visibility = frac >= 0 ? 'visible' : 'hidden';
    if (frac >= 0) tb.firstChild.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  });
  // invite d'action
  let prompt = '', prog = -1, killerBar = false;
  if (m && v.phase === 'play') {
    const mp = Object.assign({}, m, { x: S.lp.x, z: S.lp.z, yaw: S.lp.yaw });
    if (m.act) {
      const a = m.act;
      killerBar = m.role === 'killer';
      if (a.type === 'repair') { prog = v.map.gens[a.target].progress; prompt = 'Réparation'; }
      else if (a.type === 'heal') { const o = v.players.find((p) => p.id === a.target); prog = o ? o.healProg : 0; prompt = `Soins : ${o ? esc(o.name) : ''}`; }
      else if (a.type === 'gate') { prog = v.map.gates[a.target].progress; prompt = 'Ouverture de la porte'; }
      else if (a.dur > 0) { prog = a.t / a.dur; prompt = { unhook: 'Décrochage', pickup: 'Tu le soulèves', hook: 'Accrochage', break: 'Tu casses la palette', kick: 'Tu abîmes le générateur', drop: '' }[a.type] || ''; }
    } else if (m.state === 'carried') { prompt = '<kbd>Q</kbd><kbd>D</kbd>se débattre'; prog = m.wiggle; }
    else if (m.state === 'hooked') { prompt = m.hookStage >= 2 ? 'Tu luttes contre le crochet' : 'Attends qu’on vienne te décrocher'; }
    else if (m.state === 'dying') { prompt = 'Tu rampes. Un allié peut te relever.'; prog = m.healProg > 0 ? m.healProg : -1; }
    else if (m.state === 'ok' || m.role === 'killer') {
      const sp = Sim.findSpace(v, mp), it = Sim.findInteraction(v, mp);
      const parts = [];
      if (it) parts.push(`<kbd>E</kbd>${{ repair: 'réparer', heal: 'soigner', unhook: 'décrocher', gate: 'ouvrir la porte', pickup: 'ramasser', hook: 'accrocher', break: 'casser', kick: 'abîmer' }[it.type]}`);
      if (sp && !(it && it.type === 'break' && sp.type === 'break')) parts.push(`<kbd>Espace</kbd>${{ drop: 'baisser la palette', vault: 'enjamber', break: 'casser la palette' }[sp.type]}`);
      prompt = parts.join('&nbsp;&nbsp;&nbsp;');
      if (m.role === 'killer' && m.stunT > 0) prompt = 'Assommé';
    }
  }
  $('#prompt').innerHTML = prompt;
  const bar = $('#bar');
  bar.classList.toggle('on', prog >= 0);
  bar.classList.toggle('k', killerBar);
  if (prog >= 0) bar.firstChild.style.width = `${Math.max(0, Math.min(1, prog)) * 100}%`;
  $('#dot').classList.toggle('on', !!(m && m.role === 'killer' && m.state !== 'dead'));
  // spectateur
  const spec = m && (m.state === 'dead' || m.state === 'escaped');
  $('#spec').textContent = spec ? (m.state === 'escaped' ? 'Tu es sorti. Tu regardes les autres. Clic pour changer de vue.' : 'Tu regardes la suite. Clic pour changer de vue.') : '';
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function endScreen(r) {
  if (!S || S.ended) return;
  S.ended = true;
  document.exitPointerLock?.();
  const m = me();
  const iK = m.role === 'killer';
  const mine = r.survivors.find((s) => s.id === S.you);
  let title;
  if (iK) title = r.killer.kills >= 3 ? 'Le marais est repu' : r.killer.kills >= 1 ? 'Nuit mitigée' : 'Ils sont tous partis';
  else title = mine && mine.result === 'échappé' ? 'Tu es sorti' : 'Tu restes ici';
  $('#end-over').textContent = `Partie terminée en ${Math.floor(r.time / 60)} min ${r.time % 60} s`;
  $('#end-title').textContent = title;
  const rows = r.survivors.map((s) => `<tr><td>${esc(s.name)}${s.id === S.you ? ' (toi)' : ''}</td><td class="res ${s.result === 'échappé' ? 'out' : 'dead'}">${s.result}</td><td>${s.score}</td></tr>`);
  if (r.killer) rows.push(`<tr><td>${esc(r.killer.name)}${r.killer.id === S.you ? ' (toi)' : ''}</td><td class="res">${r.killer.kills} sacrifice${r.killer.kills > 1 ? 's' : ''}</td><td>${r.killer.score}</td></tr>`);
  $('#end-table').innerHTML = rows.join('');
  setTimeout(() => { if (S && S.ended) { $('#end').hidden = false; $('#pause').hidden = true; } }, 1800);
}

// ---------- mouvement local ----------
function localMove(dt) {
  const m = me();
  if (!m) return;
  const v = S.view;
  const lp = S.lp;
  const free = Sim.canMove(m) && v.phase === 'play';
  const isK = m.role === 'killer';
  S.lunge = Math.max(0, S.lunge - dt);
  // maintien d'une action : on reste sur place
  const mp = Object.assign({}, m, { x: lp.x, z: lp.z });
  const holding = !isK && interactHeld() && Sim.findInteraction(v, mp);
  if (free && !holding && !(isK && m.stunT > 0)) {
    let fx = 0, fz = 0;
    const f = { x: Math.sin(cam.yaw), z: Math.cos(cam.yaw) }, r = { x: -Math.cos(cam.yaw), z: Math.sin(cam.yaw) };
    if (keys.KeyW) { fx += f.x; fz += f.z; }
    if (keys.KeyS) { fx -= f.x; fz -= f.z; }
    if (keys.KeyD) { fx += r.x; fz += r.z; }
    if (keys.KeyA) { fx -= r.x; fz -= r.z; }
    const l = Math.hypot(fx, fz);
    if (l > 0) { fx /= l; fz /= l; }
    if (isK && S.lunge > 0) { fx = f.x; fz = f.z; }
    const proxy = Object.assign({}, m, { run: !!(keys.ShiftLeft || keys.ShiftRight), crouch: !!keys.KeyC && m.state === 'ok' });
    const sp = Sim.moveSpeed(proxy, isK && S.lunge > 0);
    const pos = Sim.moveActor(v.map, lp.x + fx * sp * dt, lp.z + fz * sp * dt, isK ? C.KILL_R : C.SURV_R);
    const moved = Math.hypot(pos.x - lp.x, pos.z - lp.z);
    lp.x = pos.x; lp.z = pos.z;
    lp.speed = (lp.speed || 0) * 0.8 + (moved / Math.max(dt, 1e-4)) * 0.2;
    if (isK) lp.yaw = cam.yaw;
    else if (l > 0) lp.yaw += Sim.angDiff(Sim.yawTo(fx, fz), lp.yaw) * Math.min(1, dt * 12);
    // correction si le serveur nous voit trop loin
    const err = Math.hypot(m.x - lp.x, m.z - lp.z);
    if (err > 2.4) { lp.x = m.x; lp.z = m.z; }
  } else {
    const k = Math.min(1, dt * 14);
    lp.x += (m.x - lp.x) * k; lp.z += (m.z - lp.z) * k;
    lp.yaw += Sim.angDiff(m.yaw, lp.yaw) * k;
    lp.speed = (lp.speed || 0) * 0.8;
    if (isK && free) lp.yaw = cam.yaw;
  }
}

// ---------- acteurs ----------
function actorFor(p) {
  let a = actors.get(p.id);
  if (!a) {
    a = p.role === 'killer' ? createKiller(T) : createSurvivor(p.char, T);
    a.pos = { x: p.x, z: p.z };
    actors.set(p.id, a);
    world.scene.add(a.root);
  }
  return a;
}
function updateActors(dt, now) {
  const v = S.view, m = me();
  const localK = m && m.role === 'killer';
  const L = listener();
  for (const p of v.players) {
    const a = actorFor(p);
    let pos;
    if (p.id === S.you) pos = { x: S.lp.x, z: S.lp.z, yaw: S.lp.yaw };
    else pos = interpPos(p.id, now) || p;
    const dx = pos.x - a.pos.x, dz = pos.z - a.pos.z;
    const spd = p.id === S.you ? (S.lp.speed || 0) : Math.min(8, Math.hypot(dx, dz) / Math.max(dt, 1e-4));
    a.spd = (a.spd || 0) * 0.75 + spd * 0.25;
    a.pos = { x: pos.x, z: pos.z };
    let yaw = pos.yaw, y = 0, md = 'loco', u = 0, extra = {};
    const vis = !(p.state === 'dead' || p.state === 'escaped');
    a.root.visible = vis;
    if (!vis) { a.setAura(null); continue; }
    // vaut : chronomètre local
    if (p.vault) {
      const key = p.vault.sx + ',' + p.vault.sz;
      if (a.vaultKey !== key) { a.vaultKey = key; a.vaultT0 = now - (p.vault.t || 0) * 1000; }
      u = (now - a.vaultT0) / 1000 / p.vault.dur;
      md = p.role === 'killer' ? 'vault' : p.vault.fast ? 'vaultFast' : 'vault';
      yaw = Sim.yawTo(p.vault.ex - p.vault.sx, p.vault.ez - p.vault.sz);
    } else a.vaultKey = null;
    if (p.role === 'survivor') {
      if (p.state === 'hooked') { const h = v.map.hooks[p.hookId]; pos = { x: h.ax, z: h.az }; yaw = h.rot + Math.PI; md = 'hooked'; extra.stage = p.hookStage; }
      else if (p.state === 'carried') {
        const k = v.players.find((q) => q.id === p.carriedBy);
        const ka = k && actors.get(k.id);
        if (ka) {
          const ky = ka.root.rotation.y;
          const off = Sim.toWorld(0, 0, ky, 0.3, 0.05);
          pos = { x: ka.root.position.x + off.x, z: ka.root.position.z + off.z };
          y = 1.72; yaw = ky; md = 'carried'; extra.wiggle = true;
        }
      } else if (p.state === 'dying') md = 'crawl';
      else if (p.act) {
        const at = p.act.type;
        if (at === 'repair') md = 'repair';
        else if (at === 'heal') { const o = v.players.find((q) => q.id === p.act.target); md = o && o.state === 'dying' ? 'healLow' : 'heal'; }
        else if (at === 'unhook') md = 'unhook';
        else if (at === 'gate') { md = 'gate'; u = v.map.gates[p.act.target].progress; }
        else if (at === 'drop') md = 'drop';
      } else if (!p.vault) md = (p.id === S.you ? keys.KeyC && p.state === 'ok' : p.crouch) ? 'crouch' : 'loco';
      extra.injured = p.health === 1 && p.state === 'ok';
      // auras des alliés en danger
      a.setAura(m && m.role === 'survivor' && p.id !== S.you && ['hooked', 'dying', 'carried'].includes(p.state) ? 0xe0a640 : null);
    } else {
      if (p.stunT > 0) md = 'stun';
      else if (p.atk || (p.id === S.you && S.swingT >= 0 && S.swingT < 0.5)) { md = 'swing'; u = p.id === S.you ? S.swingT : p.atk ? p.atk.t : 0.5; }
      else if (p.cdT > 1.4) md = 'wipe';
      else if (p.act) md = { pickup: 'pickup', hook: 'hookUp', break: 'break', kick: 'kick' }[p.act.type] || 'loco';
      else if (!p.vault) md = p.carry != null ? 'carry' : 'loco';
      a.rig.stain.intensity = localK ? 0 : 26;
      a.setBodyVisible(!(p.id === S.you));
    }
    a.root.position.set(pos.x, y, pos.z);
    a.root.rotation.y = yaw;
    const stepped = a.update(dt, { mode: md, spd: md === 'loco' || md === 'crouch' || md === 'carry' || md === 'crawl' || md === 'wipe' ? a.spd : 0, u, ...extra });
    if (stepped && (p.id !== S.you || p.role === 'survivor')) {
      const d = Math.hypot(pos.x - L.x, pos.z - L.z);
      if (d < 22) AU.play('step', (p.role === 'killer' ? 0.9 : md === 'crouch' ? 0.15 : 0.4) * (1 - d / 22), 0, { heavy: p.role === 'killer' });
    }
  }
}

// ---------- caméra ----------
const tmpV = new THREE.Vector3();
function pointBlocked(map, x, z, y) {
  for (const c of map.colliders) {
    if (!c.active || c.h < y || !c.sight) continue;
    if (c.type === 'circ') { if (Math.hypot(x - c.x, z - c.z) < c.r + 0.18) return true; continue; }
    const l = Sim.toLocal(c, x, z);
    if (Math.abs(l.x) < c.hw + 0.18 && Math.abs(l.z) < c.hd + 0.18) return true;
  }
  return Math.abs(x) > map.half + 8 || Math.abs(z) > map.half + 8;
}
function updateCamera(dt) {
  const v = S.view, m = me();
  if (!m) return;
  let focus = m, fx = S.lp.x, fz = S.lp.z;
  const spec = m.state === 'dead' || m.state === 'escaped';
  if (spec) {
    const alive = v.players.filter((p) => p.role === 'survivor' && !['dead', 'escaped'].includes(p.state));
    const list = alive.length ? alive : v.players.filter((p) => p.role === 'killer');
    focus = list[S.specIdx % list.length];
    const a = focus && actors.get(focus.id);
    if (a) { fx = a.root.position.x; fz = a.root.position.z; }
  }
  if (m.role === 'killer' && !spec) {
    viewModel.grp.visible = true;
    const shake = m.stunT > 0 ? Math.sin(performance.now() * 0.03) * 0.04 : 0;
    const bob = Math.sin(performance.now() * 0.009) * 0.025 * Math.min(1, (S.lp.speed || 0) / 4);
    camera.position.set(fx + Math.sin(cam.yaw) * 0.15, 2.08 + bob + shake, fz + Math.cos(cam.yaw) * 0.15);
    tmpV.set(camera.position.x + Math.sin(cam.yaw) * Math.cos(cam.pitch), camera.position.y - Math.sin(cam.pitch), camera.position.z + Math.cos(cam.yaw) * Math.cos(cam.pitch));
    camera.lookAt(tmpV);
    camera.fov += (78 - camera.fov) * Math.min(1, dt * 4);
    viewModel.update(dt, { spd: S.lp.speed || 0, atk: S.swingT >= 0 && S.swingT < 0.5 ? S.swingT : null, wipe: m.cdT > 1.4 ? 1 : 0, stun: m.stunT > 0, carry: m.carry != null, time: performance.now() / 1000 });
  } else {
    viewModel.grp.visible = false;
    let h = 1.5;
    const st = focus.state;
    if (st === 'dying') h = 0.7; else if (st === 'hooked') h = 2.0; else if (st === 'carried') h = 2.2;
    else if (focus.id === S.you && keys.KeyC) h = 1.05;
    else if (focus.crouch) h = 1.05;
    if (st === 'hooked') { const hk = v.map.hooks[focus.hookId]; if (hk) { fx = hk.ax; fz = hk.az; } }
    if (st === 'carried') { const a = actors.get(focus.id); if (a) { fx = a.root.position.x; fz = a.root.position.z; } }
    const tx = fx, ty = h, tz = fz;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const d = { x: Math.sin(cam.yaw) * cp, y: -sp, z: Math.cos(cam.yaw) * cp };
    const right = { x: -Math.cos(cam.yaw), z: Math.sin(cam.yaw) };
    const want = cam.dist + (st === 'hooked' ? 1.2 : 0);
    let dist = want;
    for (let i = 1; i <= 14; i++) {
      const k = (i / 14) * want;
      const x = tx - d.x * k + right.x * 0.55 * (k / want), y = ty - d.y * k, z = tz - d.z * k + right.z * 0.55 * (k / want);
      if (y < 0.15 || pointBlocked(v.map, x, z, y)) { dist = Math.max(0.5, k - 0.3); break; }
    }
    S.camDist = S.camDist == null ? dist : dist < S.camDist ? dist : S.camDist + (dist - S.camDist) * Math.min(1, dt * 3);
    const k = S.camDist;
    camera.position.set(tx - d.x * k + right.x * 0.55 * (k / want), Math.max(0.2, ty - d.y * k), tz - d.z * k + right.z * 0.55 * (k / want));
    tmpV.set(tx + d.x * 4 + right.x * 0.55, ty + d.y * 4, tz + d.z * 4 + right.z * 0.55);
    camera.lookAt(tmpV);
    const run = focus.id === S.you && (S.lp.speed || 0) > 3.2;
    camera.fov += ((run ? 76 : 70) - camera.fov) * Math.min(1, dt * 3);
  }
  camera.updateProjectionMatrix();
}
window.addEventListener('click', () => { if (mode === 'game' && S && pointerLocked) { const m = me(); if (m && (m.state === 'dead' || m.state === 'escaped')) S.specIdx++; } });

// ---------- ambiance sonore ----------
function updateAudio(dt) {
  if (!AU.audio.ready) return;
  const v = S.view, m = me();
  const k = v.players.find((p) => p.role === 'killer');
  let heart = 0, chase = 0, danger = 0;
  if (m && m.role === 'survivor' && k && !['dead', 'escaped'].includes(m.state)) {
    const d = Math.hypot(k.x - S.lp.x, k.z - S.lp.z);
    heart = d < C.TERROR ? Math.pow(1 - d / C.TERROR, 0.8) : 0;
    const sees = d < 16 && Sim.los(v.map, k.x, k.z, S.lp.x, S.lp.z) && Math.abs(Sim.angDiff(Sim.yawTo(S.lp.x - k.x, S.lp.z - k.z), k.yaw)) < 0.9;
    S.chaseV = (S.chaseV || 0) + ((sees && k.carry == null ? 1 : 0) - (S.chaseV || 0)) * Math.min(1, dt * (sees ? 2 : 0.4));
    chase = S.chaseV; danger = heart * 0.75;
  } else if (m && m.role === 'killer') {
    let best = 99;
    for (const s of v.players) if (s.role === 'survivor' && s.state === 'ok') { const d = Math.hypot(s.x - S.lp.x, s.z - S.lp.z); if (d < 14 && Sim.los(v.map, S.lp.x, S.lp.z, s.x, s.z)) best = Math.min(best, d); }
    S.chaseV = (S.chaseV || 0) + ((best < 14 ? 1 : 0) - (S.chaseV || 0)) * Math.min(1, dt * 1.2);
    chase = S.chaseV * 0.7;
  }
  AU.setHeart(heart); AU.setChase(chase);
  // générateur réparé le plus proche
  let g = 0;
  for (let i = 0; i < v.map.gens.length; i++) {
    const gen = v.map.gens[i], wg = world.gens[i];
    if (wg.shake > 0.05 || gen.done) { const d = Math.hypot(gen.x - camera.position.x, gen.z - camera.position.z); g = Math.max(g, (gen.done ? 0.35 : wg.shake) * Math.max(0, 1 - d / 24)); }
  }
  AU.setGenLoop(g);
  const beat = AU.beatPulse(dt);
  S.hurtLevel = Math.max(0, S.hurtLevel - dt * 0.8);
  const hurt = m && m.role === 'survivor' ? Math.max(S.hurtLevel, m.state === 'dying' ? 0.8 : m.health === 1 && m.state === 'ok' ? 0.3 : 0) : 0;
  R.grade.uniforms.uDanger.value = danger;
  R.grade.uniforms.uBeat.value = beat;
  R.grade.uniforms.uHurt.value = hurt;
}

// ---------- boucle ----------
let last = performance.now();
const perf = { fps: 60, t: 0 };
function frame(now) {
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.05, rawDt);
  last = now;
  // résolution adaptative : on vise ~50 images/s
  // (le plafond d'affichage est estimé : un écran à 30 Hz ne doit pas faire baisser la qualité)
  perf.fps += ((1 / Math.max(rawDt, 1e-3)) - perf.fps) * 0.05;
  perf.cap = Math.max(perf.cap || 30, Math.min(perf.fps, 240));
  perf.t += rawDt;
  if (perf.t > 1.5 && document.visibilityState === 'visible' && mode === 'game') {
    perf.t = 0;
    if (perf.fps < perf.cap * 0.72 && R.scale > 0.5) R.setScale(Math.max(0.5, R.scale - 0.1));
    else if (perf.fps > perf.cap * 0.92 && R.scale < 1) R.setScale(Math.min(1, R.scale + 0.05));
  }
  R.grade.uniforms.uTime.value = now / 1000;
  if (mode === 'game' && S) {
    if (S.swingT >= 0) { S.swingT += dt; if (S.swingT > 0.6) S.swingT = -1; }
    if (!S.online) {
      const paused = S.wasLocked && !pointerLocked && !S.ended;
      if (!paused) {
        S.acc += dt;
        while (S.acc >= STEP) {
          Sim.setInput(S.game, S.you, buildInput());
          Sim.step(S.game, STEP);
          const evs = S.game.events; S.game.events = [];
          handleEvents(evs);
          pushInterp(now);
          S.acc -= STEP;
        }
      }
    } else if (now - S.lastSend > 33) {
      S.lastSend = now;
      socket.emit('input', buildInput());
    }
    if (S.skill) drawSkill(); else $('#skill').classList.remove('on');
    const T0 = performance.now();
    if (!(!S.online && S.wasLocked && !pointerLocked && !S.ended)) localMove(dt);
    const T1 = performance.now();
    updateActors(dt, now);
    const T2 = performance.now();
    updateCamera(dt);
    const T3 = performance.now();
    updateHUD();
    const T4 = performance.now();
    updateAudio(dt);
    const T5 = performance.now();
    world.update(dt, S.view, camera, me());
    const T6 = performance.now();
    const pp = perf.parts || (perf.parts = { move: 0, actors: 0, cam: 0, hud: 0, audio: 0, world: 0 });
    const ema = (k, v) => { pp[k] += (v - pp[k]) * 0.05; };
    ema('move', T1 - T0); ema('actors', T2 - T1); ema('cam', T3 - T2); ema('hud', T4 - T3); ema('audio', T5 - T4); ema('world', T6 - T5);
  } else if (world) {
    // menu : lente orbite autour du générateur exposé
    const g = menuMap.gens[1];
    const t = now / 1000;
    const a = t * 0.05 + 0.6;
    camera.position.set(g.x + Math.cos(a) * 9, 2.4 + Math.sin(t * 0.2) * 0.2, g.z + Math.sin(a) * 9);
    tmpV.set(g.x, 1.0, g.z);
    camera.lookAt(tmpV);
    camera.fov = 46; camera.updateProjectionMatrix();
    for (const ma of menuActors) ma.update(dt, { mode: ma.mode, spd: 0 });
    world.update(dt, { map: menuMap, players: [], gatesPowered: false, marks: [], t }, camera, null);
    viewModel.grp.visible = false;
  }
  R.render();
  requestAnimationFrame(frame);
}

// accès console pour le débogage
window.__tourbiere = { get S() { return S; }, cam, keys, camera, R, perf };

// ---------- lancement ----------
enterMenu();
detectServer();
requestAnimationFrame(frame);
const boot = $('#boot');
boot.style.opacity = '0';
setTimeout(() => boot.remove(), 700);
