// ============================================================
// LOST — 活着的迷宫 / 第一人称探索
// 原生 ES Modules + 本地 Three.js r160，无构建步骤
// ============================================================
import * as THREE from 'three';
import { N, G, CS, WALL_H, idx, gridToWorld, worldToGrid, cellToGrid, genMaze } from './maze.js';
import { makeWallTexture, makeFloorTexture, makeCeilTexture, makeGlowTexture } from './textures.js';

// ---------- 常量 ----------
const IS_TOUCH = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
const RENDER_SCALE = IS_TOUCH ? 0.55 : 0.68;      // 低分辨率渲染 = 性能 + 复古颗粒感
const EYE_H = 1.55;
const PLAYER_R = 0.34;
const BASE_SPEED = 4.1;
const CHANGE_INTERVAL = 24;                        // 迷宫变化周期（秒）
const FOG_BASE = 0.122, FOG_VISION = 0.014;

// ---------- 渲染器 ----------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = !IS_TOUCH;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(Math.floor(w * RENDER_SCALE), Math.floor(h * RENDER_SCALE), false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

// ---------- 场景 ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
scene.fog = new THREE.FogExp2(0x04050a, FOG_BASE);
const camera = new THREE.PerspectiveCamera(72, 1, 0.08, 70);

scene.add(new THREE.AmbientLight(0x2a3040, 0.85));
const hemi = new THREE.HemisphereLight(0x242c3c, 0x0c0a08, 0.6);
scene.add(hemi);

// ---------- 材质 ----------
const wallMat = new THREE.MeshLambertMaterial({ map: makeWallTexture() });
const floorMat = new THREE.MeshLambertMaterial({ map: makeFloorTexture() });
const ceilMat = new THREE.MeshLambertMaterial({ map: makeCeilTexture() });
const glowTex = makeGlowTexture();

// 地面 / 顶棚（尺寸恒定，重建迷宫不用动）
const worldSize = G * CS;
const floor = new THREE.Mesh(new THREE.PlaneGeometry(worldSize, worldSize), floorMat);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
floor.material.map.repeat.set(G * 1.4, G * 1.4);
scene.add(floor);
const ceil = new THREE.Mesh(new THREE.PlaneGeometry(worldSize, worldSize), ceilMat);
ceil.rotation.x = Math.PI / 2;
ceil.position.y = WALL_H;
ceil.material.map.repeat.set(G * 1.2, G * 1.2);
scene.add(ceil);

// ---------- 玩家 ----------
const player = new THREE.Object3D();               // 位置 + 偏航
player.add(camera);
scene.add(player);
let yaw = 0, pitch = 0;

// ---------- 手电筒 ----------
const flash = new THREE.SpotLight(0xfff1cf, 65, 34, 0.52, 0.55, 1.3);
flash.castShadow = !IS_TOUCH;
if (flash.castShadow) {
  flash.shadow.mapSize.set(512, 512);
  flash.shadow.camera.near = 0.4;
  flash.shadow.camera.far = 26;
  flash.shadow.bias = -0.004;
}
flash.position.set(0.24, -0.16, 0.05);
camera.add(flash);
const flashTarget = new THREE.Object3D();
flashTarget.position.set(0.1, -0.14, -6);
camera.add(flashTarget);
flash.target = flashTarget;

// 手持手电模型（视野右下）
const torch = new THREE.Group();
{
  const bodyMat = new THREE.MeshBasicMaterial({ color: 0x1c1e20 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.3, 10), bodyMat);
  body.rotation.x = Math.PI / 2;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.055, 0.1, 10), bodyMat);
  head.rotation.x = Math.PI / 2; head.position.z = -0.19;
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.058, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff3cf, side: THREE.DoubleSide })
  );
  lens.position.z = -0.242;
  torch.add(body, head, lens);
  torch.scale.setScalar(0.55);
}
torch.position.set(0.27, -0.22, -0.45);
camera.add(torch);

// ---------- 迷宫墙体（静态实例化 + 动态墙） ----------
const wallGeo = new THREE.BoxGeometry(CS, WALL_H, CS);
let wallMesh = null;         // InstancedMesh
let maze = null;             // {grid, candidates}
const dyn = new Map();       // idx -> {state, h, mesh, gx, gy}
const dynSolid = new Set();  // 当前参与碰撞的动态墙 idx
let dynPool = [];            // 复用的动态墙网格
for (let i = 0; i < 14; i++) {
  const m = new THREE.Mesh(wallGeo, wallMat);
  m.visible = false; m.castShadow = !IS_TOUCH; m.receiveShadow = true;
  scene.add(m); dynPool.push(m);
}
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();

function buildMaze() {
  if (wallMesh) { scene.remove(wallMesh); wallMesh.dispose(); }
  maze = genMaze();
  dyn.clear(); dynSolid.clear();
  dynPool.forEach(m => (m.visible = false));

  const solid = [];
  for (let y = 0; y < G; y++)
    for (let x = 0; x < G; x++)
      if (maze.grid[idx(x, y)]) solid.push([x, y]);
  wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, solid.length);
  wallMesh.castShadow = !IS_TOUCH;
  wallMesh.receiveShadow = true;
  wallMesh.frustumCulled = false;
  const instIdx = new Map();       // 网格 idx -> 实例序号
  solid.forEach(([x, y], i) => {
    _p.set(gridToWorld(x), WALL_H / 2, gridToWorld(y));
    _m4.compose(_p, _q, _s);
    wallMesh.setMatrixAt(i, _m4);
    instIdx.set(idx(x, y), i);
  });
  wallMesh.instanceMatrix.needsUpdate = true;
  scene.add(wallMesh);
  // 候选动态墙登记（默认关闭 = 静态实例可见）
  // 修复：默认关闭的动态墙必须加入 dynSolid，使其在碰撞判定中初始即为实体，
  // 否则 isOpenIdx 对动态墙只看 dynSolid 会把默认关闭的墙误判为可通行。
  for (const id of maze.candidates) {
    dyn.set(id, { state: 'closed', h: WALL_H, mesh: null, gx: id % G, gy: (id / G) | 0, inst: instIdx.get(id) });
    dynSolid.add(id);
  }
}
function setInstanceVisible(inst, vis) {
  wallMesh.getMatrixAt(inst, _m4);
  _m4.decompose(_p, _q, _s);
  _s.set(vis ? 1 : 0.0001, vis ? 1 : 0.0001, vis ? 1 : 0.0001);
  _m4.compose(_p, _q, _s);
  wallMesh.setMatrixAt(inst, _m4);
  wallMesh.instanceMatrix.needsUpdate = true;
}
// 碰撞判定：
// - 普通静态墙/通道：由 maze.grid 决定（生成后不变）
// - 候选动态墙（maze.grid 恒为 1）：其"是否可通行"完全由 dynSolid 决定——
//   打开/下沉后从 dynSolid 移除即可通行；升起中(h>1.25)或关闭时在 dynSolid 中视为实体。
// 修复前此处为 !maze.grid[id] && !dynSolid.has(id)，导致动态墙 grid 恒为 1 永远挡人，
// 墙消失后仍留"空气墙"。
const isOpenIdx = (id) => dyn.has(id) ? !dynSolid.has(id) : !maze.grid[id];
function solidAtWorld(x, z) {
  const gx = worldToGrid(x), gz = worldToGrid(z);
  if (gx < 0 || gz < 0 || gx >= G || gz >= G) return true;
  return !isOpenIdx(idx(gx, gz));
}
// 圆形碰撞：分轴滑动
function tryMove(px, pz, nx, nz) {
  let rx = px, rz = pz;
  if (!solidAtWorld(nx + Math.sign(nx - px) * PLAYER_R, pz) &&
      !solidAtWorld(nx + Math.sign(nx - px) * PLAYER_R, pz + PLAYER_R * 0.7) &&
      !solidAtWorld(nx + Math.sign(nx - px) * PLAYER_R, pz - PLAYER_R * 0.7)) rx = nx;
  if (!solidAtWorld(rx, nz + Math.sign(nz - pz) * PLAYER_R) &&
      !solidAtWorld(rx + PLAYER_R * 0.7, nz + Math.sign(nz - pz) * PLAYER_R) &&
      !solidAtWorld(rx - PLAYER_R * 0.7, nz + Math.sign(nz - pz) * PLAYER_R)) rz = nz;
  return [rx, rz];
}

// ---------- 迷宫随机变化（保证连通：只动"候选墙"，生成树通道永不关闭） ----------
let shakeT = 0, flickerT = 0;
function mutateMaze() {
  const toggles = 5 + ((Math.random() * 4) | 0);
  const ids = maze.candidates;
  let done = 0, guard = 0;
  const px = player.position.x, pz = player.position.z;
  while (done < toggles && guard++ < 60) {
    const id = ids[(Math.random() * ids.length) | 0];
    const d = dyn.get(id);
    if (!d || d.mesh) continue;                        // 正在动画中的跳过
    const wx = gridToWorld(d.gx), wz = gridToWorld(d.gy);
    if (Math.hypot(wx - px, wz - pz) < CS * 1.4) continue; // 绝不在玩家身边升起墙
    if (d.state === 'open') {                          // 关闭：只会回到生成树，安全
      startDynAnim(d, WALL_H);
      d.state = 'closing';
      done++;
    } else if (d.state === 'closed') {                 // 打开：增加环路，安全
      const openCount = [...dyn.values()].filter(v => v.state === 'open' || v.state === 'opening').length;
      if (openCount >= 26) continue;                   // 限制动态墙总数，保性能
      startDynAnim(d, 0);
      d.state = 'opening';
      done++;
    }
  }
  shakeT = 0.6; flickerT = 1.1;
}
function startDynAnim(d, targetH) {
  const mesh = dynPool.find(m => !m.visible);
  if (!mesh) { d.state = d.state === 'opening' ? 'closed' : 'open'; return; }
  d.targetH = targetH;
  d.mesh = mesh;
  mesh.visible = true;
  mesh.position.set(gridToWorld(d.gx), d.h / 2, gridToWorld(d.gy));
  mesh.scale.set(1, Math.max(d.h, 0.01) / WALL_H, 1);
  // 无论升起还是下沉，动画期间都隐藏静态实例、由动画网格表现，
  // 避免实例与网格重复渲染或瞬移；动画结束后由 updateDyn 统一恢复可见性
  setInstanceVisible(d.inst, false);
}
function updateDyn(dt) {
  const speed = WALL_H / 1.15;                          // 约1.15秒完成升降
  for (const d of dyn.values()) {
    if (!d.mesh) continue;
    const dir = Math.sign(d.targetH - d.h);
    d.h += dir * speed * dt;
    if ((dir > 0 && d.h >= d.targetH) || (dir < 0 && d.h <= d.targetH)) {
      d.h = d.targetH;
      d.mesh.visible = false;
      d.mesh = null;
      if (d.state === 'opening') { d.state = 'open'; dynSolid.delete(idx(d.gx, d.gy)); }
      else { d.state = 'closed'; setInstanceVisible(d.inst, true); dynSolid.add(idx(d.gx, d.gy)); }
      continue;
    }
    d.mesh.scale.set(1, Math.max(d.h, 0.01) / WALL_H, 1);
    d.mesh.position.y = d.h / 2;
    const id = idx(d.gx, d.gy);
    if (d.h > 1.25) dynSolid.add(id); else dynSolid.delete(id);
  }
}

// ---------- 道具 ----------
const PICKUP_TYPES = {
  map:    { color: 0x36e0ff, name: '地图',   dur: 12, desc: '地图显现' },
  speed:  { color: 0xffa028, name: '加速',   dur: 10, desc: '脚步变轻了' },
  vision: { color: 0xcfe8ff, name: '视野',   dur: 12, desc: '黑暗退散了' },
  freeze: { color: 0xb46bff, name: '抑制',   dur: 0,  desc: '下一次变化将被抑制' },
  slow:   { color: 0x58ff9d, name: '缓时',   dur: 12, desc: '时间变慢了' },
};
const pickups = [];
const pickupGeo = new THREE.OctahedronGeometry(0.32);
function spawnPickup(type, avoidNear) {
  let cx, cy, guard = 0;
  do {
    cx = (Math.random() * N) | 0; cy = (Math.random() * N) | 0;
    guard++;
  } while (guard < 80 && ((cx === 0 && cy === 0) || (cx === N - 1 && cy === N - 1) ||
    (avoidNear && Math.abs(cx) + Math.abs(cy) < 4)));
  const [gx, gy] = cellToGrid(cx, cy);
  return { gx, gy };
}
function buildPickups() {
  for (const p of pickups) scene.remove(p.group);
  pickups.length = 0;
  for (const type of Object.keys(PICKUP_TYPES)) {
    for (let i = 0; i < 3; i++) {
      const def = PICKUP_TYPES[type];
      const group = new THREE.Group();
      const core = new THREE.Mesh(pickupGeo, new THREE.MeshBasicMaterial({ color: def.color }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: def.color, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      halo.scale.set(1.5, 1.5, 1);
      group.add(core, halo);
      const { gx, gy } = spawnPickup(type, true);
      group.position.set(gridToWorld(gx), 1.1, gridToWorld(gy));
      scene.add(group);
      pickups.push({ type, group, core, active: true, respawnT: 0, phase: Math.random() * 7 });
    }
  }
}
function updatePickups(dt, t) {
  for (const p of pickups) {
    if (!p.active) {
      p.respawnT -= dt;
      if (p.respawnT <= 0) {
        const { gx, gy } = spawnPickup(p.type, true);
        p.group.position.set(gridToWorld(gx), 1.1, gridToWorld(gy));
        p.group.visible = true; p.active = true;
      }
      continue;
    }
    p.group.rotation.y = t * 1.4 + p.phase;
    p.group.position.y = 1.1 + Math.sin(t * 2 + p.phase) * 0.14;
    const dx = p.group.position.x - player.position.x;
    const dz = p.group.position.z - player.position.z;
    if (dx * dx + dz * dz < 0.95) collectPickup(p);
  }
}
function collectPickup(p) {
  p.active = false; p.group.visible = false; p.respawnT = 26;
  const def = PICKUP_TYPES[p.type];
  if (p.type === 'freeze') buffs.freeze = 1;
  else buffs[p.type] = def.dur;
  showToast(`拾取 · ${def.name} — ${def.desc}`);
  refreshBuffChips();
}

// ---------- 出口 ----------
const exitGroup = new THREE.Group();
let exitLight;
{
  const frameMat = new THREE.MeshLambertMaterial({ color: 0x15181a });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x2eff8e });
  const doorMat = new THREE.MeshBasicMaterial({ color: 0x06180d });
  const pil = new THREE.BoxGeometry(0.5, WALL_H, 0.5);
  const p1 = new THREE.Mesh(pil, frameMat); p1.position.set(-CS / 2 + 0.25, WALL_H / 2, 0);
  const p2 = new THREE.Mesh(pil, frameMat); p2.position.set(CS / 2 - 0.25, WALL_H / 2, 0);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(CS, 0.5, 0.5), frameMat);
  beam.position.y = WALL_H - 0.25;
  const door = new THREE.Mesh(new THREE.PlaneGeometry(CS - 1, WALL_H - 0.6), doorMat);
  door.position.y = (WALL_H - 0.6) / 2;
  const strip = new THREE.Mesh(new THREE.BoxGeometry(CS - 0.9, 0.08, 0.06), glowMat);
  strip.position.y = WALL_H - 0.55; strip.position.z = 0.28;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: 0x2eff8e, transparent: true, opacity: 0.6,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  halo.scale.set(4.5, 4.5, 1); halo.position.y = 1.6;
  exitLight = new THREE.PointLight(0x3bff96, 22, 15, 1.5);
  exitLight.position.set(0, 1.8, 1.2);
  exitGroup.add(p1, p2, beam, door, strip, halo, exitLight);
  scene.add(exitGroup);
}
function placeExit() {
  const [gx, gy] = cellToGrid(N - 1, N - 1);
  exitGroup.position.set(gridToWorld(gx), 0, gridToWorld(gy));
  // 门框朝向一条开着的通道
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let k = 0; k < 4; k++) {
    const [dx, dy] = dirs[k];
    const nx = gx + dx, ny = gy + dy;
    if (nx >= 0 && ny >= 0 && nx < G && ny < G && !maze.grid[idx(nx, ny)]) {
      exitGroup.rotation.y = Math.atan2(dx, dy);
      break;
    }
  }
}

// ---------- 尘埃粒子 ----------
const DUST_N = IS_TOUCH ? 380 : 650;
let dust, dustPos, dustVel;
function buildDust() {
  if (dust) { scene.remove(dust); dust.geometry.dispose(); dust.material.dispose(); }
  dustPos = new Float32Array(DUST_N * 3);
  dustVel = new Float32Array(DUST_N * 3);
  for (let i = 0; i < DUST_N; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 26;
    dustPos[i * 3 + 1] = 0.15 + Math.random() * 2.8;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * 26;
    dustVel[i * 3] = (Math.random() - 0.5) * 0.05;
    dustVel[i * 3 + 1] = -0.02 - Math.random() * 0.05;
    dustVel[i * 3 + 2] = (Math.random() - 0.5) * 0.05;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dust = new THREE.Points(g, new THREE.PointsMaterial({
    size: 0.05, map: glowTex, color: 0xaab398, transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
  }));
  dust.frustumCulled = false;
  scene.add(dust);
}
function updateDust(dt, t) {
  const px = player.position.x, pz = player.position.z;
  for (let i = 0; i < DUST_N; i++) {
    const j = i * 3;
    dustPos[j] += (dustVel[j] + Math.sin(t * 0.7 + i) * 0.02) * dt * 8;
    dustPos[j + 1] += dustVel[j + 1] * dt * 8;
    dustPos[j + 2] += (dustVel[j + 2] + Math.cos(t * 0.6 + i * 0.7) * 0.02) * dt * 8;
    // 围绕玩家回绕
    if (dustPos[j] - px > 13) dustPos[j] -= 26; else if (dustPos[j] - px < -13) dustPos[j] += 26;
    if (dustPos[j + 2] - pz > 13) dustPos[j + 2] -= 26; else if (dustPos[j + 2] - pz < -13) dustPos[j + 2] += 26;
    if (dustPos[j + 1] < 0.1) dustPos[j + 1] = 2.9; else if (dustPos[j + 1] > 3) dustPos[j + 1] = 0.15;
  }
  dust.geometry.attributes.position.needsUpdate = true;
}

// ---------- 输入：键盘 / 鼠标拖拽 / 触屏摇杆 ----------
const keys = {};
addEventListener('keydown', (e) => { keys[e.code] = true; });
addEventListener('keyup', (e) => { keys[e.code] = false; });

// 鼠标拖拽环顾
let dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener('mousedown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
addEventListener('mouseup', () => (dragging = false));
addEventListener('mousemove', (e) => {
  if (!dragging || state !== 'play') return;
  const dx = e.movementX ?? e.clientX - lastX;
  const dy = e.movementY ?? e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  yaw -= dx * 0.0042;
  pitch = Math.max(-1.25, Math.min(1.25, pitch - dy * 0.0042));
});

// 触屏：左下摇杆移动 + 其余区域滑动环顾
const joyEl = document.getElementById('joystick');
const stickEl = document.getElementById('stick');
let joyId = null, lookId = null, joyVec = { x: 0, y: 0 }, lookLast = { x: 0, y: 0 };
const JOY_R = 62;
function joyCenter() {
  const r = joyEl.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
addEventListener('touchstart', (e) => {
  if (state !== 'play') return;
  for (const t of e.changedTouches) {
    const c = joyCenter();
    if (!IS_TOUCH) break;
    if (joyId === null && Math.hypot(t.clientX - c.x, t.clientY - c.y) < JOY_R * 1.9) {
      joyId = t.identifier;
    } else if (lookId === null) {
      lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY };
    }
  }
  e.preventDefault();
}, { passive: false });
addEventListener('touchmove', (e) => {
  if (state !== 'play') return;
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) {
      const c = joyCenter();
      let dx = (t.clientX - c.x) / JOY_R, dy = (t.clientY - c.y) / JOY_R;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      joyVec = { x: dx, y: dy };
      stickEl.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
    } else if (t.identifier === lookId) {
      yaw -= (t.clientX - lookLast.x) * 0.0052;
      pitch = Math.max(-1.25, Math.min(1.25, pitch - (t.clientY - lookLast.y) * 0.0052));
      lookLast = { x: t.clientX, y: t.clientY };
    }
  }
  e.preventDefault();
}, { passive: false });
addEventListener('touchend', (e) => {
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) {
      joyId = null; joyVec = { x: 0, y: 0 };
      stickEl.style.transform = 'translate(0,0)';
    }
    if (t.identifier === lookId) lookId = null;
  }
});

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const hudEl = $('hud'), timerEl = $('timer'), scoreEl = $('score'),
  noticeEl = $('notice'), toastEl = $('toast'), buffsEl = $('buffs'),
  minimapEl = $('minimap'), startEl = $('start'), winEl = $('win'),
  flashFx = $('damage-flash'), bgm = $('bgm');

const BUFF_ORDER = ['map', 'speed', 'vision', 'freeze', 'slow'];
const buffs = { map: 0, speed: 0, vision: 0, freeze: 0, slow: 0 };
const buffChips = {};
function refreshBuffChips() {
  for (const k of BUFF_ORDER) {
    const on = buffs[k] > 0;
    if (on && !buffChips[k]) {
      const def = PICKUP_TYPES[k];
      const div = document.createElement('div');
      div.className = 'buff';
      div.style.color = '#' + def.color.toString(16).padStart(6, '0');
      div.innerHTML = `<span class="dot"></span><span>${def.name}</span><span class="bar"><i></i></span><span class="t"></span>`;
      buffsEl.appendChild(div);
      buffChips[k] = div;
    } else if (!on && buffChips[k]) {
      buffChips[k].remove();
      delete buffChips[k];
    }
  }
}
let toastTimer = null;
function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  toastEl.style.animation = 'none'; void toastEl.offsetWidth;
  toastEl.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
}
function showNotice(text, ms = 2600) {
  noticeEl.textContent = text;
  noticeEl.classList.remove('hidden');
  clearTimeout(showNotice._t);
  showNotice._t = setTimeout(() => noticeEl.classList.add('hidden'), ms);
}
function fmtTime(s) {
  const m = Math.floor(s / 60), sec = s % 60;
  return `${String(m).padStart(2, '0')}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
}
const liveScore = () => Math.max(100, 12000 - Math.floor(elapsed) * 33);

// ---------- 小地图 ----------
const mmap = minimapEl.getContext('2d');
let mmapT = 0;
function drawMinimap() {
  const S = minimapEl.width, cell = S / G;
  mmap.fillStyle = 'rgba(3,6,4,0.92)';
  mmap.fillRect(0, 0, S, S);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const id = idx(x, y);
    if (!isOpenIdx(id)) {
      mmap.fillStyle = dynSolid.has(id) ? '#4a3f63' : '#39413a';
      mmap.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5);
    }
  }
  // 出口
  const [egx, egy] = cellToGrid(N - 1, N - 1);
  mmap.fillStyle = '#2eff8e';
  mmap.fillRect(egx * cell - 1, egy * cell - 1, cell + 2, cell + 2);
  // 玩家箭头
  const px = (player.position.x / CS + N + 0.5) * cell;
  const py = (player.position.z / CS + N + 0.5) * cell;
  mmap.save();
  mmap.translate(px, py); mmap.rotate(-yaw);
  mmap.fillStyle = '#ffe9a8';
  mmap.beginPath(); mmap.moveTo(0, -5); mmap.lineTo(3.6, 4); mmap.lineTo(-3.6, 4); mmap.closePath(); mmap.fill();
  mmap.restore();
}

// ---------- 游戏状态 ----------
let state = 'menu';            // menu | play | win
let elapsed = 0, changeT = CHANGE_INTERVAL, warnT = 0;
let bobT = 0;

function resetGame() {
  buildMaze();
  buildPickups();
  buildDust();
  placeExit();
  player.position.set(gridToWorld(1), EYE_H, gridToWorld(1));
  // 面向一条打开的通道
  yaw = Math.PI / 2; pitch = 0;
  if (isOpenIdx(idx(2, 1))) yaw = Math.PI / 2;        // 东侧通道
  else if (isOpenIdx(idx(1, 2))) yaw = Math.PI;       // 南侧通道
  elapsed = 0; changeT = CHANGE_INTERVAL; warnT = 0;
  shakeT = 0; flickerT = 0; bobT = 0;
  for (const k of BUFF_ORDER) buffs[k] = 0;
  refreshBuffChips();
  scene.fog.density = FOG_BASE;
}

function winGame() {
  state = 'win';
  $('win-time').textContent = fmtTime(elapsed);
  $('win-score').textContent = String(liveScore());
  winEl.classList.remove('hidden');
  hudEl.classList.add('hidden');
  joyEl.classList.add('hidden');
  bgm.volume = 0.25;
}

function startGame() {
  resetGame();
  startEl.classList.add('hidden');
  winEl.classList.add('hidden');
  hudEl.classList.remove('hidden');
  if (IS_TOUCH) joyEl.classList.remove('hidden');
  bgm.volume = 0.55;
  bgm.play().catch(() => {});
  state = 'play';
  showNotice('找 到 绿 色 的 门', 3200);
}

$('btn-start').addEventListener('click', startGame);
$('btn-again').addEventListener('click', startGame);
addEventListener('keydown', (e) => {
  if (e.code === 'Enter' && state !== 'play') startGame();
});

// ---------- 主循环 ----------
const clock = new THREE.Clock();
let lookVelX = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  if (state !== 'play') { renderer.render(scene, camera); return; }

  // --- Buff 衰减 ---
  for (const k of ['map', 'speed', 'vision', 'slow']) {
    if (buffs[k] > 0) {
      buffs[k] -= dt;
      if (buffs[k] <= 0) { buffs[k] = 0; refreshBuffChips(); }
    }
  }
  for (const k of BUFF_ORDER) {
    const chip = buffChips[k];
    if (!chip) continue;
    const def = PICKUP_TYPES[k];
    const frac = def.dur ? buffs[k] / def.dur : 1;
    chip.querySelector('.bar i').style.transform = `scaleX(${Math.max(frac, 0)})`;
    chip.querySelector('.t').textContent = k === 'freeze' ? '×1' : buffs[k].toFixed(0) + 's';
  }

  // --- 计时（缓时道具减半流逝） ---
  const timeScale = buffs.slow > 0 ? 0.45 : 1;
  elapsed += dt * timeScale;
  timerEl.textContent = fmtTime(elapsed);
  timerEl.classList.toggle('slowed', buffs.slow > 0);
  scoreEl.textContent = `得分 ${liveScore()}`;

  // --- 迷宫随机变化 ---
  changeT -= dt;
  if (changeT <= 3 && warnT === 0) { warnT = 1; showNotice('巨 物 在 蠕 动 …', 3000); }
  if (changeT <= 0) {
    changeT = CHANGE_INTERVAL; warnT = 0;
    if (buffs.freeze > 0) {
      buffs.freeze = 0; refreshBuffChips();
      showNotice('变 化 被 抑 制 了', 2600);
    } else {
      mutateMaze();
    }
  }

  // --- 移动 ---
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz -= 1;
  if (keys.KeyS || keys.ArrowDown) mz += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  mx += joyVec.x; mz += joyVec.y;
  const mlen = Math.hypot(mx, mz);
  if (mlen > 1) { mx /= mlen; mz /= mlen; }
  const speed = BASE_SPEED * (buffs.speed > 0 ? 1.7 : 1);
  if (mlen > 0.01) {
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    // 局部输入 (mx, mz) → 世界位移：与相机 R_y(yaw) 同向旋转
    // R_y(yaw)·(x, z) = (x·cos + z·sin, −x·sin + z·cos)
    // 这样键盘/摇杆的"前"始终等于视线前方，视角转动后移动不脱钩
    const wx = (mx * cos + mz * sin) * speed * dt;
    const wz = (-mx * sin + mz * cos) * speed * dt;
    const [nx, nz] = tryMove(player.position.x, player.position.z,
      player.position.x + wx, player.position.z + wz);
    player.position.x = nx; player.position.z = nz;
    bobT += dt * speed * 2.1;
  } else {
    bobT += dt * 1.1;
  }

  // --- 相机姿态 + 呼吸/步伐起伏 + 受震 ---
  player.rotation.y = yaw;
  camera.rotation.x = pitch;
  const bobAmp = mlen > 0.01 ? 0.055 : 0.014;
  let ey = EYE_H + Math.sin(bobT * 2) * bobAmp;
  let shX = 0, shY = 0;
  if (shakeT > 0) {
    shakeT -= dt;
    const s = shakeT * 0.09;
    shX = (Math.random() - 0.5) * s; shY = (Math.random() - 0.5) * s;
  }
  camera.position.set(shX, ey - EYE_H + shY, 0);
  player.position.y = EYE_H;

  // --- 手电筒摆动 + 闪烁 ---
  torch.position.x = 0.27 + Math.sin(bobT) * 0.006;
  torch.position.y = -0.22 + Math.sin(bobT * 2) * 0.008;
  let inten = 65 * (1 + Math.sin(t * 13) * 0.03 + Math.sin(t * 47) * 0.02);
  if (flickerT > 0) {
    flickerT -= dt;
    if (Math.random() < 0.3) inten *= 0.25;
    flashFx.classList.toggle('on', Math.random() < 0.2);
  } else flashFx.classList.remove('on');
  flash.intensity = inten;

  // --- 视野道具：雾密度平滑过渡 ---
  const fogTarget = buffs.vision > 0 ? FOG_VISION : FOG_BASE;
  scene.fog.density += (fogTarget - scene.fog.density) * Math.min(dt * 3.5, 1);

  // --- 动态墙 / 道具 / 尘埃 ---
  updateDyn(dt);
  updatePickups(dt, t);
  updateDust(dt, t);

  // --- 出口呼吸光 + 胜利判定 ---
  exitLight.intensity = 20 + Math.sin(t * 2.4) * 6;
  const edx = exitGroup.position.x - player.position.x;
  const edz = exitGroup.position.z - player.position.z;
  if (edx * edx + edz * edz < 1.7) { winGame(); return; }

  // --- 小地图 ---
  if (buffs.map > 0) {
    if (minimapEl.classList.contains('hidden')) minimapEl.classList.remove('hidden');
    mmapT -= dt;
    if (mmapT <= 0) { mmapT = 0.25; drawMinimap(); }
  } else if (!minimapEl.classList.contains('hidden')) {
    minimapEl.classList.add('hidden');
  }

  renderer.render(scene, camera);
}

addEventListener('resize', resize);
addEventListener('contextmenu', (e) => e.preventDefault());
resize();
buildMaze(); buildPickups(); buildDust(); placeExit();
player.position.set(gridToWorld(1), EYE_H, gridToWorld(1));
animate();

// 调试钩子（自动化测试用）
window.__LOST__ = {
  win: () => player.position.set(exitGroup.position.x, EYE_H, exitGroup.position.z),
  state: () => state,
  pos: () => [player.position.x, player.position.z],
  dynOpen: () => [...dyn.values()].filter(d => d.state === 'open' || d.state === 'opening').length,
};
