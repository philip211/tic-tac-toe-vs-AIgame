import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* ============================================================
   Стеклянные шахматы на Three.js
   • Полный шахматный движок (все правила: рокировка, взятие
     на проходе, превращение, шах/мат/пат).
   • ИИ: negamax с альфа-бета отсечением и оценкой позиции.
   • Стеклянные фигуры (MeshPhysicalMaterial: transmission)
     с отражениями окружения (RoomEnvironment + PMREM).
   ============================================================ */

// ======================= ШАХМАТНЫЙ ДВИЖОК =======================
// Клетка: индекс sq = r*8 + c. r=0 — первая горизонталь белых (a1=0, h1=7,
// a8=56, h8=63). Фигура: {t:'p|n|b|r|q|k', c:'w|b'} либо null.

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Таблицы позиционной оценки (строка 0 = 8-я горизонталь, взгляд белых).
const PST = {
  p: [ 0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10,
       5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5,
       5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0 ],
  n: [ -50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40,
       -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
       -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30,
       -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50 ],
  b: [ -20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10,
       -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
       -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10,
       -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20 ],
  r: [ 0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5,
       -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
       -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0 ],
  q: [ -20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10,
       -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5,
       -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20 ],
  k: [ -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
       -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
       -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10,
       20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20 ],
};

const HUMAN = 'w', COMPUTER = 'b';
const opp = (c) => (c === 'w' ? 'b' : 'w');
const onB = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

function initialState() {
  const b = new Array(64).fill(null);
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let c = 0; c < 8; c++) {
    b[c] = { t: back[c], c: 'w' };
    b[8 + c] = { t: 'p', c: 'w' };
    b[48 + c] = { t: 'p', c: 'b' };
    b[56 + c] = { t: back[c], c: 'b' };
  }
  return { board: b, turn: 'w', castling: { wK: true, wQ: true, bK: true, bQ: true }, ep: null };
}

function isAttacked(board, sq, by) {
  const r = sq >> 3, c = sq & 7;
  // пешки
  const pd = by === 'w' ? -1 : 1; // пешка атакующего стоит на строке r+pd
  for (const dc of [-1, 1]) {
    const rr = r + pd, cc = c + dc;
    if (onB(rr, cc)) { const p = board[rr * 8 + cc]; if (p && p.c === by && p.t === 'p') return true; }
  }
  // кони
  for (const [dr, dc] of [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]) {
    const rr = r + dr, cc = c + dc;
    if (onB(rr, cc)) { const p = board[rr * 8 + cc]; if (p && p.c === by && p.t === 'n') return true; }
  }
  // король
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const rr = r + dr, cc = c + dc;
    if (onB(rr, cc)) { const p = board[rr * 8 + cc]; if (p && p.c === by && p.t === 'k') return true; }
  }
  // слон/ферзь (диагонали) и ладья/ферзь (линии)
  const diag = [[1,1],[1,-1],[-1,1],[-1,-1]], orth = [[1,0],[-1,0],[0,1],[0,-1]];
  for (const [dr, dc] of diag) {
    let rr = r + dr, cc = c + dc;
    while (onB(rr, cc)) { const p = board[rr * 8 + cc]; if (p) { if (p.c === by && (p.t === 'b' || p.t === 'q')) return true; break; } rr += dr; cc += dc; }
  }
  for (const [dr, dc] of orth) {
    let rr = r + dr, cc = c + dc;
    while (onB(rr, cc)) { const p = board[rr * 8 + cc]; if (p) { if (p.c === by && (p.t === 'r' || p.t === 'q')) return true; break; } rr += dr; cc += dc; }
  }
  return false;
}

function kingSq(board, color) {
  for (let i = 0; i < 64; i++) { const p = board[i]; if (p && p.t === 'k' && p.c === color) return i; }
  return -1;
}
function inCheck(state, color) { return isAttacked(state.board, kingSq(state.board, color), opp(color)); }

// Псевдо-ходы (без проверки на связку; рокировка добавляется отдельно).
function pseudoMoves(state, color) {
  const b = state.board, moves = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq]; if (!p || p.c !== color) continue;
    const r = sq >> 3, c = sq & 7;
    if (p.t === 'p') {
      const dir = color === 'w' ? 1 : -1;
      const startR = color === 'w' ? 1 : 6;
      const promoR = color === 'w' ? 7 : 0;
      const one = (r + dir) * 8 + c;
      if (onB(r + dir, c) && !b[one]) {
        if (r + dir === promoR) moves.push({ from: sq, to: one, promo: 'q' });
        else {
          moves.push({ from: sq, to: one });
          const two = (r + 2 * dir) * 8 + c;
          if (r === startR && !b[two]) moves.push({ from: sq, to: two, dbl: true });
        }
      }
      for (const dc of [-1, 1]) {
        const rr = r + dir, cc = c + dc;
        if (!onB(rr, cc)) continue;
        const t = rr * 8 + cc, tp = b[t];
        if (tp && tp.c !== color) {
          if (rr === promoR) moves.push({ from: sq, to: t, promo: 'q', cap: true });
          else moves.push({ from: sq, to: t, cap: true });
        } else if (t === state.ep) {
          moves.push({ from: sq, to: t, ep: true, cap: true });
        }
      }
    } else if (p.t === 'n') {
      for (const [dr, dc] of [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]) {
        const rr = r + dr, cc = c + dc; if (!onB(rr, cc)) continue;
        const t = rr * 8 + cc, tp = b[t];
        if (!tp || tp.c !== color) moves.push({ from: sq, to: t, cap: !!tp });
      }
    } else if (p.t === 'k') {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr, cc = c + dc; if (!onB(rr, cc)) continue;
        const t = rr * 8 + cc, tp = b[t];
        if (!tp || tp.c !== color) moves.push({ from: sq, to: t, cap: !!tp });
      }
    } else {
      const dirs = p.t === 'b' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
        : p.t === 'r' ? [[1,0],[-1,0],[0,1],[0,-1]]
        : [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (onB(rr, cc)) {
          const t = rr * 8 + cc, tp = b[t];
          if (!tp) moves.push({ from: sq, to: t });
          else { if (tp.c !== color) moves.push({ from: sq, to: t, cap: true }); break; }
          rr += dr; cc += dc;
        }
      }
    }
  }
  return moves;
}

function makeMove(state, m) {
  const b = state.board.slice();
  const p = b[m.from], color = p.c;
  b[m.from] = null;
  if (m.ep) { const capSq = m.to + (color === 'w' ? -8 : 8); b[capSq] = null; }
  b[m.to] = m.promo ? { t: m.promo, c: color } : p;
  if (m.castle === 'K') { const rr = color === 'w' ? 0 : 7; b[rr * 8 + 5] = b[rr * 8 + 7]; b[rr * 8 + 7] = null; }
  if (m.castle === 'Q') { const rr = color === 'w' ? 0 : 7; b[rr * 8 + 3] = b[rr * 8 + 0]; b[rr * 8 + 0] = null; }
  const cr = { ...state.castling };
  if (p.t === 'k') { if (color === 'w') { cr.wK = cr.wQ = false; } else { cr.bK = cr.bQ = false; } }
  if (m.from === 0 || m.to === 0) cr.wQ = false;
  if (m.from === 7 || m.to === 7) cr.wK = false;
  if (m.from === 56 || m.to === 56) cr.bQ = false;
  if (m.from === 63 || m.to === 63) cr.bK = false;
  const ep = m.dbl ? (m.from + m.to) / 2 : null;
  return { board: b, turn: opp(color), castling: cr, ep };
}

function legalMoves(state) {
  const color = state.turn, legal = [];
  for (const m of pseudoMoves(state, color)) {
    const ns = makeMove(state, m);
    if (!isAttacked(ns.board, kingSq(ns.board, color), opp(color))) legal.push(m);
  }
  // Рокировки
  const r = color === 'w' ? 0 : 7, kSq = r * 8 + 4, b = state.board;
  const canK = color === 'w' ? state.castling.wK : state.castling.bK;
  const canQ = color === 'w' ? state.castling.wQ : state.castling.bQ;
  const king = b[kSq];
  if (king && king.t === 'k' && !isAttacked(b, kSq, opp(color))) {
    if (canK && !b[r*8+5] && !b[r*8+6] && b[r*8+7] && b[r*8+7].t === 'r'
        && !isAttacked(b, r*8+5, opp(color)) && !isAttacked(b, r*8+6, opp(color)))
      legal.push({ from: kSq, to: r*8+6, castle: 'K' });
    if (canQ && !b[r*8+3] && !b[r*8+2] && !b[r*8+1] && b[r*8+0] && b[r*8+0].t === 'r'
        && !isAttacked(b, r*8+3, opp(color)) && !isAttacked(b, r*8+2, opp(color)))
      legal.push({ from: kSq, to: r*8+2, castle: 'Q' });
  }
  return legal;
}

function evaluate(state) {
  let s = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = state.board[sq]; if (!p) continue;
    const idx = p.c === 'w' ? (7 - (sq >> 3)) * 8 + (sq & 7) : sq;
    const v = VAL[p.t] + PST[p.t][idx];
    s += p.c === 'w' ? v : -v;
  }
  return s;
}

function orderMoves(moves) {
  return moves.sort((a, b) => (a.promo ? 800 : 0) + (a.cap ? 100 : 0) - ((b.promo ? 800 : 0) + (b.cap ? 100 : 0)));
}

const MATE = 1000000;
function search(state, depth, alpha, beta) {
  if (depth === 0) return evaluate(state) * (state.turn === 'w' ? 1 : -1);
  const moves = orderMoves(legalMoves(state));
  if (moves.length === 0) return inCheck(state, state.turn) ? -MATE - depth : 0;
  let best = -Infinity;
  for (const m of moves) {
    const v = -search(makeMove(state, m), depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function bestMove(state, depth) {
  const moves = orderMoves(legalMoves(state));
  let best = -Infinity, chosen = [];
  for (const m of moves) {
    const v = -search(makeMove(state, m), depth - 1, -Infinity, Infinity);
    if (v > best + 0.0001) { best = v; chosen = [m]; }
    else if (Math.abs(v - best) <= 0.0001) chosen.push(m);
  }
  // небольшая вариативность при равных ходах (без Math.random — берём по загрузке)
  return chosen[chosen.length > 1 ? (moveCounter % chosen.length) : 0];
}
let moveCounter = 0;

// ======================= 3D-СЦЕНА =======================
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = null; // фон даёт CSS-градиент через прозрачный canvas

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 9, 9);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false;
controls.minDistance = 7;
controls.maxDistance = 26;
controls.maxPolarAngle = Math.PI / 2.15;
controls.rotateSpeed = 0.7;
controls.target.set(0, 0.4, 0);

// Окружение для стеклянных отражений/преломлений
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

// Свет
scene.add(new THREE.AmbientLight(0xffffff, 0.25));
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(6, 14, 8);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -8; key.shadow.camera.right = 8;
key.shadow.camera.top = 8; key.shadow.camera.bottom = -8;
key.shadow.camera.near = 1; key.shadow.camera.far = 40;
key.shadow.bias = -0.0004;
scene.add(key);
const rim1 = new THREE.PointLight(0x66ccff, 60, 40); rim1.position.set(-9, 5, -7); scene.add(rim1);
const rim2 = new THREE.PointLight(0xff77cc, 45, 40); rim2.position.set(9, 4, 7); scene.add(rim2);

// Отражающий пол под доской
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(26, 64),
  new THREE.MeshStandardMaterial({ color: 0x0a0d16, roughness: 0.18, metalness: 0.9, envMapIntensity: 1.0 })
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.42;
floor.receiveShadow = true;
scene.add(floor);

const boardGroup = new THREE.Group();
scene.add(boardGroup);

// Позиция клетки в мире: белые (r=0) ближе к камере (+z).
function worldPos(r, c) { return new THREE.Vector3(c - 3.5, 0, 3.5 - r); }

// ---------- Материалы стекла ----------
function glassMaterial(color, dark) {
  return new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0,
    roughness: dark ? 0.12 : 0.03,
    transmission: 1,
    thickness: dark ? 2.2 : 1.4,
    ior: 1.52,
    attenuationColor: new THREE.Color(dark ? 0x0b1a2a : 0x88ccff),
    attenuationDistance: dark ? 1.6 : 3.5,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.6,
    transparent: true,
  });
}
const matWhite = glassMaterial(0xeaf6ff, false);
matWhite.attenuationColor = new THREE.Color(0xbfe6ff);
matWhite.attenuationDistance = 1.4;
matWhite.thickness = 1.9;
const matBlack = glassMaterial(0x2a3550, true);

// Клетки доски — глянцевое тёмное/светлое стекло
const lightTileMat = new THREE.MeshPhysicalMaterial({ color: 0x33507a, roughness: 0.08, metalness: 0.2, transmission: 0.55, thickness: 0.6, ior: 1.45, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.4, transparent: true });
const darkTileMat  = new THREE.MeshPhysicalMaterial({ color: 0x0d1830, roughness: 0.12, metalness: 0.3, transmission: 0.35, thickness: 0.6, ior: 1.45, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.2, transparent: true });

// Оправа доски
const frameMat = new THREE.MeshStandardMaterial({ color: 0x0b1020, roughness: 0.25, metalness: 0.8, envMapIntensity: 1.2 });
const frame = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.5, 9.4), frameMat);
frame.position.y = -0.28; frame.receiveShadow = true; frame.castShadow = true;
boardGroup.add(frame);
const glassSlab = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.16, 8.2),
  new THREE.MeshPhysicalMaterial({ color: 0x16233f, roughness: 0.05, metalness: 0.1, transmission: 0.7, thickness: 1.2, ior: 1.5, envMapIntensity: 1.3, transparent: true }));
glassSlab.position.y = -0.04; boardGroup.add(glassSlab);

// Клетки
const tileGeo = new THREE.BoxGeometry(0.96, 0.1, 0.96);
for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
  const mat = ((r + c) % 2 === 0) ? darkTileMat : lightTileMat;
  const tile = new THREE.Mesh(tileGeo, mat);
  const p = worldPos(r, c); tile.position.set(p.x, 0.06, p.z);
  tile.receiveShadow = true;
  boardGroup.add(tile);
}

// Невидимые «хит-боксы» для клика по любой клетке (в т.ч. занятой)
const pickMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const pickGeo = new THREE.BoxGeometry(0.98, 2.0, 0.98);
const pickers = [];
for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
  const m = new THREE.Mesh(pickGeo, pickMat);
  const p = worldPos(r, c); m.position.set(p.x, 0.9, p.z);
  m.userData.sq = r * 8 + c;
  boardGroup.add(m); pickers.push(m);
}

// ---------- Геометрия фигур (шаблоны) ----------
function lathe(points, seg = 48) {
  return new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), seg);
}
function partMesh(geo, mat, y = 0, extra) { const m = new THREE.Mesh(geo, mat); m.position.y = y; if (extra) extra(m); return m; }

function buildTemplates() {
  const T = {};
  // Пешка
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.30,0],[0.30,0.05],[0.20,0.09],[0.13,0.20],[0.10,0.30],[0.15,0.36],[0.12,0.40]]), null));
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), null); head.position.y = 0.52; g.add(head);
    T.p = g;
  }
  // Ладья
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.32,0],[0.32,0.06],[0.22,0.10],[0.17,0.40],[0.20,0.52],[0.28,0.56],[0.28,0.66],[0,0.66]]), null));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.1), null);
      b.position.set(Math.cos(a) * 0.22, 0.70, Math.sin(a) * 0.22); g.add(b);
    }
    T.r = g;
  }
  // Конь (стилизованный)
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.32,0],[0.32,0.06],[0.22,0.10],[0.16,0.26],[0.20,0.34],[0,0.36]]), null));
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 0.3), null);
    neck.position.set(0, 0.60, -0.02); neck.rotation.x = -0.28; g.add(neck);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.42), null);
    head.position.set(0, 0.86, 0.10); head.rotation.x = 0.15; g.add(head);
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.16), null);
    muzzle.position.set(0, 0.80, 0.30); g.add(muzzle);
    for (const s of [-1, 1]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 12), null); ear.position.set(s * 0.06, 1.0, -0.02); g.add(ear); }
    T.n = g;
  }
  // Слон
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.31,0],[0.31,0.06],[0.20,0.10],[0.13,0.26],[0.17,0.40],[0.11,0.50],[0.16,0.58],[0.10,0.72],[0,0.82]]), null));
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 18), null); top.position.y = 0.9; g.add(top);
    T.b = g;
  }
  // Ферзь
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.34,0],[0.34,0.06],[0.22,0.11],[0.15,0.34],[0.18,0.60],[0.26,0.74],[0.30,0.82]]), null));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), null);
      s.position.set(Math.cos(a) * 0.26, 0.86, Math.sin(a) * 0.26); g.add(s);
    }
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.10, 24, 18), null); c.position.y = 0.94; g.add(c);
    T.q = g;
  }
  // Король
  {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(lathe([[0,0],[0.35,0],[0.35,0.06],[0.23,0.11],[0.16,0.36],[0.19,0.64],[0.27,0.80],[0.31,0.90]]), null));
    const vert = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.09), null); vert.position.y = 1.10; g.add(vert);
    const horiz = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 0.09), null); horiz.position.y = 1.08; g.add(horiz);
    T.k = g;
  }
  return T;
}
const TEMPLATES = buildTemplates();
const PIECE_SCALE = 1.15;

function makePiece(type, color) {
  const g = TEMPLATES[type].clone();
  const mat = color === 'w' ? matWhite : matBlack;
  g.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = true; } });
  g.scale.setScalar(PIECE_SCALE);
  // чёрные фигуры развернём, чтобы кони смотрели друг на друга
  if (color === 'b') g.rotation.y = Math.PI;
  g.userData.type = type; g.userData.color = color;
  return g;
}

// ---------- Состояние и синхронизация ----------
let state = initialState();
const pieceMeshes = new Array(64).fill(null);

function spawnPiece(sq) {
  const p = state.board[sq]; if (!p) return;
  const g = makePiece(p.t, p.c);
  const w = worldPos(sq >> 3, sq & 7); g.position.set(w.x, 0.12, w.z);
  boardGroup.add(g); pieceMeshes[sq] = g;
}
function clearPieces() { for (let i = 0; i < 64; i++) if (pieceMeshes[i]) { boardGroup.remove(pieceMeshes[i]); pieceMeshes[i] = null; } }
function syncPieces() {
  for (let sq = 0; sq < 64; sq++) {
    const want = state.board[sq], have = pieceMeshes[sq];
    if (!want && have) { boardGroup.remove(have); pieceMeshes[sq] = null; }
    else if (want && (!have || have.userData.type !== want.t || have.userData.color !== want.c)) {
      if (have) boardGroup.remove(have);
      spawnPiece(sq);
    } else if (want && have) {
      const w = worldPos(sq >> 3, sq & 7); have.position.set(w.x, 0.12, w.z);
    }
  }
}
function buildAllPieces() { clearPieces(); for (let sq = 0; sq < 64; sq++) spawnPiece(sq); }
buildAllPieces();

// ---------- Подсветка выбора и ходов ----------
const highlightMat = new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.85 });
const captureMat = new THREE.MeshBasicMaterial({ color: 0xff5c8a, transparent: true, opacity: 0.9 });
const selectMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9 });
const markers = new THREE.Group(); boardGroup.add(markers);
let selected = -1, humanLegal = [];

function clearMarkers() { while (markers.children.length) markers.remove(markers.children[0]); }
function showSelection(sq) {
  const w = worldPos(sq >> 3, sq & 7);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 12, 40), selectMat);
  ring.rotation.x = -Math.PI / 2; ring.position.set(w.x, 0.13, w.z); ring.userData.spin = true; markers.add(ring);
  for (const m of humanLegal) if (m.from === sq) {
    const t = worldPos(m.to >> 3, m.to & 7);
    if (m.cap || state.board[m.to]) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 12, 40), captureMat);
      r.rotation.x = -Math.PI / 2; r.position.set(t.x, 0.13, t.z); r.userData.spin = true; markers.add(r);
    } else {
      const d = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 24), highlightMat);
      d.position.set(t.x, 0.14, t.z); d.userData.pulse = true; markers.add(d);
    }
  }
}

// ---------- Анимации ----------
const anims = [];
function animateMove(group, from, to, arc, onDone) {
  anims.push({ group, from: from.clone(), to: to.clone(), t: 0, dur: 0.42, arc, onDone });
}
function fadeOut(group, onDone) {
  anims.push({ fade: group, t: 0, dur: 0.3, onDone });
}
const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

// ---------- Ход игрока и ИИ ----------
let busy = false, gameOver = false;
const DEPTH = { 1: 2, 2: 3, 3: 4 };
let aiDepth = 3;

function refreshHumanLegal() { humanLegal = state.turn === HUMAN ? legalMoves(state) : []; }
refreshHumanLegal();

function applyMove(m, onComplete) {
  const moverSq = m.from;
  const group = pieceMeshes[moverSq];
  const fromW = worldPos(moverSq >> 3, moverSq & 7).setY(0.12);
  const toW = worldPos(m.to >> 3, m.to & 7).setY(0.12);

  // фигура, которую бьём (обычное взятие)
  if (state.board[m.to]) { const cap = pieceMeshes[m.to]; if (cap) fadeOut(cap); }
  // взятие на проходе
  if (m.ep) { const capSq = m.to + (state.turn === 'w' ? -8 : 8); const cap = pieceMeshes[capSq]; if (cap) fadeOut(cap); }

  // применяем к логике
  const mover = state.board[m.from];
  state = makeMove(state, m);
  moveCounter++;

  // анимация основной фигуры
  if (group) {
    pieceMeshes[m.to] = group; if (pieceMeshes[moverSq] === group) pieceMeshes[moverSq] = null;
    animateMove(group, fromW, toW, mover.t === 'n' ? 0.9 : 0.45, () => {});
  }
  // рокировка: двигаем ладью
  if (m.castle) {
    const r = (m.to >> 3);
    const rookFrom = m.castle === 'K' ? r * 8 + 7 : r * 8 + 0;
    const rookTo = m.castle === 'K' ? r * 8 + 5 : r * 8 + 3;
    const rg = pieceMeshes[rookFrom];
    if (rg) { pieceMeshes[rookTo] = rg; pieceMeshes[rookFrom] = null;
      animateMove(rg, worldPos(rookFrom >> 3, rookFrom & 7).setY(0.12), worldPos(rookTo >> 3, rookTo & 7).setY(0.12), 0.3, () => {}); }
  }

  // после завершения всех анимаций — синхронизация и продолжение
  if (anims.length === 0) { syncPieces(); onComplete(); }
  else pendingDone.push(() => { syncPieces(); onComplete(); });
}
const pendingDone = [];

function afterMove() {
  const moves = legalMoves(state);
  const check = inCheck(state, state.turn);
  if (moves.length === 0) {
    gameOver = true;
    setStatus(check ? (state.turn === HUMAN ? 'Мат! Победил компьютер.' : 'Мат! Вы победили! 🎉')
                    : 'Пат — ничья.', check ? (state.turn === HUMAN ? 'o' : 'x') : null);
    updateCaptured(); return;
  }
  if (state.turn === HUMAN) {
    refreshHumanLegal();
    setStatus(check ? 'Вам шах! Ваш ход.' : 'Ваш ход.', 'x');
    busy = false;
  } else {
    setStatus(check ? 'Шах! Компьютер думает…' : 'Компьютер думает…', 'o');
    busy = true;
    setTimeout(() => {
      const m = bestMove(state, aiDepth);
      if (!m) { gameOver = true; return; }
      applyMove(m, afterMove);
    }, 120);
  }
  updateCaptured();
}

function tryHumanSelectOrMove(sq) {
  if (busy || gameOver || state.turn !== HUMAN) return;
  const target = humanLegal.filter((m) => m.from === selected).find((m) => m.to === sq);
  if (selected !== -1 && target) {
    clearMarkers(); selected = -1;
    busy = true;
    applyMove(target, afterMove);
    return;
  }
  const p = state.board[sq];
  if (p && p.c === HUMAN) { selected = sq; clearMarkers(); showSelection(sq); }
  else { selected = -1; clearMarkers(); }
}

// ---------- Взаимодействие (тап vs перетаскивание) ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downX = 0, downY = 0, downT = 0;
canvas.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; downT = performance.now(); });
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8 || performance.now() - downT > 500) return;
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(pickers, false);
  if (hits.length) tryHumanSelectOrMove(hits[0].object.userData.sq);
});

// ---------- UI ----------
const statusEl = document.getElementById('status');
function setStatus(text, who) {
  statusEl.textContent = text;
  statusEl.className = who === 'x' ? 'x-color' : who === 'o' ? 'o-color' : '';
}
const GLYPH = { w: { k:'♔',q:'♕',r:'♖',b:'♗',n:'♘',p:'♙' }, b: { k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟' } };
function updateCaptured() {
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const cnt = { w: { p:0,n:0,b:0,r:0,q:0 }, b: { p:0,n:0,b:0,r:0,q:0 } };
  for (const sq of state.board) if (sq) cnt[sq.c][sq.t] !== undefined && cnt[sq.c][sq.t]++;
  const lost = (color) => {
    let s = '';
    for (const t of ['q','r','b','n','p']) { const n = start[t] - cnt[color][t]; for (let i = 0; i < n; i++) s += GLYPH[color][t]; }
    return s || '—';
  };
  document.getElementById('cap-w').textContent = lost('w'); // фигуры белых, которых не стало
  document.getElementById('cap-b').textContent = lost('b');
}

function newGame() {
  state = initialState(); gameOver = false; busy = false; selected = -1; moveCounter = 0;
  clearMarkers(); buildAllPieces(); anims.length = 0; pendingCallbacks.length = 0;
  refreshHumanLegal(); setStatus('Ваш ход.', 'x'); updateCaptured();
}
document.getElementById('reset-btn').addEventListener('click', newGame);
document.getElementById('difficulty').addEventListener('change', (e) => { aiDepth = DEPTH[+e.target.value] || 3; newGame(); });

// ---------- Рендер-цикл ----------
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.getElapsedTime();

  for (let i = anims.length - 1; i >= 0; i--) {
    const a = anims[i]; a.t += dt / a.dur;
    if (a.group) {
      const p = Math.min(1, a.t), e = easeInOut(p);
      a.group.position.x = a.from.x + (a.to.x - a.from.x) * e;
      a.group.position.z = a.from.z + (a.to.z - a.from.z) * e;
      a.group.position.y = 0.12 + Math.sin(p * Math.PI) * a.arc;
    } else if (a.fade) {
      const p = Math.min(1, a.t);
      a.fade.scale.setScalar(PIECE_SCALE * (1 - p));
      a.fade.position.y = 0.12 + p * 0.6;
    }
    if (a.t >= 1) { if (a.fade) boardGroup.remove(a.fade); if (a.onDone) a.onDone(); anims.splice(i, 1); }
  }
  if (anims.length === 0 && pendingDone.length) {
    const cbs = pendingDone.splice(0); for (const cb of cbs) cb();
  }

  markers.children.forEach((m) => {
    if (m.userData.spin) m.rotation.z += dt * 1.5;
    if (m.userData.pulse) { const s = 1 + Math.sin(t * 5) * 0.15; m.scale.set(s, 1, s); }
  });

  controls.update();
  renderer.render(scene, camera);
}

// ---------- Адаптивная камера ----------
function fitCamera() {
  const aspect = window.innerWidth / window.innerHeight;
  const R = 6.2;
  const vFov = camera.fov * Math.PI / 180;
  const distV = R / Math.sin(vFov / 2);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const distH = R / Math.sin(hFov / 2);
  const dist = Math.min(24, Math.max(distV, distH) * 1.05);
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
  camera.position.copy(controls.target).add(dir.multiplyScalar(dist));
  controls.update();
}
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  fitCamera();
});

// ---------- Старт ----------
fitCamera();
setStatus('Ваш ход.', 'x');
updateCaptured();
animate();

// Небольшой хук для автоматизации/отладки (безвреден для игры)
window.__chess = {
  tap: (sq) => tryHumanSelectOrMove(sq),
  get turn() { return state.turn; },
  get busy() { return busy; },
  get over() { return gameOver; },
};
