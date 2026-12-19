/* ============================================================
   拍翅小鸟 — 微信小游戏（Canvas 2D，纯单机，无外部依赖）
   ------------------------------------------------------------
   - 画面、UI 全部用 Canvas 2D 绘制，没有 DOM / WXML
   - 存档：wx.getStorageSync / wx.setStorageSync（本机最高分、静音）
   - 音效：audio/*.wav（本地文件 + wx.createInnerAudioContext）
   - 输入：wx.onTouchStart（点按屏幕任意位置拍翅 / 重开）
   - 不发起任何网络请求，符合“个人 + 纯单机”的上线路径
   - 如需改名：只改下面的 GAME_NAME，并同步修改公众平台里的游戏名称
============================================================ */
'use strict';

const GAME_NAME = { line1: '拍翅', line2: '小鸟' };
const GAME_FULL_NAME = GAME_NAME.line1 + GAME_NAME.line2;

const now = () => Date.now();

/* ============================================================
   屏幕适配：逻辑宽度 432，纵向按真机比例延伸（铺满全屏）
============================================================ */
const sysInfo = (typeof wx.getWindowInfo === 'function')
  ? wx.getWindowInfo()
  : wx.getSystemInfoSync();
const WIN_W = Math.max(1, sysInfo.windowWidth || 375);
const WIN_H = Math.max(1, sysInfo.windowHeight || 667);
const DPR = Math.min(sysInfo.pixelRatio || 2, 2);

const canvas = wx.createCanvas();               // 首次创建 = 上屏画布
canvas.width = Math.round(WIN_W * DPR);
canvas.height = Math.round(WIN_H * DPR);
const ctx = canvas.getContext('2d');

let VIEW_W, VIEW_H;
if (WIN_H / WIN_W >= 0.5625) {                 // 竖屏：锁宽度，延伸高度
  VIEW_W = 432;
  VIEW_H = Math.round(432 * WIN_H / WIN_W);
} else {                                        // 极少数横屏窗口：锁高度，延伸宽度
  VIEW_H = 768;
  VIEW_W = Math.round(768 * WIN_W / WIN_H);
}
const ratioX = canvas.width / VIEW_W;
const ratioY = canvas.height / VIEW_H;

/* ============================================================
   世界常量与布局
============================================================ */
const GROUND_H = 92;
const GROUND_Y = VIEW_H - GROUND_H;
const PIPE_W = 72;
const CAP_OVER = 5;
const CAP_H = 28;
const PIPE_GAP = 184;
const PIPE_SPACING = 244;
const FIRST_PIPE_X = VIEW_W + 110;
const BIRD_X = 112;
const MAX_GAP_Y = GROUND_Y - PIPE_GAP - 104;
const READY_Y = Math.round(GROUND_Y * (VIEW_H < 640 ? 0.55 : 0.52));
const GRAVITY = 2100;
const FLAP_V = -600;
const MAX_FALL = 900;
const HIT_R = 12;
const GROUND_BIRD_Y = GROUND_Y - 15;
const STEP = 1 / 120;
const HIT_COOLDOWN = 380;                       // 结束后的防误触时间（毫秒）
const OVER_UI_DELAY = 230;                      // 结算卡片延迟出现（毫秒）
const TAU = Math.PI * 2;

const UI = {
  heroTop: VIEW_H < 640 ? 54 : 88,
  titleFs: VIEW_H < 640 ? 62 : (VIEW_H < 720 ? 70 : 78),
  btnCY: READY_Y + 128,
  hintY: READY_Y + 182
};
UI.titleTop = UI.heroTop + 42;

/* ============================================================
   本机存档（仅最高分与静音开关，全在本机）
============================================================ */
const store = {
  get(key, fallback) {
    try {
      const v = wx.getStorageSync(key);
      return (v === '' || v === undefined || v === null) ? fallback : v;
    } catch (err) { return fallback; }
  },
  set(key, value) {
    try { wx.setStorageSync(key, value); } catch (err) { /* ignore */ }
  }
};

/* ============================================================
   音效（本地 wav，合成自生成）
============================================================ */
let soundOn = store.get('bird.sound', 'on') !== 'off';
const sounds = {};

function initSound(name, file) {
  try {
    const a = wx.createInnerAudioContext();
    a.src = file;
    if (a.onError) a.onError(() => {});
    sounds[name] = a;
  } catch (err) { /* 音频是锦上添花，失败不影响游戏 */ }
}

function playSound(name) {
  if (!soundOn) return;
  const a = sounds[name];
  if (!a) return;
  try { a.stop(); a.play(); } catch (err) { /* ignore */ }
}

const sfx = {
  flap() { playSound('flap'); },
  score() { playSound('score'); },
  hit() { playSound('hit'); },
  thud() { playSound('thud'); }
};

function vibrate() {
  if (!soundOn) return;
  try {
    if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light' });
  } catch (err) { /* ignore */ }
}

function toggleSound() {
  soundOn = !soundOn;
  store.set('bird.sound', soundOn ? 'on' : 'off');
  if (soundOn) sfx.score();
}

/* ============================================================
   小工具 & 确定性背景生成
============================================================ */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mod = (n, m) => ((n % m) + m) % m;

/* 用 transform + arc 画椭圆，兼容所有基础库（不依赖 ctx.ellipse） */
function ell(x, y, rx, ry, rot) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(rx, ry);
  ctx.moveTo(1, 0);
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.restore();
}

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSkyline(seed, o) {
  const rng = mulberry32(seed);
  const list = [];
  let x = 0;
  while (x < 520) {
    const w = Math.round(o.minW + rng() * (o.maxW - o.minW));
    const h = Math.round(o.minH + rng() * (o.maxH - o.minH));
    const roof = rng();
    const cols = Math.max(1, Math.floor((w - 10) / 9));
    const rows = Math.max(1, Math.floor((h - 16) / 12));
    const startX = (w - (cols * 9 - 4)) / 2;
    const windows = [];
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        windows.push({ dx: startX + c * 9, dy: 12 + r * 12, lit: rng() < 0.22 });
      }
    }
    list.push({ x, w, h, roof, windows });
    x += w + Math.round(2 + rng() * 10);
  }
  return { list, width: x };
}

const skylineFar = makeSkyline(11, { minW: 28, maxW: 50, minH: 58, maxH: 114 });
const skylineNear = makeSkyline(29, { minW: 30, maxW: 58, minH: 36, maxH: 78 });

const bushPattern = [];
let bushWidth = 0;
{
  const rng = mulberry32(77);
  let bx = 0;
  while (bx < 480) {
    const r = 17 + rng() * 17;
    bushPattern.push({ x: bx, r, tone: rng() < 0.45 });
    bx += r * (1.08 + rng() * 0.55);
  }
  bushWidth = bx;
}

const clouds = [
  { x: 56, y: 112, s: 1.00, a: 0.93 },
  { x: 248, y: 214, s: 0.62, a: 0.70 },
  { x: 368, y: 150, s: 0.78, a: 0.84 },
  { x: 500, y: 292, s: 0.55, a: 0.62 },
  { x: 152, y: 262, s: 0.45, a: 0.52 }
];

/* ============================================================
   游戏状态
============================================================ */
let state = 'ready';                            // ready | playing | over
let score = 0;
let best = parseInt(store.get('bird.best', '0'), 10);
if (!Number.isFinite(best) || best < 0) best = 0;
let newBest = false;
let elapsed = 0;
let scorePop = 0;
let bestPop = 0;
let pillPop = 0;
let shake = 0;
let flash = 0;
let overAt = 0;
let overToken = 0;
let overShownAt = 0;
let overTier = 'none';
let overLabel = '还没有奖牌，继续拍翅吧！';
let grounded = true;
let landedDust = true;
let pipes = [];
let particles = [];

const bird = {
  x: BIRD_X,
  y: READY_Y,
  vy: 0,
  rot: 0,
  wingTime: 0,
  wingKick: 0
};

const scroll = { clouds: 0, far: 0, hills: 0, near: 0, bush: 0, ground: 0 };

/* ============================================================
   粒子
============================================================ */
function burst(x, y, colors, count, opt) {
  opt = opt || {};
  const speed = opt.speed || [80, 300];
  const size = opt.size || [3, 8];
  const life = opt.life || [0.45, 0.9];
  const gravity = opt.gravity === undefined ? 900 : opt.gravity;
  const angle = opt.angle || [0, TAU];
  const rise = opt.rise || 0;
  const spin = opt.spin === undefined ? 8 : opt.spin;
  const shapes = opt.shapes || ['circle'];
  for (let i = 0; i < count; i++) {
    const a = angle[0] + Math.random() * (angle[1] - angle[0]);
    const sp = speed[0] + Math.random() * (speed[1] - speed[0]);
    const lf = life[0] + Math.random() * (life[1] - life[0]);
    particles.push({
      x: x + (Math.random() - 0.5) * 8,
      y: y + (Math.random() - 0.5) * 8,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - rise,
      life: lf,
      maxLife: lf,
      size: size[0] + Math.random() * (size[1] - size[0]),
      color: colors[(Math.random() * colors.length) | 0],
      gravity,
      shape: shapes[(Math.random() * shapes.length) | 0],
      rot: Math.random() * TAU,
      vr: (Math.random() - 0.5) * spin,
      drag: 0.35
    });
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.vy += p.gravity * dt;
    const damp = Math.exp(-p.drag * dt);
    p.vx *= damp;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    if (p.y > GROUND_Y - 2 && p.vy > 0) {
      p.y = GROUND_Y - 2;
      p.vy *= -0.34;
      p.vx *= 0.7;
      p.vr *= 0.6;
    }
  }
}

/* ============================================================
   游戏流程
============================================================ */
function cancelOverTimer() { overToken += 1; }

function resetRound() {
  cancelOverTimer();
  overShownAt = 0;
  overTier = 'none';
  overLabel = '还没有奖牌，继续拍翅吧！';
  score = 0;
  newBest = false;
  scorePop = 0;
  bestPop = 0;
  pillPop = 0;
  shake = 0;
  flash = 0;
  grounded = true;
  landedDust = true;
  pipes = [];
  particles = [];
  bird.x = BIRD_X;
  bird.y = READY_Y;
  bird.vy = 0;
  bird.rot = 0;
  bird.wingKick = 0;
}

function beginFlight() {
  resetRound();
  state = 'playing';
  // 第一根管道从右侧远处出现，缺口对齐小鸟起始高度
  spawnPipe(FIRST_PIPE_X, Math.round(READY_Y - PIPE_GAP / 2));
  // 触发开始的那一次点按，同时算作第一次拍翅
  bird.vy = FLAP_V;
  bird.wingKick = 1;
  bird.rot = -0.3;
  sfx.flap();
}

function flap() {
  if (state !== 'playing') return;
  bird.vy = FLAP_V;
  bird.wingKick = 1;
  bird.rot = Math.min(bird.rot, -0.28);
  sfx.flap();
}

function primaryAction() {
  if (state === 'ready') { beginFlight(); return; }
  if (state === 'playing') { flap(); return; }
  if (state === 'over') {
    if (now() - overAt < HIT_COOLDOWN) return;
    beginFlight();
  }
}

function spawnPipe(x, gapY) {
  pipes.push({ x, gapY, scored: false });
}

function nextGapY(prevGapY) {
  const spread = score < 3 ? 96 : 138;
  return Math.round(clamp(prevGapY + (Math.random() * 2 - 1) * spread, 104, MAX_GAP_Y));
}

function addScore() {
  score += 1;
  scorePop = 1;
  sfx.score();
  burst(bird.x + 16, bird.y - 2, ['#fffdf2', '#ffe066', '#8ee7ff', '#ffffff'], 8, {
    speed: [50, 190],
    size: [2.5, 5.5],
    life: [0.35, 0.65],
    gravity: 260,
    angle: [-Math.PI * 0.95, -Math.PI * 0.05],
    shapes: ['rect', 'circle'],
    spin: 10
  });
  if (score > best) {
    best = score;
    newBest = true;
    bestPop = 1;
    pillPop = 1;
    store.set('bird.best', best);
  }
}

function endGame(reason) {
  if (state !== 'playing') return;
  state = 'over';
  overAt = now();
  overToken += 1;
  const token = overToken;

  if (reason === 'ground') {
    bird.y = Math.min(bird.y, GROUND_BIRD_Y);
    bird.vy = 0;
    bird.rot = 1.35;
    grounded = true;
    landedDust = true;
    burst(BIRD_X, GROUND_Y - 5, ['#fff4d5', '#ecd6a4', '#ffffff'], 10, {
      speed: [50, 180], size: [3, 7], life: [0.35, 0.6], gravity: 520,
      angle: [Math.PI, TAU], shapes: ['circle', 'rect'], spin: 6
    });
  } else {
    grounded = false;
    landedDust = false;
    bird.vy = bird.vy > 0 ? -230 : Math.max(bird.vy - 90, -320);
    // 羽毛与水管碎片
    burst(BIRD_X, bird.y, ['#ffe066', '#ffd23f', '#ffb703', '#fff7da', '#f59e0b'], 18, {
      speed: [90, 330], size: [4, 9], life: [0.55, 1.0], gravity: 760,
      rise: 70, shapes: ['feather', 'feather', 'rect'], spin: 10
    });
    let px = BIRD_X + 16;
    let nearDist = 999;
    for (let i = 0; i < pipes.length; i++) {
      const d = Math.abs(pipes[i].x + PIPE_W / 2 - BIRD_X);
      if (d < nearDist) { nearDist = d; px = pipes[i].x + PIPE_W / 2; }
    }
    if (nearDist >= 80) px = BIRD_X + 16;
    burst(px, bird.y, ['#9be866', '#61ca4e', '#3ea846', '#1b6d3c'], 10, {
      speed: [80, 280], size: [3.5, 8], life: [0.45, 0.8], gravity: 900,
      shapes: ['rect', 'rect', 'circle'], spin: 12
    });
    vibrate();
  }

  shake = 1;
  flash = 0.9;
  sfx.hit();
  if (reason === 'ground') sfx.thud();

  setTimeout(() => {
    if (state === 'over' && overToken === token) showGameOverUI();
  }, OVER_UI_DELAY);
}

function showGameOverUI() {
  overShownAt = now();
  let tier = 'none';
  let label = '还没有奖牌，继续拍翅吧！';
  if (score >= 40) { tier = 'platinum'; label = '铂金奖牌 · 无人能挡！'; }
  else if (score >= 30) { tier = 'gold'; label = '金牌 · 天空传奇！'; }
  else if (score >= 20) { tier = 'silver'; label = '银牌 · 身法灵动！'; }
  else if (score >= 10) { tier = 'bronze'; label = '铜牌 · 飞得不错！'; }
  overTier = tier;
  overLabel = label;
}

/* ============================================================
   模拟更新（固定步长）
============================================================ */
function advanceScenery(speed, dt) {
  scroll.clouds += speed * 0.065 * dt;
  scroll.far += speed * 0.13 * dt;
  scroll.hills += speed * 0.22 * dt;
  scroll.near += speed * 0.30 * dt;
  scroll.bush += speed * 0.48 * dt;
  scroll.ground += speed * dt;
}

function circleHitsRect(cx, cy, r, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}

function update(dt) {
  elapsed += dt;
  scorePop = Math.max(0, scorePop - dt * 4.2);
  bestPop = Math.max(0, bestPop - dt * 1.45);
  pillPop = Math.max(0, pillPop - dt * 2.6);
  shake = Math.max(0, shake - dt * 4.3);
  flash = Math.max(0, flash - dt * 5.2);
  bird.wingTime += dt;
  bird.wingKick = Math.max(0, bird.wingKick - dt * 6.5);
  updateParticles(dt);

  if (state === 'ready') {
    advanceScenery(34, dt);
    bird.y = READY_Y + Math.sin(elapsed * 2.6) * 7;
    bird.rot = Math.sin(elapsed * 2.6 + 0.6) * 0.07;
    bird.vy = 0;
    return;
  }

  if (state === 'playing') {
    const speed = Math.min(190, 156 + score * 0.88);
    advanceScenery(speed, dt);

    // 小鸟物理
    bird.vy = Math.min(MAX_FALL, bird.vy + GRAVITY * dt);
    bird.y += bird.vy * dt;
    if (bird.y < 24) {
      bird.y = 24;
      if (bird.vy < 0) bird.vy = 0;
    }
    const targetRot = bird.vy < 0 ? -0.42 : clamp(0.08 + (bird.vy / 620) * 1.15, 0, 1.35);
    bird.rot += (targetRot - bird.rot) * (1 - Math.exp(-dt * 12));

    // 管道左移
    for (let i = 0; i < pipes.length; i++) pipes[i].x -= speed * dt;

    // 整根管道（含管帽）都通过小鸟后计分
    for (let i = 0; i < pipes.length; i++) {
      const p = pipes[i];
      if (!p.scored && bird.x - HIT_R > p.x + PIPE_W + CAP_OVER) {
        p.scored = true;
        addScore();
      }
    }

    // 回收离屏管道
    while (pipes.length && pipes[0].x + PIPE_W + CAP_OVER + 24 < 0) pipes.shift();

    // 生成下一根管道
    const last = pipes[pipes.length - 1];
    if (!last) {
      spawnPipe(FIRST_PIPE_X, Math.round(READY_Y - PIPE_GAP / 2));
    } else if (last.x <= FIRST_PIPE_X - PIPE_SPACING) {
      spawnPipe(last.x + PIPE_SPACING, nextGapY(last.gapY));
    }

    // 管道碰撞（圆 vs 轴对齐矩形）
    for (let i = 0; i < pipes.length; i++) {
      const p = pipes[i];
      const rx = p.x - CAP_OVER;
      const rw = PIPE_W + CAP_OVER * 2;
      if (circleHitsRect(bird.x, bird.y, HIT_R, rx, -120, rw, p.gapY + 120) ||
          circleHitsRect(bird.x, bird.y, HIT_R, rx, p.gapY + PIPE_GAP, rw, GROUND_Y - (p.gapY + PIPE_GAP) + 60)) {
        endGame('pipe');
        return;
      }
    }

    // 落地碰撞
    if (bird.y + HIT_R >= GROUND_Y - 2) {
      endGame('ground');
      return;
    }
    return;
  }

  // state === 'over'：小鸟坠落
  if (!grounded) {
    bird.vy = Math.min(900, bird.vy + 2300 * dt);
    bird.y += bird.vy * dt;
    bird.rot += (1.5 - bird.rot) * (1 - Math.exp(-dt * 7));
    if (bird.y >= GROUND_BIRD_Y) {
      bird.y = GROUND_BIRD_Y;
      bird.vy = 0;
      bird.rot = 1.45;
      grounded = true;
      if (!landedDust) {
        landedDust = true;
        burst(BIRD_X, GROUND_Y - 5, ['#fff4d5', '#ecd6a4', '#ffffff'], 9, {
          speed: [45, 160], size: [3, 6.5], life: [0.35, 0.6], gravity: 520,
          angle: [Math.PI, TAU], shapes: ['circle', 'rect'], spin: 6
        });
        shake = Math.max(shake, 0.32);
        sfx.thud();
      }
    }
  }
}

/* ============================================================
   绘制：路径小工具
============================================================ */
function rr(x, y, w, h, r) {
  const q = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.arcTo(x + w, y, x + w, y + h, q);
  ctx.arcTo(x + w, y + h, x, y + h, q);
  ctx.arcTo(x, y + h, x, y, q);
  ctx.arcTo(x, y, x + w, y, q);
  ctx.closePath();
}

/* ============================================================
   绘制：世界与场景
============================================================ */
function drawSun() {
  const sx = VIEW_W - 87, sy = 116;
  const glow = ctx.createRadialGradient(sx, sy, 18, sx, sy, 128);
  glow.addColorStop(0, 'rgba(255, 244, 176, .70)');
  glow.addColorStop(0.45, 'rgba(255, 236, 160, .22)');
  glow.addColorStop(1, 'rgba(255, 236, 160, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sx, sy, 128, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff2ad';
  ctx.beginPath();
  ctx.arc(sx, sy, 42, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff9d8';
  ctx.beginPath();
  ctx.arc(sx - 7, sy - 7, 29, 0, TAU);
  ctx.fill();
}

function drawCloud(x, y, s, a) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.globalAlpha = a;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-28, 4, 16, 0, TAU);
  ctx.arc(-8, -8, 22, 0, TAU);
  ctx.arc(18, -4, 18, 0, TAU);
  ctx.arc(36, 7, 13, 0, TAU);
  ctx.rect(-28, 4, 64, 16);
  ctx.fill();
  ctx.globalAlpha = a * 0.32;
  ctx.fillStyle = '#b9e8f7';
  ctx.beginPath();
  ell(2, 14, 34, 5, 0);
  ctx.fill();
  ctx.restore();
}

function drawSkyline(layer, offset, baseY, color, winColor, litColor) {
  const shift = -mod(offset, layer.width);
  for (let ox = shift; ox < VIEW_W + 16; ox += layer.width) {
    for (let i = 0; i < layer.list.length; i++) {
      const b = layer.list[i];
      const bx = ox + b.x;
      if (bx > VIEW_W + 16 || bx + b.w < -16) continue;
      const top = baseY - b.h;
      ctx.fillStyle = color;
      ctx.fillRect(bx, top, b.w, b.h + 8);
      if (b.roof < 0.26) {
        const rw = Math.max(10, b.w * 0.42);
        ctx.fillRect(bx + (b.w - rw) / 2, top - 8, rw, 9);
        if (b.roof < 0.10) ctx.fillRect(bx + b.w / 2 - 1, top - 22, 2, 15);
      } else if (b.roof < 0.44) {
        ctx.beginPath();
        ctx.moveTo(bx, top + 0.5);
        ctx.lineTo(bx + b.w / 2, top - 10);
        ctx.lineTo(bx + b.w, top + 0.5);
        ctx.closePath();
        ctx.fill();
      }
      for (let wI = 0; wI < b.windows.length; wI++) {
        const win = b.windows[wI];
        ctx.fillStyle = win.lit ? litColor : winColor;
        ctx.fillRect(bx + win.dx, top + win.dy, 4.5, 5.5);
      }
    }
  }
}

function drawHills(offset, fill, baseY, amp) {
  ctx.beginPath();
  ctx.moveTo(-16, GROUND_Y + 6);
  for (let x = -16; x <= VIEW_W + 16; x += 6) {
    const y = baseY +
      Math.sin((x + offset) * 0.014) * amp +
      Math.sin((x + offset) * 0.032 + 1.3) * amp * 0.36;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(VIEW_W + 16, GROUND_Y + 6);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawBushes(offset) {
  const shift = -mod(offset, bushWidth);
  for (let ox = shift; ox < VIEW_W + 60; ox += bushWidth) {
    for (let i = 0; i < bushPattern.length; i++) {
      const b = bushPattern[i];
      const bx = ox + b.x;
      if (bx < -55 || bx > VIEW_W + 55) continue;
      ctx.fillStyle = b.tone ? '#2f8a73' : '#348f77';
      ctx.beginPath();
      ctx.arc(bx, GROUND_Y - 6, b.r, 0, TAU);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#2f8a73';
  ctx.fillRect(-14, GROUND_Y - 20, VIEW_W + 28, 30);
  for (let ox = shift; ox < VIEW_W + 60; ox += bushWidth) {
    for (let i = 0; i < bushPattern.length; i++) {
      const b = bushPattern[i];
      const bx = ox + b.x;
      if (bx < -55 || bx > VIEW_W + 55) continue;
      ctx.fillStyle = b.tone ? '#419f86' : '#38957d';
      ctx.beginPath();
      ctx.arc(bx - b.r * 0.2, GROUND_Y - 9 - b.r * 0.28, b.r * 0.56, 0, TAU);
      ctx.fill();
    }
  }
}

function drawBackground() {
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, '#3aa6dd');
  sky.addColorStop(0.35, '#6cc9ee');
  sky.addColorStop(0.66, '#a9e4f3');
  sky.addColorStop(0.88, '#e9f6dc');
  sky.addColorStop(1, '#ffe5a8');
  ctx.fillStyle = sky;
  ctx.fillRect(-14, -14, VIEW_W + 28, VIEW_H + 28);

  drawSun();

  // 云（按 650 平铺，宽屏也铺满）
  for (let i = 0; i < clouds.length; i++) {
    const c = clouds[i];
    const baseX = mod(c.x - scroll.clouds, 650) - 105;
    for (let kx = baseX; kx < VIEW_W + 110; kx += 650) {
      if (kx > -110) drawCloud(kx, c.y, c.s, c.a);
    }
  }

  // 远景城市、山丘、灌木
  drawSkyline(skylineFar, scroll.far, GROUND_Y + 2, '#96d8d4', 'rgba(228, 249, 246, .42)', 'rgba(255, 247, 208, .58)');
  drawHills(scroll.hills, '#80cfc3', GROUND_Y - 56, 15);
  drawSkyline(skylineNear, scroll.near, GROUND_Y + 2, '#5eb8ad', 'rgba(190, 236, 227, .33)', 'rgba(255, 243, 196, .45)');
  drawHills(scroll.hills * 1.35 + 92, '#55b1a3', GROUND_Y - 35, 8);
  drawBushes(scroll.bush);
}

function pipeGradient(x, w) {
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0.00, '#2f8c3b');
  g.addColorStop(0.10, '#9be866');
  g.addColorStop(0.27, '#61ca4e');
  g.addColorStop(0.68, '#3ea846');
  g.addColorStop(1.00, '#1b6d3c');
  return g;
}

function drawPipeBody(x, y, h) {
  if (h <= 0) return;
  ctx.fillStyle = pipeGradient(x, PIPE_W);
  ctx.fillRect(x, y, PIPE_W, h);
  ctx.fillStyle = 'rgba(255, 255, 255, .20)';
  ctx.fillRect(x + 10, y, 5, h);
  ctx.fillStyle = 'rgba(8, 52, 32, .15)';
  ctx.fillRect(x + PIPE_W - 17, y, 6, h);
  ctx.strokeStyle = '#143d38';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.strokeRect(x + 2, y, PIPE_W - 4, h);
}

function drawPipeCap(x, y) {
  const cx = x - CAP_OVER;
  const cw = PIPE_W + CAP_OVER * 2;
  ctx.fillStyle = pipeGradient(cx, cw);
  rr(cx, y, cw, CAP_H, 5);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, .24)';
  ctx.fillRect(cx + 13, y + 5, 5, CAP_H - 10);
  ctx.fillStyle = 'rgba(8, 52, 32, .14)';
  ctx.fillRect(cx + cw - 18, y + 5, 6, CAP_H - 10);
  ctx.fillStyle = 'rgba(255, 255, 255, .28)';
  rr(cx + 8, y + 4.5, cw - 16, 3, 1.5);
  ctx.fill();
  ctx.strokeStyle = '#143d38';
  ctx.lineWidth = 4.2;
  ctx.lineJoin = 'round';
  rr(cx, y, cw, CAP_H, 5);
  ctx.stroke();
}

function drawPipe(p) {
  drawPipeBody(p.x, -24, p.gapY + 24);
  drawPipeCap(p.x, p.gapY - CAP_H);
  drawPipeBody(p.x, p.gapY + PIPE_GAP + CAP_H - 2, GROUND_Y - (p.gapY + PIPE_GAP + CAP_H - 2) + 28);
  drawPipeCap(p.x, p.gapY + PIPE_GAP);
}

function drawGround(offset) {
  const grassBottom = GROUND_Y + 28;

  // 泥土底色
  const dirt = ctx.createLinearGradient(0, GROUND_Y + 24, 0, VIEW_H);
  dirt.addColorStop(0, '#eac681');
  dirt.addColorStop(1, '#d8ad63');
  ctx.fillStyle = dirt;
  ctx.fillRect(-14, GROUND_Y, VIEW_W + 28, GROUND_H + 20);

  // 斜向泥土条纹
  ctx.save();
  ctx.beginPath();
  ctx.rect(-14, grassBottom + 4, VIEW_W + 28, GROUND_H - 24);
  ctx.clip();
  const dp = 66;
  const ds = -mod(offset * 0.85, dp);
  for (let x = ds - 130; x < VIEW_W + 130; x += dp) {
    ctx.fillStyle = 'rgba(255, 240, 198, .32)';
    ctx.beginPath();
    ctx.moveTo(x, grassBottom + 4);
    ctx.lineTo(x + 20, grassBottom + 4);
    ctx.lineTo(x - 24, VIEW_H + 16);
    ctx.lineTo(x - 44, VIEW_H + 16);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(150, 98, 44, .11)';
    ctx.beginPath();
    ctx.moveTo(x + 34, grassBottom + 4);
    ctx.lineTo(x + 40, grassBottom + 4);
    ctx.lineTo(x - 4, VIEW_H + 16);
    ctx.lineTo(x - 10, VIEW_H + 16);
    ctx.closePath();
    ctx.fill();
  }
  // 小石子
  const pp = 92;
  const ps = -mod(offset * 0.85, pp);
  for (let x = ps - 60; x < VIEW_W + 80; x += pp) {
    ctx.fillStyle = 'rgba(150, 98, 44, .15)';
    ctx.beginPath();
    ell(x, VIEW_H - 24, 5, 2.4, 0);
    ctx.fill();
    ctx.beginPath();
    ell(x + 37, VIEW_H - 40, 3, 1.7, 0);
    ctx.fill();
  }
  ctx.restore();

  // 亮色草皮带
  const grass = ctx.createLinearGradient(0, GROUND_Y, 0, grassBottom);
  grass.addColorStop(0, '#9be45f');
  grass.addColorStop(1, '#6fc94b');
  ctx.fillStyle = grass;
  ctx.fillRect(-14, GROUND_Y, VIEW_W + 28, 28);

  ctx.save();
  ctx.beginPath();
  ctx.rect(-14, GROUND_Y, VIEW_W + 28, 26);
  ctx.clip();
  const gp = 38;
  const gs = -mod(offset, gp);
  for (let x = gs - 54; x < VIEW_W + 54; x += gp) {
    ctx.fillStyle = 'rgba(54, 150, 64, .42)';
    ctx.beginPath();
    ctx.moveTo(x, GROUND_Y);
    ctx.lineTo(x + 15, GROUND_Y);
    ctx.lineTo(x + 31, grassBottom);
    ctx.lineTo(x + 16, grassBottom);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, .17)';
    ctx.beginPath();
    ctx.moveTo(x + 24, GROUND_Y);
    ctx.lineTo(x + 30, GROUND_Y);
    ctx.lineTo(x + 46, grassBottom);
    ctx.lineTo(x + 40, grassBottom);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 草皮边线
  ctx.fillStyle = 'rgba(255, 255, 255, .34)';
  ctx.fillRect(-14, GROUND_Y + 4, VIEW_W + 28, 3);
  ctx.fillStyle = '#143f3a';
  ctx.fillRect(-14, GROUND_Y - 2, VIEW_W + 28, 5);
  ctx.fillStyle = 'rgba(15, 52, 45, .34)';
  ctx.fillRect(-14, grassBottom, VIEW_W + 28, 4);
  ctx.fillStyle = '#143f3a';
  ctx.fillRect(-14, grassBottom + 4, VIEW_W + 28, 4);
}

function drawParticles() {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const alpha = clamp((p.life / p.maxLife) * 1.7, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.shape === 'feather') {
      ctx.beginPath();
      ell(0, 0, p.size * 0.72, p.size * 0.34, 0);
      ctx.fill();
    } else if (p.shape === 'rect') {
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, p.size / 2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawBird() {
  ctx.save();
  ctx.translate(bird.x, bird.y);
  ctx.rotate(bird.rot);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const outline = '#173b43';

  // 尾羽
  ctx.fillStyle = '#f39a1e';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-13, -4);
  ctx.quadraticCurveTo(-25, -11, -23, -1);
  ctx.quadraticCurveTo(-21, 4, -13, 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffb703';
  ctx.beginPath();
  ctx.moveTo(-14, 1);
  ctx.quadraticCurveTo(-26, 2, -22, 8);
  ctx.quadraticCurveTo(-17, 10, -11, 5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 圆身体
  const bodyG = ctx.createLinearGradient(0, -15, 0, 15);
  bodyG.addColorStop(0, '#ffe566');
  bodyG.addColorStop(0.55, '#ffc42e');
  bodyG.addColorStop(1, '#f59e0b');
  ctx.fillStyle = bodyG;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ell(0, 0, 17.5, 13.8, 0);
  ctx.fill();
  ctx.stroke();

  // 浅色肚皮
  ctx.fillStyle = 'rgba(255, 247, 214, .9)';
  ctx.beginPath();
  ell(2.5, 5.5, 11, 6.6, 0.05);
  ctx.fill();

  // 扇动的翅膀
  let wingRot;
  let wingY;
  if (state === 'over') {
    wingRot = 0.95;
    wingY = 5;
  } else if (state === 'ready') {
    wingRot = -0.28 + Math.sin(bird.wingTime * 13) * 0.34;
    wingY = 1.2 + Math.cos(bird.wingTime * 13) * 1.1;
  } else {
    wingRot = -0.32 - bird.wingKick * 0.95 + Math.sin(bird.wingTime * 15) * 0.16;
    wingY = 1.5 - bird.wingKick * 2.5 + Math.sin(bird.wingTime * 15) * 1.1;
  }
  ctx.save();
  ctx.translate(-3.5, wingY);
  ctx.rotate(wingRot);
  const wingG = ctx.createLinearGradient(0, -8, 0, 8);
  wingG.addColorStop(0, '#fff0a6');
  wingG.addColorStop(1, '#ffb51b');
  ctx.fillStyle = wingG;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ell(-3.5, 0, 9.5, 6.6, 0);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-9, 1.8);
  ctx.quadraticCurveTo(-4, 4.8, -1, 2.8);
  ctx.strokeStyle = 'rgba(160, 88, 0, .42)';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  // 眼睛
  if (state === 'over') {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(5.2, -8.4);
    ctx.lineTo(11.5, -3.6);
    ctx.moveTo(11.5, -8.4);
    ctx.lineTo(5.2, -3.6);
    ctx.stroke();
  } else {
    const blinking = state === 'ready' && (elapsed % 3.4) > 3.18;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ell(8, -5.3, 6.3, blinking ? 1.1 : 6.3, 0);
    ctx.fill();
    ctx.stroke();
    if (!blinking) {
      ctx.fillStyle = outline;
      ctx.beginPath();
      ctx.arc(10.2, -5.1, 2.9, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(11.2, -6.1, 1.05, 0, TAU);
      ctx.fill();
    }
  }

  // 喙
  const open = state === 'over' ? 0 : Math.max(0, -bird.vy / FLAP_V) * 1.9;
  ctx.fillStyle = '#ff8a1f';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(13.6, -4.5);
  ctx.quadraticCurveTo(22, -5, 28.5, -0.8 + open * 0.2);
  ctx.quadraticCurveTo(22, 3.4, 14, 2.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ee6415';
  ctx.beginPath();
  ctx.moveTo(14, 1.9);
  ctx.quadraticCurveTo(20, 3 + open * 0.6, 26.5, 1.2 + open * 0.5);
  ctx.quadraticCurveTo(21.5, 6 + open, 14.5, 5.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

/* ============================================================
   绘制：HUD 与界面
============================================================ */
function drawSpaced(text, cx, cy, font, color, extra) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const chars = String(text).split('');
  const ws = [];
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = ctx.measureText(chars[i]).width;
    ws.push(w);
    total += w;
  }
  total += extra * (chars.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, cy);
    x += ws[i] + extra;
  }
}

function drawNewBestBadge() {
  if (!(newBest && bestPop > 0.03)) return;
  const alpha = Math.min(1, bestPop * 2.2);
  const scale = 0.9 + 0.1 * Math.min(1, bestPop * 3);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(VIEW_W / 2, 118);
  ctx.scale(scale, scale);
  const w = 104, h = 26;
  rr(-w / 2, -h / 2, w, h, 13);
  ctx.fillStyle = '#ffd23f';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#133c47';
  ctx.stroke();
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#173b43';
  ctx.fillText('新纪录!', 0, 1.2);
  ctx.restore();
}

function drawHud() {
  if (state !== 'playing') return;

  ctx.save();
  ctx.translate(VIEW_W / 2, 68 - scorePop * 5);
  const sc = 1 + scorePop * 0.22;
  ctx.scale(sc, sc);
  ctx.font = 'bold 62px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const txt = String(score);
  ctx.fillStyle = 'rgba(7, 38, 48, .28)';
  ctx.fillText(txt, 0, 6);
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#133c47';
  ctx.strokeText(txt, 0, 0);
  ctx.fillStyle = '#fffdf4';
  ctx.fillText(txt, 0, 0);
  ctx.restore();

  drawNewBestBadge();
}

function drawTitleLine(str, cx, cy, fs, color, rot) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.font = 'bold ' + fs + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // 立体底边
  ctx.lineWidth = Math.max(6, fs * 0.105);
  ctx.strokeStyle = '#0d303b';
  ctx.strokeText(str, 0, fs * 0.085);
  // 深色描边
  ctx.strokeStyle = '#123945';
  ctx.strokeText(str, 0, 0);
  // 填充
  ctx.fillStyle = color;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

function drawIcon(x, y, size, kind, color) {
  const u = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.13;
  if (kind === 'reload') {
    ctx.beginPath();
    ctx.arc(12 * u, 12 * u, 7.5 * u, 0, 5.479, false);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(19.5 * u, 4.5 * u);
    ctx.lineTo(19.5 * u, 9.3 * u);
    ctx.lineTo(14.7 * u, 9.3 * u);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(4 * u, 12 * u);
    ctx.lineTo(19 * u, 12 * u);
    ctx.moveTo(13 * u, 6 * u);
    ctx.lineTo(19 * u, 12 * u);
    ctx.lineTo(13 * u, 18 * u);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPrimaryButton(cx, cy, w, h, label, fs, icon) {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const r = h / 2;

  // 立体底边
  rr(x, y + 5, w, h, r);
  ctx.fillStyle = '#b96d00';
  ctx.fill();

  // 按钮主体
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, '#ffe873');
  g.addColorStop(0.55, '#ffc42c');
  g.addColorStop(1, '#ffad0d');
  rr(x, y, w, h, r);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#123945';
  ctx.stroke();

  // 顶部高光
  ctx.save();
  rr(x + 12, y + 5, w - 24, h * 0.32, h * 0.16);
  ctx.fillStyle = 'rgba(255, 255, 255, .36)';
  ctx.fill();
  ctx.restore();

  // 文字 + 图标
  ctx.font = 'bold ' + fs + 'px sans-serif';
  const tw = ctx.measureText(label).width;
  const iconS = fs * 1.15;
  const gap = 10;
  const total = tw + gap + iconS;
  const left = cx - total / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#153a43';
  ctx.fillText(label, left, cy + 1.5);
  drawIcon(left + tw + gap, cy - iconS / 2, iconS, icon || 'arrow', '#153a43');
}

function drawPressHint(cx, y) {
  const boxText = '点击屏幕';
  const tail = '拍翅起飞';
  ctx.font = 'bold 12px sans-serif';
  const bw = ctx.measureText(boxText).width;
  ctx.font = 'bold 13px sans-serif';
  const tw = ctx.measureText(tail).width;
  const padX = 9, boxH = 24, gap = 7;
  const total = bw + padX * 2 + gap + tw;
  const left = cx - total / 2;

  rr(left, y - boxH / 2, bw + padX * 2, boxH, 7);
  ctx.fillStyle = 'rgba(8, 40, 52, .55)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, .34)';
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(boxText, left + padX, y + 0.5);

  const tx = left + bw + padX * 2 + gap;
  ctx.font = 'bold 13px sans-serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(6, 34, 44, .55)';
  ctx.strokeText(tail, tx, y + 0.5);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(tail, tx, y + 0.5);
}

function drawStartUI() {
  if (state !== 'ready') return;
  const t = clamp((now() - bootAt) / 450, 0, 1);
  const ease = 1 - Math.pow(1 - t, 3);
  const alpha = Math.min(1, t * 1.6);

  ctx.save();
  ctx.globalAlpha = alpha;

  // ----- 标题区
  ctx.save();
  ctx.translate(0, (1 - ease) * 12);

  // 顶部小胶囊
  const kicker = '一键轻点 · 穿管飞行';
  ctx.font = 'bold 11px sans-serif';
  const kw = ctx.measureText(kicker).width;
  const pillW = 14 + 7 + 8 + kw + 14;
  const pillH = 26;
  const px = Math.round((VIEW_W - pillW) / 2);
  const py = UI.heroTop;
  rr(px, py, pillW, pillH, 13);
  ctx.fillStyle = 'rgba(8, 41, 53, .48)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, .26)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px + 17.5, py + pillH / 2, 3.5, 0, TAU);
  ctx.fillStyle = '#ffd23f';
  ctx.fill();
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2fdff';
  ctx.fillText(kicker, px + 29, py + pillH / 2 + 0.5);

  // 两行大标题
  const fs = UI.titleFs;
  const tx = VIEW_W / 2;
  drawTitleLine(GAME_NAME.line1, tx - fs * 0.02, UI.titleTop + fs * 0.52, fs, '#fffdf5', -0.038);
  drawTitleLine(GAME_NAME.line2, tx + fs * 0.06, UI.titleTop + fs * 1.60, fs, '#ffd23f', 0.031);
  ctx.restore();

  // ----- 按钮与提示
  ctx.save();
  ctx.translate(0, (1 - ease) * 16);
  drawPrimaryButton(VIEW_W / 2, UI.btnCY, 222, 62, '开始飞行', 20, 'arrow');
  drawPressHint(VIEW_W / 2, UI.hintY);
  ctx.restore();

  ctx.restore();
}

const MEDAL_COLORS = {
  none:     { disc: '#cfd9d9', dark: '#a9b8b8', ribbon: '#9fb0b3', ribbonDark: '#7f9295', star: '#f7fbf8' },
  bronze:   { disc: '#e7a36b', dark: '#bf7843', ribbon: '#5a9ec8', ribbonDark: '#3a7fa8', star: '#fff3d9' },
  silver:   { disc: '#d3dde6', dark: '#a5b3c2', ribbon: '#5a9ec8', ribbonDark: '#3a7fa8', star: '#ffffff' },
  gold:     { disc: '#ffd24a', dark: '#e0a012', ribbon: '#ef6a57', ribbonDark: '#c94738', star: '#fffbe6' },
  platinum: { disc: '#9ee9f2', dark: '#56bfcf', ribbon: '#f2a43a', ribbonDark: '#cc7f18', star: '#ffffff' }
};

function drawMedal(cx, cy, tier) {
  const c = MEDAL_COLORS[tier] || MEDAL_COLORS.none;
  const k = 76 / 84;
  ctx.save();
  ctx.translate(cx - 42 * k, cy - 44 * k);
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 绶带
  ctx.fillStyle = c.ribbon;
  ctx.strokeStyle = '#143a43';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(27, 48); ctx.lineTo(16, 82); ctx.lineTo(30, 75);
  ctx.lineTo(37, 85); ctx.lineTo(45, 52); ctx.closePath();
  ctx.fill(); ctx.stroke();

  ctx.fillStyle = c.ribbonDark;
  ctx.beginPath();
  ctx.moveTo(57, 48); ctx.lineTo(68, 82); ctx.lineTo(54, 75);
  ctx.lineTo(47, 85); ctx.lineTo(39, 52); ctx.closePath();
  ctx.fill(); ctx.stroke();

  // 奖牌盘
  ctx.fillStyle = c.disc;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(42, 36, 28, 0, TAU);
  ctx.fill(); ctx.stroke();

  ctx.strokeStyle = c.dark;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(42, 36, 21.5, 0, TAU);
  ctx.stroke();

  // 五角星
  ctx.fillStyle = c.star;
  ctx.strokeStyle = '#143a43';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(42, 21.5);
  ctx.lineTo(46.6, 30.9);
  ctx.lineTo(57, 32.4);
  ctx.lineTo(49.5, 39.7);
  ctx.lineTo(51.3, 50);
  ctx.lineTo(42, 45.1);
  ctx.lineTo(32.7, 50);
  ctx.lineTo(34.5, 39.7);
  ctx.lineTo(27, 32.4);
  ctx.lineTo(37.4, 30.9);
  ctx.closePath();
  ctx.fill(); ctx.stroke();

  // 高光
  ctx.fillStyle = 'rgba(255, 255, 255, .55)';
  ctx.beginPath();
  ell(30.5, 23.5, 7, 3.4, -0.5585);
  ctx.fill();
  ctx.restore();
}

function drawScoreBox(x, y, w, h, label, value, highlight) {
  rr(x, y, w, h, 15);
  ctx.fillStyle = '#f4ecd7';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#d2c5a5';
  ctx.stroke();
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#6f8787';
  ctx.fillText(label, x + w / 2, y + 18);
  ctx.font = 'bold 30px sans-serif';
  ctx.fillStyle = highlight ? '#d98700' : '#153a43';
  ctx.fillText(value, x + w / 2, y + 44);
}

function drawOverUI() {
  if (state !== 'over' || !overShownAt) return;
  const p = clamp((now() - overShownAt) / 340, 0, 1);

  // 压暗背景
  const dim = 0.46 * clamp(p * 2.4, 0, 1);
  if (dim > 0.001) {
    ctx.fillStyle = 'rgba(6, 30, 41, ' + dim.toFixed(3) + ')';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  // 回弹缓动
  const c1 = 1.70158, c3 = c1 + 1;
  const e = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  const alpha = clamp(p * 3.2, 0, 1);
  const cardW = 326, cardH = 382;
  const cardX = Math.round((VIEW_W - cardW) / 2);
  const cardY = Math.round((GROUND_Y - cardH) / 2) + 6;
  const cx = cardX + cardW / 2;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cardY + cardH / 2 + (1 - e) * 22);
  ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
  ctx.translate(-cx, -(cardY + cardH / 2));

  // 卡片立体底边
  rr(cardX, cardY + 8, cardW, cardH, 27);
  ctx.fillStyle = '#0d2e37';
  ctx.fill();

  // 卡片正面
  const g = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
  g.addColorStop(0, '#fffdf4');
  g.addColorStop(1, '#fff6df');
  rr(cardX, cardY, cardW, cardH, 27);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#153d45';
  ctx.stroke();

  // 顶部高光
  ctx.save();
  rr(cardX + 24, cardY + 6, cardW - 48, 8, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, .85)';
  ctx.fill();
  ctx.restore();

  // 奖牌
  drawMedal(cx, cardY + 62, overTier);

  // 小标
  drawSpaced('飞行报告', cx, cardY + 124, 'bold 11px sans-serif', '#6e8b8c', 2.4);

  // 标题
  ctx.font = 'bold 36px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#153a43';
  ctx.fillText('游戏结束', cx, cardY + 159);

  // 分数格
  const boxY = cardY + 187, boxH = 66, boxW = 136;
  drawScoreBox(cardX + 22, boxY, boxW, boxH, '本局得分', String(score), false);
  drawScoreBox(cardX + 168, boxY, boxW, boxH, '最高分', String(best), true);

  // 奖牌说明
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#627e82';
  ctx.fillText(overLabel, cx, cardY + 273);

  // 再来一局
  drawPrimaryButton(cx, cardY + 312, 214, 56, '再来一局', 18, 'reload');

  // 重开提示
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#6f898b';
  ctx.fillText('点击任意位置重新开始', cx, cardY + 359);

  // 新纪录徽章（压在卡片上边缘）
  if (newBest && score > 0) {
    ctx.save();
    ctx.translate(cx, cardY + 1);
    ctx.rotate(-0.07);
    const bs = 0.8 + 0.2 * e;
    ctx.scale(bs, bs);
    const bw = 112, bh = 26;
    rr(-bw / 2, -bh / 2, bw, bh, 13);
    ctx.fillStyle = '#ffd23f';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#143a43';
    ctx.stroke();
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#153a43';
    ctx.fillText('新纪录!', 0, 1);
    ctx.restore();
  }

  ctx.restore();
}

function drawMuteButton() {
  const cx = VIEW_W - 38, cy = 38, r = 20;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = 'rgba(9, 42, 54, .55)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, .28)';
  ctx.stroke();

  const k = 23 / 24;
  const col = soundOn ? '#ffffff' : '#ffd66b';
  ctx.save();
  ctx.translate(cx - 12 * k, cy - 12 * k);
  ctx.scale(k, k);

  // 喇叭
  ctx.beginPath();
  ctx.moveTo(3.5, 9.3);
  ctx.lineTo(6.8, 9.3);
  ctx.lineTo(11.6, 5.2);
  ctx.lineTo(11.6, 18.8);
  ctx.lineTo(6.8, 14.1);
  ctx.lineTo(3.5, 14.1);
  ctx.closePath();
  ctx.fillStyle = col;
  ctx.fill();

  ctx.strokeStyle = col;
  ctx.lineCap = 'round';
  if (soundOn) {
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(11.45, 12, 4.7, -0.778, 0.778);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(11.58, 12, 8.5, -0.767, 0.767);
    ctx.stroke();
  } else {
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(4.2, 4.2);
    ctx.lineTo(19.8, 19.8);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function drawTopBar() {
  // 最高分胶囊
  ctx.save();
  const s = 1 + pillPop * 0.14;
  const px = 18, py = 18, ph = 38;
  ctx.font = 'bold 11px sans-serif';
  const lw = ctx.measureText('最高').width;
  ctx.font = 'bold 17px sans-serif';
  const vw = ctx.measureText(String(best)).width;
  const pw = 15 + lw + 8 + vw + 15;
  ctx.translate(px, py + ph / 2);
  ctx.scale(s, s);
  ctx.translate(0, -ph / 2);
  rr(0, 0, pw, ph, 19);
  ctx.fillStyle = 'rgba(9, 42, 54, .55)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, .28)';
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillStyle = '#ffd66b';
  ctx.fillText('最高', 15, ph / 2 + 0.5);
  ctx.font = 'bold 17px sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(best), 15 + lw + 8, ph / 2 + 0.5);
  ctx.restore();

  drawMuteButton();
}

/* ============================================================
   单帧渲染
============================================================ */
function render() {
  ctx.setTransform(ratioX, 0, 0, ratioY, 0, 0);
  ctx.imageSmoothingEnabled = true;

  const sh = shake * 6;
  const sx = sh * Math.sin(elapsed * 97 + 1.2);
  const sy = sh * Math.cos(elapsed * 83);

  ctx.save();
  ctx.translate(sx, sy);
  drawBackground();
  for (let i = 0; i < pipes.length; i++) drawPipe(pipes[i]);
  drawGround(scroll.ground);
  drawParticles();
  drawBird();
  ctx.restore();

  drawHud();

  if (flash > 0.01) {
    ctx.fillStyle = 'rgba(255, 255, 255, ' + (flash * 0.45).toFixed(3) + ')';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  if (state === 'ready') drawStartUI();
  if (state === 'over') drawOverUI();

  drawTopBar();
}

/* ============================================================
   主循环（固定步长模拟 + 可变帧率渲染）
============================================================ */
let lastTime = now();
let accumulator = 0;

const raf = (typeof requestAnimationFrame === 'function')
  ? requestAnimationFrame
  : function (cb) { return setTimeout(function () { cb(now()); }, 16); };

function frame() {
  const t = now();
  const dt = Math.min(0.05, Math.max(0, (t - lastTime) / 1000));
  lastTime = t;
  accumulator += dt;
  let steps = 0;
  while (accumulator >= STEP && steps < 8) {
    update(STEP);
    accumulator -= STEP;
    steps++;
  }
  if (steps === 8) accumulator = 0;
  render();
  raf(frame);
}

if (typeof wx.onHide === 'function') {
  wx.onHide(function () { lastTime = now(); accumulator = 0; });
}
if (typeof wx.onShow === 'function') {
  wx.onShow(function () { lastTime = now(); accumulator = 0; });
}

/* ============================================================
   输入（触屏 / 开发者工具里的鼠标点击）
============================================================ */
function onTouchStart(e) {
  const touch = (e.changedTouches && e.changedTouches[0]) ||
                (e.touches && e.touches[0]);
  if (!touch) return;
  const vx = touch.clientX * VIEW_W / WIN_W;
  const vy = touch.clientY * VIEW_H / WIN_H;

  // 右上角静音按钮优先
  const mx = VIEW_W - 38, my = 38;
  if (Math.abs(vx - mx) <= 28 && Math.abs(vy - my) <= 28) {
    toggleSound();
    return;
  }
  primaryAction();
}
wx.onTouchStart(onTouchStart);

/* ============================================================
   转发（认证后会生效；不影响游戏本体）
============================================================ */
try {
  if (typeof wx.showShareMenu === 'function') {
    wx.showShareMenu({ withShareTicket: false });
  }
  if (typeof wx.onShareAppMessage === 'function') {
    wx.onShareAppMessage(function () {
      return {
        title: '我在《' + GAME_FULL_NAME + '》飞到 ' + best + ' 分，来挑战我！'
      };
    });
  }
} catch (err) { /* ignore */ }

/* ============================================================
   启动
============================================================ */
initSound('flap', 'audio/flap.wav');
initSound('score', 'audio/score.wav');
initSound('hit', 'audio/hit.wav');
initSound('thud', 'audio/thud.wav');

resetRound();
const bootAt = now();
raf(frame);
