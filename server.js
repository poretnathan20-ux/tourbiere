'use strict';
/*
 * Tourbière — serveur multijoueur.
 * Le serveur fait tourner la simulation (public/js/sim.js) de chaque partie et envoie
 * l'état aux joueurs 20 fois par seconde. Les places vides sont tenues par des bots.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const Sim = require('./public/js/sim.js');

const PORT = process.env.PORT || 3000;
const TICK = 1 / 30;
const SEND_EVERY = 2;            // envoi 1 tick sur 2 → 15 instantanés/s
const PUBLIC_WAIT_MS = 25000;    // partie publique : lancement auto après 25 s
const MAX_HUMANS = 5;

const app = express();
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));
app.get('/health', (_req, res) => res.json({ ok: true, lobbies: lobbies.size, games: games.size }));
const httpServer = http.createServer(app);
const io = new Server(httpServer, { pingInterval: 10000, pingTimeout: 20000 });

const lobbies = new Map(); // code -> lobby
const games = new Map();   // code -> partie en cours
const clean = (n) => (String(n || '').replace(/[<>&"'`]/g, '').trim().slice(0, 16) || 'Survivant' + Math.floor(100 + Math.random() * 900));
const cleanRole = (r) => (r === 'killer' ? 'killer' : 'survivor');
const cleanChar = (c) => Math.max(0, Math.min(Sim.SURVIVORS.length - 1, Math.floor(Number(c)) || 0));
const newCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (lobbies.has(c) || games.has(c));
  return c;
};

function lobbyView(l) {
  return {
    code: l.code, isPublic: l.isPublic, host: l.host,
    startsIn: l.startAt ? Math.max(0, Math.ceil((l.startAt - Date.now()) / 1000)) : null,
    members: l.members.map((m) => ({ id: m.id, name: m.name, role: m.role, char: m.char })),
  };
}
function sendLobby(l) { io.to('L' + l.code).emit('lobby', lobbyView(l)); }

function makeLobby(isPublic) {
  const l = { code: newCode(), isPublic, host: null, members: [], startAt: isPublic ? Date.now() + PUBLIC_WAIT_MS : null, timer: null };
  lobbies.set(l.code, l);
  if (isPublic) l.timer = setTimeout(() => startGame(l), PUBLIC_WAIT_MS);
  return l;
}

function joinLobby(socket, l) {
  leaveAll(socket);
  if (l.members.length >= MAX_HUMANS) return socket.emit('err', 'Salon complet.');
  const me = socket.data;
  l.members.push({ id: socket.id, name: me.name, role: me.role, char: me.char });
  if (!l.host) l.host = socket.id;
  socket.join('L' + l.code);
  socket.data.lobby = l.code;
  sendLobby(l);
  if (l.members.length >= MAX_HUMANS) startGame(l);
}

function leaveAll(socket) {
  const code = socket.data.lobby;
  if (code && lobbies.has(code)) {
    const l = lobbies.get(code);
    l.members = l.members.filter((m) => m.id !== socket.id);
    socket.leave('L' + code);
    if (l.host === socket.id) l.host = l.members[0] ? l.members[0].id : null;
    if (!l.members.length) { clearTimeout(l.timer); lobbies.delete(code); } else sendLobby(l);
  }
  socket.data.lobby = null;
  const gcode = socket.data.game;
  if (gcode && games.has(gcode)) {
    const G = games.get(gcode);
    Sim.replaceWithBot(G.sim, socket.id);
    G.humans.delete(socket.id);
    socket.leave('G' + gcode);
    G.sim.events.push({ type: 'left', id: socket.id });
    if (!G.humans.size) endGame(gcode);
  }
  socket.data.game = null;
}

function startGame(l) {
  if (!lobbies.has(l.code) || !l.members.length) return;
  clearTimeout(l.timer);
  lobbies.delete(l.code);
  // rôles : un seul tueur ; les autres survivants ; personnages uniques
  const humans = l.members.slice();
  let killerId = (humans.find((m) => m.role === 'killer') || {}).id || null;
  if (!killerId && humans.length === MAX_HUMANS) killerId = humans[humans.length - 1].id;
  const used = new Set();
  const defs = [];
  const survHumans = humans.filter((m) => m.id !== killerId).slice(0, 4);
  for (const m of survHumans) {
    let c = m.char;
    if (used.has(c)) c = [0, 1, 2, 3].find((x) => !used.has(x));
    used.add(c);
    defs.push({ id: m.id, name: m.name, role: 'survivor', char: c, isBot: false });
  }
  const botNames = Sim.BOT_NAMES.slice().sort(() => Math.random() - 0.5);
  while (defs.length < 4) {
    const c = [0, 1, 2, 3].find((x) => !used.has(x)); used.add(c);
    defs.push({ id: 'bot' + defs.length, name: botNames.pop(), role: 'survivor', char: c, isBot: true });
  }
  if (killerId) defs.push({ id: killerId, name: humans.find((m) => m.id === killerId).name, role: 'killer', char: 0, isBot: false });
  else defs.push({ id: 'botK', name: Sim.KILLER.name, role: 'killer', char: 0, isBot: true });

  const seed = Math.floor(Math.random() * 1e9);
  const sim = Sim.createGame({ seed, players: defs });
  const G = { code: l.code, sim, humans: new Set(), tick: 0, interval: null, ended: false };
  games.set(l.code, G);
  for (const m of humans) {
    const s = io.sockets.sockets.get(m.id);
    if (!s) continue;
    s.leave('L' + l.code);
    s.join('G' + l.code);
    s.data.lobby = null; s.data.game = l.code;
    G.humans.add(m.id);
    // un 6e joueur éventuel (2 tueurs voulus) est spectateur : on ne le garde pas
    if (!defs.some((d) => d.id === m.id)) { s.emit('err', 'Partie pleine.'); continue; }
    s.emit('gameStart', { seed, you: m.id, players: defs.map(({ id, name, role, char, isBot }) => ({ id, name, role, char, isBot })) });
  }
  G.interval = setInterval(() => tickGame(G), TICK * 1000);
}

function tickGame(G) {
  const sim = G.sim;
  Sim.step(sim, TICK);
  G.tick++;
  if (G.tick % SEND_EVERY === 0 || sim.phase === 'end') {
    const snap = Sim.snapshot(sim);
    const evs = sim.events;
    sim.events = [];
    const shared = evs.filter((e) => !e.to);
    for (const id of G.humans) {
      const s = io.sockets.sockets.get(id);
      if (!s) continue;
      const mine = evs.filter((e) => e.to === id);
      s.emit('snap', { s: snap, e: mine.length ? shared.concat(mine) : shared });
    }
  }
  if (sim.phase === 'end') {
    G.endTicks = (G.endTicks || 0) + 1;
    if (G.endTicks > 30 * 30) endGame(G.code); // 30 s après la fin
  }
}

function endGame(code) {
  const G = games.get(code);
  if (!G) return;
  clearInterval(G.interval);
  games.delete(code);
  for (const id of G.humans) { const s = io.sockets.sockets.get(id); if (s) { s.leave('G' + code); s.data.game = null; } }
}

io.on('connection', (socket) => {
  socket.data = { name: 'Survivant', role: 'survivor', char: 0, lobby: null, game: null, lastInput: 0 };
  socket.on('hello', (o) => {
    o = o || {};
    socket.data.name = clean(o.name); socket.data.role = cleanRole(o.role); socket.data.char = cleanChar(o.char);
    const l = socket.data.lobby && lobbies.get(socket.data.lobby);
    if (l) { const m = l.members.find((x) => x.id === socket.id); if (m) Object.assign(m, { name: socket.data.name, role: socket.data.role, char: socket.data.char }); sendLobby(l); }
  });
  socket.on('quick', () => {
    let l = [...lobbies.values()].find((x) => x.isPublic && x.members.length < MAX_HUMANS);
    if (!l) l = makeLobby(true);
    joinLobby(socket, l);
  });
  socket.on('create', () => joinLobby(socket, makeLobby(false)));
  socket.on('join', (code) => {
    const l = lobbies.get(String(code || '').toUpperCase().trim());
    if (!l) return socket.emit('err', 'Aucun salon avec ce code.');
    joinLobby(socket, l);
  });
  socket.on('launch', () => {
    const l = socket.data.lobby && lobbies.get(socket.data.lobby);
    if (l && l.host === socket.id) startGame(l);
  });
  socket.on('leave', () => leaveAll(socket));
  socket.on('input', (inp) => {
    const G = socket.data.game && games.get(socket.data.game);
    if (!G || !inp || typeof inp !== 'object') return;
    const now = Date.now();
    if (now - socket.data.lastInput < 15) return; // anti-inondation
    socket.data.lastInput = now;
    const num = (v) => (Number.isFinite(+v) ? +v : 0);
    Sim.setInput(G.sim, socket.id, {
      claim: true, x: num(inp.x), z: num(inp.z), yaw: num(inp.yaw),
      run: !!inp.run, crouch: !!inp.crouch, interact: !!inp.interact,
      space: num(inp.space) | 0, attack: num(inp.attack) | 0, wiggle: num(inp.wiggle) | 0,
      skill: inp.skill && typeof inp.skill === 'object' ? { id: num(inp.skill.id) | 0, res: ['great', 'good', 'miss'].includes(inp.skill.res) ? inp.skill.res : 'miss' } : null,
    });
  });
  socket.on('disconnect', () => leaveAll(socket));
});

// rafraîchit le compte à rebours des salons publics
setInterval(() => { for (const l of lobbies.values()) if (l.isPublic) sendLobby(l); }, 1000);

httpServer.listen(PORT, () => console.log(`Tourbière : http://localhost:${PORT}`));
