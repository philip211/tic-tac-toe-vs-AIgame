import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ============================================================
   3D Крестики-нолики на Three.js
   Игрок (X) против AI (O). AI использует минимакс с альфа-бета
   отсечением — сложность задаётся глубиной поиска.
   ============================================================ */

// ---------- Игровое состояние ----------
const HUMAN = 'X';
const AI = 'O';
let board = Array(9).fill('');
let gameOver = false;
let aiThinking = false;
let searchDepth = 9; // глубина минимакса (из выпадающего списка)

const winCombos = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // строки
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // столбцы
  [0, 4, 8], [2, 4, 6]             // диагонали
];

const score = { x: 0, o: 0, d: 0 };

// ---------- Three.js сцена ----------
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1b2a);
scene.fog = new THREE.Fog(0x0d1b2a, 14, 32);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 7.5, 8.5); // задаёт красивый наклон обзора

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 30;
controls.maxPolarAngle = Math.PI / 2.05; // не даём уйти под доску
controls.enablePan = false;               // на телефоне нужно только вращение + зум
controls.rotateSpeed = 0.7;
controls.target.set(0, 0, 0);

// Подбираем дистанцию камеры так, чтобы всё поле помещалось в кадр
// при любом соотношении сторон — критично для вертикальных экранов телефонов.
function fitCamera() {
  const aspect = window.innerWidth / window.innerHeight;
  const R = 5.2; // радиус сферы, охватывающей поле с фигурами
  const vFov = camera.fov * Math.PI / 180;
  const distV = R / Math.sin(vFov / 2);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const distH = R / Math.sin(hFov / 2);
  const dist = Math.min(28, Math.max(distV, distH) * 1.05);
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
  camera.position.copy(controls.target).add(dir.multiplyScalar(dist));
  controls.update();
}

// ---------- Освещение ----------
scene.add(new THREE.AmbientLight(0xffffff, 0.55));

const keyLight = new THREE.DirectionalLight(0xffffff, 1.1);
keyLight.position.set(6, 12, 6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -8;
keyLight.shadow.camera.right = 8;
keyLight.shadow.camera.top = 8;
keyLight.shadow.camera.bottom = -8;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

const fillX = new THREE.PointLight(0x4cc9f0, 0.6, 40);
fillX.position.set(-8, 4, 6);
scene.add(fillX);

const fillO = new THREE.PointLight(0xf72585, 0.6, 40);
fillO.position.set(8, 4, -6);
scene.add(fillO);

// ---------- Материалы ----------
const boardMat = new THREE.MeshStandardMaterial({ color: 0x1b263b, roughness: 0.75, metalness: 0.15 });
const gridMat = new THREE.MeshStandardMaterial({ color: 0x415a77, roughness: 0.5, metalness: 0.3, emissive: 0x0a1622 });
const xMat = new THREE.MeshStandardMaterial({ color: 0x4cc9f0, roughness: 0.25, metalness: 0.4, emissive: 0x0a3a52, emissiveIntensity: 0.6 });
const oMat = new THREE.MeshStandardMaterial({ color: 0xf72585, roughness: 0.25, metalness: 0.4, emissive: 0x5c0d33, emissiveIntensity: 0.6 });
const hoverMat = new THREE.MeshStandardMaterial({ color: 0x4361ee, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.35 });

// ---------- База / плита ----------
const CELL = 2;          // размер клетки
const GAP = 0.12;        // зазор между клетками
const boardGroup = new THREE.Group();
scene.add(boardGroup);

// Опорная плита
const baseGeo = new THREE.BoxGeometry(3 * CELL + 0.8, 0.5, 3 * CELL + 0.8);
const base = new THREE.Mesh(baseGeo, boardMat);
base.position.y = -0.35;
base.receiveShadow = true;
boardGroup.add(base);

// Разделительные рёбра сетки
function addGridBar(x, z, w, d) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.15, d), gridMat);
  bar.position.set(x, -0.02, z);
  bar.receiveShadow = true;
  boardGroup.add(bar);
}
const span = 3 * CELL;
for (const off of [-CELL / 2, CELL / 2]) {
  addGridBar(off, 0, GAP, span);       // вертикальные линии
  addGridBar(0, off, span, GAP);       // горизонтальные линии
}

// ---------- Клетки (кликабельные плитки) ----------
const cells = [];        // { mesh, index, cx, cz }
const cellCenters = [];  // мировые координаты центров клеток

for (let i = 0; i < 9; i++) {
  const row = Math.floor(i / 3);
  const col = i % 3;
  const cx = (col - 1) * CELL;
  const cz = (row - 1) * CELL;

  const tile = new THREE.Mesh(
    new THREE.BoxGeometry(CELL - GAP * 2, 0.2, CELL - GAP * 2),
    boardMat.clone()
  );
  tile.position.set(cx, 0.02, cz);
  tile.receiveShadow = true;
  tile.userData.index = i;
  boardGroup.add(tile);

  cells.push(tile);
  cellCenters.push(new THREE.Vector3(cx, 0.6, cz));
}

// Плитка-подсветка при наведении
const hoverTile = new THREE.Mesh(new THREE.BoxGeometry(CELL - GAP * 2, 0.22, CELL - GAP * 2), hoverMat);
hoverTile.visible = false;
boardGroup.add(hoverTile);

// ---------- Фигуры X и O ----------
const marks = new Array(9).fill(null); // ссылки на mesh-группы для анимации/очистки

function makeX() {
  const g = new THREE.Group();
  const armGeo = new THREE.BoxGeometry(1.4, 0.28, 0.28);
  for (const rot of [Math.PI / 4, -Math.PI / 4]) {
    const arm = new THREE.Mesh(armGeo, xMat);
    arm.rotation.y = rot;
    arm.castShadow = true;
    g.add(arm);
  }
  return g;
}

function makeO() {
  const g = new THREE.Group();
  const torus = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.2, 20, 40), oMat);
  torus.rotation.x = Math.PI / 2;
  torus.castShadow = true;
  g.add(torus);
  return g;
}

function placeMark(index, player) {
  const mark = player === HUMAN ? makeX() : makeO();
  const c = cellCenters[index];
  mark.position.copy(c);
  mark.userData.targetY = c.y;
  mark.position.y = c.y + 4;      // падает сверху
  mark.userData.spawnT = 0;
  mark.scale.setScalar(0.01);
  boardGroup.add(mark);
  marks[index] = mark;
}

// ---------- Райкастинг для кликов ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let hovered = -1;

function updatePointer(e) {
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
}

function pickCell() {
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(cells, false);
  return hits.length ? hits[0].object.userData.index : -1;
}

canvas.addEventListener('pointermove', (e) => {
  updatePointer(e);
  if (gameOver || aiThinking) { hovered = -1; hoverTile.visible = false; return; }
  const idx = pickCell();
  hovered = idx;
  if (idx !== -1 && board[idx] === '') {
    hoverTile.visible = true;
    hoverTile.position.set(cellCenters[idx].x, 0.14, cellCenters[idx].z);
  } else {
    hoverTile.visible = false;
  }
});

// Различаем «тап» (поставить фигуру) и «перетаскивание» (вращение камеры),
// чтобы OrbitControls и клики не конфликтовали — важно для сенсорных экранов.
let downX = 0, downY = 0, downT = 0;

canvas.addEventListener('pointerdown', (e) => {
  downX = e.clientX;
  downY = e.clientY;
  downT = performance.now();
});

canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
  const dt = performance.now() - downT;
  if (dist > 8 || dt > 500) return; // это был жест вращения/зума, не тап
  updatePointer(e);
  const idx = pickCell();
  if (idx !== -1) tryHumanMove(idx);
});

// ---------- Логика игры ----------
function tryHumanMove(index) {
  if (gameOver || aiThinking || board[index] !== '') return;

  board[index] = HUMAN;
  placeMark(index, HUMAN);
  hoverTile.visible = false;

  if (finishIfDone()) return;

  aiThinking = true;
  setStatus('AI думает…', 'o');
  setTimeout(aiMove, 450);
}

function aiMove() {
  const index = bestAIMove();
  if (index !== -1) {
    board[index] = AI;
    placeMark(index, AI);
  }
  aiThinking = false;
  if (!finishIfDone()) setStatus('Ваш ход', 'x');
}

function finishIfDone() {
  const winner = getWinner(board);
  if (winner) {
    gameOver = true;
    highlightWin(winner.combo);
    if (winner.player === HUMAN) { score.x++; setStatus('🎉 Вы победили!', 'x'); }
    else { score.o++; setStatus('AI победил. Реванш?', 'o'); }
    updateScore();
    return true;
  }
  if (isFull(board)) {
    gameOver = true;
    score.d++;
    setStatus('Ничья!', null);
    updateScore();
    return true;
  }
  return false;
}

function highlightWin(combo) {
  for (const i of combo) {
    if (marks[i]) marks[i].userData.winning = true;
  }
}

// ---------- AI: минимакс + альфа-бета ----------
function bestAIMove() {
  const empty = board.map((v, i) => (v === '' ? i : -1)).filter(i => i !== -1);
  if (empty.length === 9) return 4; // первый ход — центр

  let bestScore = -Infinity;
  let move = empty[0];
  for (const i of empty) {
    board[i] = AI;
    const val = minimax(board, searchDepth - 1, false, -Infinity, Infinity);
    board[i] = '';
    if (val > bestScore) { bestScore = val; move = i; }
  }
  return move;
}

function minimax(b, depth, maximizing, alpha, beta) {
  const winner = getWinner(b);
  if (winner) return winner.player === AI ? 10 + depth : -10 - depth;
  if (isFull(b) || depth === 0) return 0;

  if (maximizing) {
    let best = -Infinity;
    for (let i = 0; i < 9; i++) {
      if (b[i] === '') {
        b[i] = AI;
        best = Math.max(best, minimax(b, depth - 1, false, alpha, beta));
        b[i] = '';
        alpha = Math.max(alpha, best);
        if (beta <= alpha) break;
      }
    }
    return best;
  } else {
    let best = Infinity;
    for (let i = 0; i < 9; i++) {
      if (b[i] === '') {
        b[i] = HUMAN;
        best = Math.min(best, minimax(b, depth - 1, true, alpha, beta));
        b[i] = '';
        beta = Math.min(beta, best);
        if (beta <= alpha) break;
      }
    }
    return best;
  }
}

function getWinner(b) {
  for (const combo of winCombos) {
    const [a, c, d] = combo;
    if (b[a] && b[a] === b[c] && b[a] === b[d]) {
      return { player: b[a], combo };
    }
  }
  return null;
}

function isFull(b) { return b.every(v => v !== ''); }

// ---------- UI ----------
const statusEl = document.getElementById('status');
function setStatus(text, who) {
  statusEl.textContent = '';
  statusEl.className = '';
  if (who === 'x') { statusEl.innerHTML = `${text}`; statusEl.classList.add('x-color'); }
  else if (who === 'o') { statusEl.innerHTML = `${text}`; statusEl.classList.add('o-color'); }
  else statusEl.textContent = text;
}

function updateScore() {
  document.getElementById('score-x').textContent = score.x;
  document.getElementById('score-o').textContent = score.o;
  document.getElementById('score-d').textContent = score.d;
}

function resetGame() {
  board = Array(9).fill('');
  gameOver = false;
  aiThinking = false;
  hoverTile.visible = false;
  for (let i = 0; i < 9; i++) {
    if (marks[i]) { boardGroup.remove(marks[i]); marks[i] = null; }
  }
  setStatus('Ваш ход — вы играете за X', 'x');
}

document.getElementById('reset-btn').addEventListener('click', resetGame);
document.getElementById('difficulty').addEventListener('change', (e) => {
  searchDepth = parseInt(e.target.value, 10);
  resetGame();
});

// ---------- Анимация ----------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();
  const t = clock.getElapsedTime();

  // Анимация появления фигур (падение + подпрыгивание масштаба)
  for (const mark of marks) {
    if (!mark) continue;
    if (mark.userData.spawnT < 1) {
      mark.userData.spawnT = Math.min(1, mark.userData.spawnT + dt * 3);
      const p = easeOutBack(mark.userData.spawnT);
      mark.scale.setScalar(p);
      mark.position.y = mark.userData.targetY + (1 - mark.userData.spawnT) * 4;
    }
    // Победные фигуры парят и вращаются
    if (mark.userData.winning) {
      mark.rotation.y += dt * 2;
      mark.position.y = mark.userData.targetY + Math.sin(t * 4) * 0.15 + 0.2;
    }
  }

  // Лёгкое дыхание подсветки наведения
  if (hoverTile.visible) {
    hoverTile.material.opacity = 0.25 + Math.sin(t * 5) * 0.12;
  }

  controls.update();
  renderer.render(scene, camera);
}

function easeOutBack(x) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

// ---------- Ресайз ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  fitCamera();
});

// ---------- Старт ----------
fitCamera();
setStatus('Ваш ход — вы играете за X', 'x');
updateScore();
animate();
