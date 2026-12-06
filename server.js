// Trivia Night Live — a tiny party-trivia server with no dependencies.
// Run:  node server.js        (Node 18 or newer)
// Big screen:  http://<this computer>:3000/host
// Phones:      http://<this computer>:3000

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST_PIN = String(process.env.HOST_PIN || 'trivia');
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const QUESTIONS_FILE = path.join(ROOT, 'questions.json');

// ---------- Questions ----------
// Text matching for typed answers: ignores case, accents, spaces and punctuation, and forgives one typo.
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function close(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function loadQuestions() {
  try {
    const raw = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.questions;
    const out = [];
    list.forEach((q, i) => {
      if (q.type === 'clues') {
        const clues = (q.clues || []).map(c => typeof c === 'string' ? { text: c } : c).filter(c => c && (c.text || c.image))
          .map(c => ({ text: String(c.text || ''), image: c.image ? String(c.image) : null }));
        if (!q.answer || !clues.length) { console.warn(`Skipping question ${i + 1}: a clues question needs "answer" and "clues"`); return; }
        const clueSeconds = Math.max(3, Math.min(60, Number(q.clueSeconds) || 8));
        out.push({
          type: 'clues', text: String(q.question || 'Adivina la palabra'), answer: String(q.answer),
          accept: [q.answer, ...(q.accept || [])].map(norm).filter(Boolean),
          clues, clueSeconds, options: [],
          time: Math.max(10, Math.min(300, Number(q.seconds) || clueSeconds * clues.length + 20)),
        });
        return;
      }
      const options = (q.options || []).map(String).filter(Boolean).slice(0, 4);
      const poll = q.type === 'poll';
      let correct = poll ? null : q.correct;
      if (typeof correct === 'string') correct = options.findIndex(o => o.toLowerCase() === correct.toLowerCase());
      if (!q.question || options.length < 2) { console.warn(`Skipping question ${i + 1}: needs a question and at least 2 options`); return; }
      if (!poll && !(Number.isInteger(correct) && correct >= 0 && correct < options.length)) { console.warn(`Skipping question ${i + 1}: "correct" must match one of the options`); return; }
      out.push({
        type: poll ? 'poll' : 'quiz',
        text: String(q.question),
        options,
        correct,
        time: Math.max(5, Math.min(120, Number(q.seconds) || 20)),
        image: q.image ? String(q.image) : null,
        audio: q.audio ? String(q.audio) : null,
      });
    });
    return out;
  } catch (e) {
    console.error('Could not read questions.json:', e.message);
    return [];
  }
}
let QUESTIONS = loadQuestions();

// ---------- Game state ----------
const G = {
  phase: 'lobby',          // lobby | question | reveal | board | final
  qi: -1,
  endsAt: 0,
  players: new Map(),      // id -> {id, name, score, gained}
  answers: new Map(),      // id -> {c, t}           (multiple-choice questions)
  solved: [],              // [{id, t}] in finishing order (clue questions)
  lastGuess: new Map(),    // id -> time of last guess (to slow down spamming)
  revealed: 0,             // clues shown so far
  counts: [],
  timer: null,
  clueTimer: null,
};
const clients = new Set(); // {res, role:'host'|'player', id}

const cur = () => QUESTIONS[G.qi];
const keyOf = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
const connectedIds = () => new Set([...clients].filter(c => c.role === 'player').map(c => c.id));
const CLUE_POINTS = [1000, 800, 600];
const media = f => f ? '/media/' + encodeURIComponent(f) : null;

function board() {
  return [...G.players.values()].sort((a, b) => b.score - a.score);
}

function publicQuestion(q, forHost) {
  if (!q) return null;
  if (q.type === 'clues') {
    const shown = G.phase === 'reveal' ? q.clues.length : G.revealed;
    return { kind: 'clues', text: q.text, time: q.time, totalClues: q.clues.length,
      clues: q.clues.slice(0, shown).map(c => ({ text: c.text, image: forHost ? media(c.image) : null })) };
  }
  const o = { kind: 'choice', text: q.text, options: q.options, poll: q.type === 'poll', time: q.time, hasImage: !!q.image, hasAudio: !!q.audio };
  if (forHost) { o.image = media(q.image); o.audio = media(q.audio); }
  return o;
}

function stateFor(client) {
  const q = cur();
  const live = connectedIds();
  const b = board();
  const s = {
    now: Date.now(), phase: G.phase, qi: G.qi, total: QUESTIONS.length, endsAt: G.endsAt,
    playerCount: [...G.players.values()].filter(p => live.has(p.id)).length,
  };
  const clues = q && q.type === 'clues';
  if (q && (G.phase === 'question' || G.phase === 'reveal')) s.q = publicQuestion(q, client.role === 'host');
  if (G.phase === 'reveal') {
    if (clues) s.answer = q.answer;
    else { s.correct = q.type === 'poll' ? null : q.correct; s.counts = G.counts; }
  }
  if (clues && (G.phase === 'question' || G.phase === 'reveal')) {
    s.solvers = G.solved.map((x, i) => ({ name: G.players.get(x.id)?.name || '?', place: i + 1, points: CLUE_POINTS[i] || 400 }));
  }
  if (client.role === 'host') {
    const done = id => clues ? G.solved.some(x => x.id === id) : G.answers.has(id);
    s.players = [...G.players.values()].filter(p => live.has(p.id) || p.score > 0).map(p => ({ id: p.id, name: p.name, online: live.has(p.id), answered: done(p.id) }));
    s.board = b.slice(0, 30).map(p => ({ name: p.name, score: p.score, gained: p.gained }));
    if (G.phase === 'reveal' && !clues) {
      s.who = q.options.map(() => []);
      for (const [id, a] of G.answers) { const p = G.players.get(id); if (p) s.who[a.c].push(p.name); }
    }
    s.joinUrls = lanUrls();
  } else {
    const p = G.players.get(client.id);
    const rank = b.findIndex(x => x.id === client.id);
    const place = G.solved.findIndex(x => x.id === client.id);
    s.me = p ? {
      name: p.name, score: p.score, gained: p.gained, rank: rank + 1,
      picked: G.answers.has(p.id) ? G.answers.get(p.id).c : null,
      place: place >= 0 ? place + 1 : null,
      ahead: rank > 0 ? { name: b[rank - 1].name, gap: b[rank - 1].score - p.score } : null,
    } : null;
  }
  return s;
}

function send(client) {
  try { client.res.write(`data: ${JSON.stringify(stateFor(client))}\n\n`); } catch { /* closed */ }
}
let pending = false;
function broadcast() {
  if (pending) return;
  pending = true;
  setImmediate(() => { pending = false; clients.forEach(send); });
}

function stopTimers() { clearTimeout(G.timer); clearInterval(G.clueTimer); G.clueTimer = null; }
function nextClue() {
  const q = cur();
  if (!q || q.type !== 'clues' || G.phase !== 'question' || G.revealed >= q.clues.length) return;
  G.revealed++;
  if (G.revealed >= q.clues.length) { clearInterval(G.clueTimer); G.clueTimer = null; }
  broadcast();
}
function startQuestion(i) {
  stopTimers();
  G.qi = i;
  const q = cur();
  if (!q) return finish();
  G.phase = 'question';
  G.answers.clear(); G.solved = []; G.lastGuess.clear();
  G.counts = [];
  G.players.forEach(p => { p.gained = 0; });
  G.endsAt = Date.now() + q.time * 1000;
  G.timer = setTimeout(reveal, q.time * 1000 + 300);
  if (q.type === 'clues') { G.revealed = 1; G.clueTimer = setInterval(nextClue, q.clueSeconds * 1000); }
  broadcast();
}
function reveal() {
  const q = cur();
  if (!q || G.phase !== 'question') return;
  stopTimers();
  if (q.type === 'clues') {
    G.solved.forEach((x, i) => { const p = G.players.get(x.id); if (p) { p.gained = CLUE_POINTS[i] || 400; p.score += p.gained; } });
    G.phase = 'reveal';
    return broadcast();
  }
  G.counts = q.options.map(() => 0);
  const dur = q.time * 1000;
  for (const [id, a] of G.answers) {
    G.counts[a.c]++;
    const p = G.players.get(id);
    if (!p) continue;
    let g = 0;
    if (q.type === 'poll') g = 100;
    else if (a.c === q.correct) g = 500 + Math.round(500 * Math.max(0, Math.min(1, (G.endsAt - a.t) / dur)));
    p.gained = g;
    p.score += g;
  }
  G.phase = 'reveal';
  broadcast();
}
function finish() { stopTimers(); G.phase = 'final'; broadcast(); }
function next() {
  const q = cur();
  const last = G.qi === QUESTIONS.length - 1;
  if (G.phase === 'lobby') return startQuestion(0);
  if (G.phase === 'question') return reveal();
  if (G.phase === 'reveal') {
    if (last) return finish();
    if (q.type === 'poll') return startQuestion(G.qi + 1);
    G.phase = 'board'; return broadcast();
  }
  if (G.phase === 'board') return startQuestion(G.qi + 1);
}
function resetGame(keepPlayers) {
  stopTimers();
  QUESTIONS = loadQuestions();
  G.phase = 'lobby'; G.qi = -1; G.answers.clear(); G.solved = []; G.counts = [];
  if (keepPlayers) G.players.forEach(p => { p.score = 0; p.gained = 0; });
  else G.players.clear();
  broadcast();
}
function maybeAllAnswered() {
  if (G.phase !== 'question') return;
  const q = cur();
  const live = connectedIds();
  const active = [...G.players.values()].filter(p => live.has(p.id));
  const done = q && q.type === 'clues' ? id => G.solved.some(x => x.id === id) : id => G.answers.has(id);
  if (active.length && active.every(p => done(p.id))) reveal();
}

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  }
  return out;
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.json': 'application/json' };

function serveFile(res, file) {
  const full = path.resolve(PUBLIC, file);
  if (!full.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(full).pipe(res);
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/events') {
    const pin = url.searchParams.get('pin');
    const id = url.searchParams.get('id');
    let role;
    if (pin !== null) { if (pin !== HOST_PIN) return json(res, 403, { error: 'PIN de anfitrión incorrecto' }); role = 'host'; }
    else if (id && G.players.has(id)) role = 'player';
    else return json(res, 404, { error: 'Jugador desconocido' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const client = { res, role, id };
    clients.add(client);
    send(client);
    broadcast();
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(client); broadcast(); setTimeout(maybeAllAnswered, 50); });
    return;
  }

  if (req.method === 'POST' && p === '/api/join') {
    const b = await readBody(req);
    let name = String(b.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 18);
    if (b.id && G.players.has(b.id)) return json(res, 200, { id: b.id, name: G.players.get(b.id).name });
    if (!name) return json(res, 400, { error: 'Escribe un apodo' });
    const taken = new Set([...G.players.values()].map(x => keyOf(x.name)));
    if (taken.has(keyOf(name))) { let n = 2; while (taken.has(keyOf(`${name.slice(0, 15)} ${n}`))) n++; name = `${name.slice(0, 15)} ${n}`; }
    const id = crypto.randomBytes(9).toString('base64url');
    G.players.set(id, { id, name, score: 0, gained: 0 });
    broadcast();
    return json(res, 200, { id, name });
  }

  if (req.method === 'POST' && p === '/api/answer') {
    const b = await readBody(req);
    const q = cur();
    if (!G.players.has(b.id)) return json(res, 404, { error: 'Jugador desconocido' });
    if (G.phase !== 'question' || b.qi !== G.qi || !q) return json(res, 409, { error: 'Ya es tarde para esa pregunta' });
    if (G.answers.has(b.id)) return json(res, 200, { ok: true });
    if (!Number.isInteger(b.c) || b.c < 0 || b.c >= q.options.length) return json(res, 400, { error: 'Respuesta no válida' });
    G.answers.set(b.id, { c: b.c, t: Date.now() });
    broadcast();
    maybeAllAnswered();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/guess') {
    const b = await readBody(req);
    const q = cur();
    if (!G.players.has(b.id)) return json(res, 404, { error: 'Jugador desconocido' });
    if (G.phase !== 'question' || b.qi !== G.qi || !q || q.type !== 'clues') return json(res, 409, { error: 'Ya es tarde para esa pregunta' });
    const already = G.solved.findIndex(x => x.id === b.id);
    if (already >= 0) return json(res, 200, { correct: true, place: already + 1 });
    const now = Date.now();
    if (now - (G.lastGuess.get(b.id) || 0) < 700) return json(res, 429, { error: 'Más despacio' });
    G.lastGuess.set(b.id, now);
    const g = norm(String(b.text || '').slice(0, 60));
    if (!g) return json(res, 200, { correct: false });
    if (q.accept.some(a => close(g, a))) {
      G.solved.push({ id: b.id, t: now });
      broadcast();
      maybeAllAnswered();
      return json(res, 200, { correct: true, place: G.solved.length });
    }
    return json(res, 200, { correct: false });
  }

  if (req.method === 'POST' && p === '/api/host') {
    const b = await readBody(req);
    if (String(b.pin) !== HOST_PIN) return json(res, 403, { error: 'PIN de anfitrión incorrecto' });
    switch (b.action) {
      case 'check': break;
      case 'next': next(); break;
      case 'clue': nextClue(); break;
      case 'reveal': reveal(); break;
      case 'again': resetGame(true); break;
      case 'reset': resetGame(false); break;
      case 'kick': if (G.players.delete(b.playerId)) { G.answers.delete(b.playerId); broadcast(); } break;
      default: return json(res, 400, { error: 'Unknown action' });
    }
    return json(res, 200, { ok: true, questions: QUESTIONS.length });
  }

  if (req.method === 'GET') {
    if (p === '/' || p === '/play') return serveFile(res, 'play.html');
    if (p === '/host') return serveFile(res, 'host.html');
    return serveFile(res, decodeURIComponent(p.slice(1)));
  }
  res.writeHead(405); res.end();
});

server.listen(PORT, () => {
  console.log(`\nTrivia Night Live is running with ${QUESTIONS.length} questions.`);
  console.log(`Big screen (host):  http://localhost:${PORT}/host   (PIN: ${HOST_PIN})`);
  const urls = lanUrls();
  if (urls.length) console.log(`Phones on the same Wi-Fi open:  ${urls.join('  or  ')}`);
  console.log('Press Ctrl+C to stop.\n');
});
