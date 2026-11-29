// 程序化生成 GoldSrc 风格低分辨率纹理（Canvas 绘制 + 最近邻采样）
import * as THREE from 'three';

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}
// 简单确定性噪声
function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function finishTex(c, repeat = 1) {
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 墙面：风化砖石 + 水渍
export function makeWallTexture() {
  const S = 128, c = canvas(S), g = c.getContext('2d'), R = rnd(777);
  g.fillStyle = '#3a332c'; g.fillRect(0, 0, S, S); // 灰浆
  const bh = 16, bw = 32;
  for (let y = 0; y < S / bh; y++) {
    const off = (y % 2) * bw / 2;
    for (let x = -1; x < S / bw + 1; x++) {
      const v = 0.72 + R() * 0.5;
      const r = 74 * v, gg = 62 * v, b = 50 * v;
      g.fillStyle = `rgb(${r | 0},${gg | 0},${b | 0})`;
      g.fillRect(x * bw + off + 1, y * bh + 1, bw - 2, bh - 2);
      // 砖面斑驳
      for (let i = 0; i < 22; i++) {
        g.fillStyle = `rgba(0,0,0,${R() * 0.25})`;
        g.fillRect(x * bw + off + 1 + R() * (bw - 4), y * bh + 1 + R() * (bh - 3), 2, 1);
      }
    }
  }
  // 垂直水渍
  for (let i = 0; i < 7; i++) {
    const x = R() * S, w = 3 + R() * 9, h = 30 + R() * 90;
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(10,12,8,0.55)'); grad.addColorStop(1, 'rgba(10,12,8,0)');
    g.fillStyle = grad;
    g.save(); g.translate(x, 0); g.fillRect(0, 0, w, h); g.restore();
  }
  // 霉斑
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${20 + R() * 30 | 0},${30 + R() * 30 | 0},${18 + R() * 20 | 0},${0.12 + R() * 0.3})`;
    g.fillRect(R() * S, R() * S, 1 + R() * 3, 1 + R() * 3);
  }
  return finishTex(c, 1.5);
}

// 地面：开裂混凝土板
export function makeFloorTexture() {
  const S = 128, c = canvas(S), g = c.getContext('2d'), R = rnd(4242);
  g.fillStyle = '#2e2d2a'; g.fillRect(0, 0, S, S);
  const tile = 64;
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    const v = 0.8 + R() * 0.4;
    g.fillStyle = `rgb(${52 * v | 0},${50 * v | 0},${45 * v | 0})`;
    g.fillRect(tx * tile + 1, ty * tile + 1, tile - 2, tile - 2);
    for (let i = 0; i < 90; i++) {
      const l = R();
      g.fillStyle = l > 0.5 ? `rgba(0,0,0,${R() * 0.3})` : `rgba(160,155,140,${R() * 0.08})`;
      g.fillRect(tx * tile + R() * tile, ty * tile + R() * tile, 1 + R() * 2, 1 + R() * 2);
    }
  }
  // 裂缝
  g.strokeStyle = 'rgba(8,8,8,0.8)'; g.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    let x = R() * S, y = R() * S; g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (R() - 0.5) * 30; y += (R() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
  // 污渍
  for (let i = 0; i < 8; i++) {
    const x = R() * S, y = R() * S, r = 6 + R() * 18;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(12,14,10,0.5)'); grad.addColorStop(1, 'rgba(12,14,10,0)');
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  return finishTex(c, 1);
}

// 顶棚：黑暗金属板
export function makeCeilTexture() {
  const S = 128, c = canvas(S), g = c.getContext('2d'), R = rnd(99);
  g.fillStyle = '#1b1c1e'; g.fillRect(0, 0, S, S);
  const p = 32;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const v = 0.75 + R() * 0.5;
    g.fillStyle = `rgb(${30 * v | 0},${31 * v | 0},${33 * v | 0})`;
    g.fillRect(x * p + 1, y * p + 1, p - 2, p - 2);
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x * p, y * p, p, 1); g.fillRect(x * p, y * p, 1, p);
    // 铆钉
    g.fillStyle = 'rgba(120,125,130,0.5)';
    g.fillRect(x * p + 4, y * p + 4, 2, 2); g.fillRect(x * p + p - 6, y * p + p - 6, 2, 2);
  }
  for (let i = 0; i < 120; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.35})`;
    g.fillRect(R() * S, R() * S, 1 + R() * 3, 1 + R() * 2);
  }
  return finishTex(c, 1);
}

// 尘埃 / 辉光用径向渐变贴图
export function makeGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = canvas(64), g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, inner); grad.addColorStop(0.35, inner.replace(',1)', ',0.5)'));
  grad.addColorStop(1, outer);
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}
