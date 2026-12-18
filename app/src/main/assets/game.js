/* =====================================================================
   DECAY v0.1.0 — VyokerDEV
   FPS survival zombie: Three.js r128 di dalam host native Kotlin.
   Gerakan SMOOTH adalah prioritas: semua pergerakan memakai peredaman
   eksponensial frame-rate independent  damp = 1 - exp(-k * dt),
   bukan gerak linear kaku. Kamera hidup ala bodycam: head-bob,
   weapon sway, recoil, ADS, roll saat strafe, FOV sprint/ADS,
   landing dip, ngesot/meluncur ala Blood Strike. Model GLB dari models/, fallback
   geometri sederhana bila GLB gagal — game tidak pernah layar hitam.
   ===================================================================== */
'use strict';

/* ---------------- 1. Utilitas ---------------- */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
/** Faktor peredaman eksponensial: hasil sama di 30/60/120 fps. */
const dampF = (k, dt) => 1 - Math.exp(-k * dt);
const damp = (cur, target, k, dt) => lerp(cur, target, dampF(k, dt));
const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

/* ---------------- 2. Simpan data (AndroidBridge / localStorage) ---------------- */
const Store = {
  get(key, def) {
    try {
      if (window.AndroidBridge) {
        const v = window.AndroidBridge.load(key);
        if (v !== '' && v != null) return v;
      }
    } catch (e) { /* abaikan */ }
    try {
      const v = localStorage.getItem('decay_' + key);
      if (v != null) return v;
    } catch (e) { /* abaikan */ }
    return def;
  },
  set(key, value) {
    try { if (window.AndroidBridge) window.AndroidBridge.save(key, String(value)); } catch (e) { /* abaikan */ }
    try { localStorage.setItem('decay_' + key, String(value)); } catch (e) { /* abaikan */ }
  },
  vibrate(ms) {
    try { if (window.AndroidBridge) window.AndroidBridge.vibrate(ms); } catch (e) { /* abaikan */ }
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* abaikan */ }
  }
};

/* ---------------- 3. Audio prosedural (WebAudio, tanpa file) ---------------- */
const AudioSys = {
  ctx: null, master: null, noiseBuf: null,
  muted: Store.get('muted', '0') === '1',
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1.2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.wind();
  },
  setMuted(m) {
    this.muted = m;
    Store.set('muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.85;
  },
  noise(dur, filterType, f0, f1, gain, pan) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const flt = this.ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(f0, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(flt); flt.connect(g);
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
      g.connect(p); p.connect(this.master);
    } else g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.02);
  },
  tone(type, f0, f1, dur, gain, pan) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
      g.connect(p); p.connect(this.master);
    } else g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },
  shoot() { this.noise(0.16, 'lowpass', 5200, 420, 0.55); this.tone('triangle', 150, 48, 0.11, 0.34); },
  emptyClick() { this.noise(0.05, 'highpass', 1800, 2400, 0.14); },
  reloadStart() { this.noise(0.07, 'bandpass', 900, 500, 0.2); },
  reloadEnd() { this.noise(0.06, 'bandpass', 1400, 900, 0.24); this.tone('square', 220, 180, 0.05, 0.06); },
  hitTick(head) { this.tone('square', head ? 1900 : 1400, 1100, 0.045, 0.09); },
  zombieHit(pan) { this.noise(0.12, 'lowpass', 700, 180, 0.22, pan); },
  zombieDie(pan) { this.tone('sawtooth', 130, 38, 0.55, 0.16, pan); this.noise(0.3, 'lowpass', 500, 120, 0.14, pan); },
  groan(dist, pan) {
    const g = clamp(0.2 * (1 - dist / 34), 0, 0.2);
    if (g <= 0.004 || !this.ctx) return;
    const base = rand(62, 105);
    this.tone('sawtooth', base, base * rand(0.72, 0.9), rand(0.7, 1.2), g, pan);
    this.noise(0.8, 'lowpass', 320, 140, g * 0.5, pan);
  },
  hurt() { this.tone('sawtooth', 190, 80, 0.22, 0.22); this.noise(0.18, 'lowpass', 900, 220, 0.2); },
  pickup() { this.tone('sine', 660, 990, 0.14, 0.14); },
  jump() { this.noise(0.12, 'bandpass', 500, 900, 0.05); },
  slide() { this.noise(0.68, 'bandpass', 1400, 320, 0.20); this.noise(0.5, 'lowpass', 700, 160, 0.12); },
  inspectTap() { this.noise(0.05, 'bandpass', 1100, 700, 0.16); },
  inspectSlide() { this.noise(0.16, 'bandpass', 2400, 1200, 0.10); },
  land() { this.noise(0.14, 'lowpass', 420, 110, 0.18); },
  waveHorn() { this.tone('sawtooth', 98, 98, 0.9, 0.14); this.tone('sawtooth', 147, 147, 0.9, 0.09); },
  wind() {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass'; flt.frequency.value = 380;
    const g = this.ctx.createGain(); g.gain.value = 0.045;
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoGain = this.ctx.createGain(); lfoGain.gain.value = 0.025;
    lfo.connect(lfoGain); lfoGain.connect(g.gain);
    src.connect(flt); flt.connect(g); g.connect(this.master);
    src.start(); lfo.start();
  }
};

/* ---------------- 4. Keadaan game ---------------- */
const ARENA = 42;               // setengah ukuran arena (84 x 84 m)
const EYE = 1.62;               // tinggi mata
const G = {
  state: 'loading',             // loading | menu | playing | paused | over
  time: 0,
  wave: 0, score: 0, kills: 0,
  high: parseInt(Store.get('highscore', '0'), 10) || 0,
  toSpawn: 0, spawnTimer: 0, betweenTimer: 0,
  zombies: [], drops: [], tracers: [], puffs: [], bullets: [], casings: [],
  shake: 0, hitmarkTimer: 0, bannerTimer: 0, hintTimer: 0
};
const P = {                     // pemain
  pos: new THREE.Vector3(0, 0, 26),
  vel: new THREE.Vector3(),
  vy: 0, grounded: true,
  yaw: 0, pitch: 0, tYaw: 0, tPitch: 0,   // t* = target (di-lerp halus)
  roll: 0, fov: 72,
  hp: 100, lastHurtAt: -99,
  bobPhase: 0, bobAmp: 0, landDip: 0, landVel: 0,
  ads: 0, adsOn: false, sprinting: false,
  slideT: 0, slideCd: 0, slideAmt: 0, slideDirX: 0, slideDirZ: -1, slideDustT: 0
};
const W = {                     // senjata
  mag: 30, magSize: 30, reserve: 120,
  firing: false, cooldown: 0, reloading: 0, inspectT: 0, inspectStage: 0,
  recoil: 0, recoilVel: 0, swayX: 0, swayY: 0, spreadHeat: 0
};
const Input = {
  joyId: null, joyX: 0, joyY: 0, joyMag: 0,
  lookId: null, lookLastX: 0, lookLastY: 0,
  keys: {}, sprintBtn: false, jumpHeld: false, slideQueueT: 0
};

/* ---------------- 5. Three.js: renderer, scene, kamera ---------------- */
let renderer, scene, camera, clock;
let sunLight, muzzleLight, muzzleFlash, dustPoints;
const colliders = [];           // AABB {minX,maxX,minZ,maxZ}
const occluders = [];           // mesh yang menghalangi tembakan
const raycaster = new THREE.Raycaster();
raycaster.far = 140;

function initThree() {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // Cap pixelRatio 1.5: tajam di HP, tapi GPU Helio G99 tidak kewalahan.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  $('game').appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1c130d);
  scene.fog = new THREE.Fog(0x241811, 16, 82);

  camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 260);
  camera.rotation.order = 'YXZ';
  scene.add(camera); // viewmodel senapan menempel ke kamera

  clock = new THREE.Clock();
  window.addEventListener('resize', onResize);
}
function onResize() {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

/* ---------------- 6. Tekstur prosedural (canvas) ---------------- */
function canvasTex(w, h, draw, repeatX, repeatY) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.encoding = THREE.sRGBEncoding;
  if (repeatX) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY || repeatX);
  }
  t.anisotropy = 4;
  return t;
}
function noiseFill(ctx, w, h, base, flecks, n, sMax) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = flecks[(Math.random() * flecks.length) | 0];
    ctx.globalAlpha = rand(0.12, 0.5);
    const s = rand(1, sMax);
    ctx.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
  ctx.globalAlpha = 1;
}
const TEX = {};
function makeTextures() {
  TEX.ground = canvasTex(256, 256, (ctx, w, h) =>
    noiseFill(ctx, w, h, '#2c2115', ['#3a2c1b', '#211809', '#453520', '#33291a'], 2600, 5), 26, 26);
  TEX.road = canvasTex(256, 256, (ctx, w, h) => {
    noiseFill(ctx, w, h, '#24211f', ['#2e2a27', '#1a1715', '#38332e'], 2200, 4);
    ctx.fillStyle = 'rgba(216,190,140,0.75)';
    ctx.fillRect(6, 0, 5, h); ctx.fillRect(w - 11, 0, 5, h);       // garis tepi
    ctx.fillStyle = 'rgba(232,200,122,0.9)';
    ctx.fillRect(w / 2 - 4, 18, 8, 92);                              // marka tengah putus-putus
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 0; i < 7; i++) ctx.fillRect(Math.random() * w, Math.random() * h, rand(14, 60), rand(3, 9));
  }, 1, 9);
  TEX.sidewalk = canvasTex(128, 128, (ctx, w, h) => {
    noiseFill(ctx, w, h, '#4a4038', ['#574b40', '#3c332b', '#61544a'], 1200, 4);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, w, h);
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  }, 2, 30);
  TEX.buildings = [0, 1, 2].map((v) => canvasTex(256, 384, (ctx, w, h) => {
    const bases = ['#3a2c22', '#33291f', '#2e2620'];
    noiseFill(ctx, w, h, bases[v], ['#463626', '#281d13', '#50402c'], 1500, 7);
    const cols = 5, rows = 9, cw = w / cols, ch = h / rows;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const lit = Math.random() < 0.16;
      ctx.fillStyle = lit ? (Math.random() < 0.7 ? '#c9963c' : '#e8c87a') : '#14100c';
      ctx.globalAlpha = lit ? rand(0.55, 0.95) : 1;
      ctx.fillRect(x * cw + 9, y * ch + 8, cw - 18, ch - 16);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2;
      ctx.strokeRect(x * cw + 9, y * ch + 8, cw - 18, ch - 16);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(0, h - 26, w, 26);
  }));
  TEX.barricade = canvasTex(128, 64, (ctx, w, h) => {
    ctx.fillStyle = '#5a5148'; ctx.fillRect(0, 0, w, h);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, 20); ctx.clip();
    for (let x = -20; x < w + 20; x += 28) {
      ctx.fillStyle = '#a33327';
      ctx.beginPath();
      ctx.moveTo(x, 20); ctx.lineTo(x + 14, 0); ctx.lineTo(x + 28, 0); ctx.lineTo(x + 14, 20);
      ctx.fill();
    }
    ctx.restore();
    noiseFill(ctx, w, h, 'rgba(0,0,0,0)', ['#453c33', '#6b6055'], 500, 4);
  }, 3, 1);
  TEX.flash = canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,246,214,1)');
    g.addColorStop(0.25, 'rgba(255,190,90,0.95)');
    g.addColorStop(0.6, 'rgba(230,110,40,0.45)');
    g.addColorStop(1, 'rgba(200,60,20,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,230,170,0.85)';
    for (let i = 0; i < 4; i++) {
      ctx.save(); ctx.translate(64, 64); ctx.rotate(i * Math.PI / 2 + 0.4);
      ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(62, 0); ctx.lineTo(0, 5); ctx.fill();
      ctx.restore();
    }
  });
  TEX.puff = canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  });
  TEX.sky = canvasTex(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0d0f1c');
    g.addColorStop(0.45, '#241a20');
    g.addColorStop(0.72, '#4a2a1c');
    g.addColorStop(0.9, '#6e3d20');
    g.addColorStop(1, '#3a2415');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}

/* ---------------- 7. Dunia: kota mati berkabut ---------------- */
function addCollider(cx, cz, hx, hz) {
  colliders.push({ minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz });
}
function box(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  (parent || scene).add(m);
  return m;
}

function buildWorld() {
  // Langit gradien + bulan + bintang redup
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(220, 20, 14),
    new THREE.MeshBasicMaterial({ map: TEX.sky, side: THREE.BackSide, fog: false })
  );
  scene.add(sky);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({
    map: TEX.puff, color: 0xf2e6c8, fog: false, depthWrite: false
  }));
  moon.position.set(-90, 95, -150); moon.scale.set(26, 26, 1);
  scene.add(moon);
  const starGeo = new THREE.BufferGeometry();
  const starPos = [];
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * TAU, e = rand(0.25, 1.35), r = 205;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xcfd4e8, size: 1.5, sizeAttenuation: false, fog: false,
    transparent: true, opacity: 0.65
  })));

  // Cahaya: hemisphere senja + matahari rendah (satu-satunya shadow)
  scene.add(new THREE.HemisphereLight(0x5a4a5e, 0x2a1c10, 0.75));
  sunLight = new THREE.DirectionalLight(0xe08a4e, 1.05);
  sunLight.position.set(-38, 42, -55);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.left = -52; sunLight.shadow.camera.right = 52;
  sunLight.shadow.camera.top = 52; sunLight.shadow.camera.bottom = -52;
  sunLight.shadow.camera.near = 5; sunLight.shadow.camera.far = 170;
  sunLight.shadow.bias = -0.0006;
  scene.add(sunLight); scene.add(sunLight.target);

  // Tanah, jalan aspal bermarka, trotoar
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshLambertMaterial({ map: TEX.ground })
  );
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  scene.add(ground);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(14, ARENA * 2 + 26),
    new THREE.MeshLambertMaterial({ map: TEX.road })
  );
  road.rotation.x = -Math.PI / 2; road.position.y = 0.02; road.receiveShadow = true;
  scene.add(road);
  const roadCross = road.clone();
  roadCross.rotation.z = Math.PI / 2; roadCross.position.y = 0.015;
  scene.add(roadCross);
  [-8.6, 8.6].forEach((x) => {
    const sw = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, ARENA * 2 + 10),
      new THREE.MeshLambertMaterial({ map: TEX.sidewalk })
    );
    sw.rotation.x = -Math.PI / 2; sw.position.set(x, 0.045, 0);
    sw.receiveShadow = true;
    scene.add(sw);
  });

  // Deretan bangunan kotak berjendela (sebagian menyala redup)
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x241a12 });
  function building(x, z, w, d, h, texIdx) {
    const side = new THREE.MeshLambertMaterial({ map: TEX.buildings[texIdx % 3] });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      [side, side, roofMat, roofMat, side, side]);
    m.position.set(x, h / 2, z);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m); occluders.push(m);
    addCollider(x, z, w / 2, d / 2);
    // atap: kotak AC / tangki air kecil
    if (Math.random() < 0.7) {
      box(rand(1.2, 2.4), rand(0.7, 1.3), rand(1.2, 2.4),
        new THREE.MeshLambertMaterial({ color: 0x3d332a }),
        x + rand(-w / 4, w / 4), h + 0.5, z + rand(-d / 4, d / 4));
    }
  }
  let seed = 7;
  const srand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let sideSign = -1; sideSign <= 1; sideSign += 2) {
    let z = -ARENA - 4;
    while (z < ARENA + 2) {
      const d = 11 + srand() * 7, h = 13 + srand() * 17, w = 10 + srand() * 5;
      building(sideSign * (17.5 + w / 2), z + d / 2, w, d, h, (srand() * 3) | 0);
      z += d + 1.6;
    }
    let x = -ARENA - 4;
    while (x < ARENA + 2) {
      const w = 11 + srand() * 7, h = 12 + srand() * 16, d = 10 + srand() * 5;
      if (Math.abs(x + w / 2) > 11) { // sisakan celah jalan di ujung
        building(x + w / 2, sideSign * (17.5 + d / 2), w, d, h, (srand() * 3) | 0);
      }
      x += w + 1.6;
    }
  }
  // Bangunan latar jauh (siluet dalam kabut, tanpa collider)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + rand(-0.1, 0.1), r = rand(78, 105);
    const h = rand(22, 44);
    const m = new THREE.Mesh(new THREE.BoxGeometry(rand(14, 24), h, rand(14, 24)),
      new THREE.MeshLambertMaterial({ map: TEX.buildings[i % 3] }));
    m.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
    scene.add(m);
  }

  // Lampu jalan: 6 tiang, maks 4 point light (hemat GPU)
  const poleMat = new THREE.MeshLambertMaterial({ color: 0x2e2a26 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffc978 });
  const lampSpots = [[-8, -30], [8, -18], [-8, -6], [8, 6], [-8, 18], [8, 30]];
  lampSpots.forEach((s, i) => {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 5.4, 7), poleMat);
    pole.position.y = 2.7; pole.castShadow = true; g.add(pole);
    const dir = s[0] < 0 ? 1 : -1;
    const arm = box(1.5, 0.09, 0.09, poleMat, dir * 0.7, 5.35, 0, g);
    arm.castShadow = false;
    const head = box(0.55, 0.14, 0.3, lampMat, dir * 1.35, 5.28, 0, g);
    head.castShadow = false;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TEX.puff, color: 0xffb45e, transparent: true, opacity: 0.5, depthWrite: false
    }));
    glow.position.set(dir * 1.35, 5.28, 0); glow.scale.set(2.6, 2.6, 1);
    g.add(glow);
    if (i % 2 === 0 || i === 3) { // total 4 point light
      const pl = new THREE.PointLight(0xffa54e, 0.85, 19, 1.6);
      pl.position.set(dir * 1.35, 5.1, 0);
      g.add(pl);
    }
    g.position.set(s[0], 0, s[1]);
    scene.add(g);
    addCollider(s[0], s[1], 0.22, 0.22);
  });

  // Barikade beton batas arena
  const barMat = new THREE.MeshLambertMaterial({ map: TEX.barricade });
  const segLen = 6;
  for (let i = -ARENA; i < ARENA; i += segLen) {
    [[i + segLen / 2, -ARENA - 0.6, 0], [i + segLen / 2, ARENA + 0.6, 0],
     [-ARENA - 0.6, i + segLen / 2, Math.PI / 2], [ARENA + 0.6, i + segLen / 2, Math.PI / 2]
    ].forEach((b) => {
      const m = box(segLen - 0.15, 1.05, 0.55, barMat, b[0], 0.52, b[1]);
      m.rotation.y = b[2];
      occluders.push(m);
    });
  }

  // Debu/abu melayang ringan
  const dustGeo = new THREE.BufferGeometry();
  const dp = [];
  for (let i = 0; i < 320; i++) {
    dp.push(rand(-ARENA, ARENA), rand(0.2, 7), rand(-ARENA, ARENA));
  }
  dustGeo.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
  dustPoints = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    map: TEX.puff, color: 0xd8b98a, size: 0.14, transparent: true,
    opacity: 0.4, depthWrite: false
  }));
  scene.add(dustPoints);
}

/** Dorong posisi keluar dari semua AABB (collision lingkaran vs AABB). */
function collide(pos, radius) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const nx = clamp(pos.x, c.minX, c.maxX);
    const nz = clamp(pos.z, c.minZ, c.maxZ);
    let dx = pos.x - nx, dz = pos.z - nz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (d2 > 0.000001) {
      const d = Math.sqrt(d2);
      pos.x = nx + (dx / d) * radius;
      pos.z = nz + (dz / d) * radius;
    } else {
      // Titik di dalam kotak: dorong keluar lewat sisi terdekat
      const left = pos.x - c.minX, right = c.maxX - pos.x;
      const top = pos.z - c.minZ, bottom = c.maxZ - pos.z;
      const m = Math.min(left, right, top, bottom);
      if (m === left) pos.x = c.minX - radius;
      else if (m === right) pos.x = c.maxX + radius;
      else if (m === top) pos.z = c.minZ - radius;
      else pos.z = c.maxZ + radius;
    }
  }
  pos.x = clamp(pos.x, -ARENA + 0.5, ARENA - 0.5);
  pos.z = clamp(pos.z, -ARENA + 0.5, ARENA - 0.5);
}

/* ---------------- 8. Model GLB + fallback geometri ----------------
   Model dibuat di Blender, ditaruh di assets/models/. Kode memuatnya
   dengan GLTFLoader; bila gagal/timeout, dipakai fallback kotak dengan
   nama bagian yang sama persis supaya animasi & headshot tetap jalan. */
const MODELS = {};   // nama -> Object3D hasil GLB, atau null (fallback)
const MODEL_FILES = {
  zombie: 'models/zombie.glb',
  senapan: 'models/senapan.glb',
  peti: 'models/peti.glb',
  tong: 'models/tong.glb',
  pohon: 'models/pohon-mati.glb',
  mobil: 'models/mobil-rongsok.glb'
};
function loadModel(name, url) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (obj) => { if (!done) { done = true; resolve(obj); } };
    setTimeout(() => finish(null), 7000); // timeout: jangan gantung di loading
    try {
      if (!THREE.GLTFLoader) { finish(null); return; }
      new THREE.GLTFLoader().load(url,
        (gltf) => finish(gltf.scene),
        undefined,
        () => finish(null));
    } catch (e) { finish(null); }
  });
}
async function loadAllModels(onProgress) {
  const names = Object.keys(MODEL_FILES);
  let loaded = 0;
  await Promise.all(names.map(async (name) => {
    MODELS[name] = await loadModel(name, MODEL_FILES[name]);
    loaded++;
    if (onProgress) onProgress(loaded / names.length, name, !!MODELS[name]);
  }));
}
/** Skala model agar tinggi bbox = targetH, alasnya duduk di y=0. */
function normalizeHeight(obj, targetH) {
  const bb = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3(); bb.getSize(size);
  const s = targetH / Math.max(0.0001, size.y);
  obj.scale.setScalar(s);
  const bb2 = new THREE.Box3().setFromObject(obj);
  obj.position.y -= bb2.min.y;
  return obj;
}
/** Skala model agar dimensi terpanjang = targetLen, alas di y=0, pusat XZ di 0. */
function normalizeLength(obj, targetLen) {
  const bb = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3(); bb.getSize(size);
  const s = targetLen / Math.max(0.0001, size.x, size.y, size.z);
  obj.scale.setScalar(s);
  const bb2 = new THREE.Box3().setFromObject(obj);
  const center = new THREE.Vector3(); bb2.getCenter(center);
  obj.position.x -= center.x;
  obj.position.z -= center.z;
  obj.position.y -= bb2.min.y;
  return obj;
}
function shadowify(obj) {
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
}

/* ----- Fallback prop (kotak sederhana, ukuran sama dengan target GLB) ----- */
function fallbackProp(name) {
  const g = new THREE.Group();
  if (name === 'peti') {
    const wood = new THREE.MeshLambertMaterial({ color: 0x6e4f2a });
    const dark = new THREE.MeshLambertMaterial({ color: 0x4c3519 });
    box(1, 1, 1, wood, 0, 0.5, 0, g);
    box(1.06, 0.14, 1.06, dark, 0, 0.93, 0, g);
    box(1.06, 0.14, 1.06, dark, 0, 0.1, 0, g);
    box(0.16, 1.02, 1.06, dark, 0, 0.5, 0, g);
  } else if (name === 'tong') {
    const metal = new THREE.MeshLambertMaterial({ color: 0x5e3b26 });
    const band = new THREE.MeshLambertMaterial({ color: 0x33241a });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.05, 14), metal);
    body.position.y = 0.525; body.castShadow = true; g.add(body);
    [0.18, 0.55, 0.9].forEach((y) => {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.365, 0.365, 0.07, 14), band);
      ring.position.y = y; g.add(ring);
    });
  } else if (name === 'pohon') {
    const bark = new THREE.MeshLambertMaterial({ color: 0x2e2015 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.24, 3.4, 7), bark);
    trunk.position.y = 1.7; trunk.castShadow = true; g.add(trunk);
    for (let i = 0; i < 6; i++) {
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.06, rand(1.1, 1.9), 5), bark);
      const a = (i / 6) * TAU;
      br.position.set(Math.cos(a) * 0.55, rand(2.6, 3.6), Math.sin(a) * 0.55);
      br.rotation.z = Math.cos(a) * rand(0.7, 1.1);
      br.rotation.x = -Math.sin(a) * rand(0.7, 1.1);
      br.castShadow = true; g.add(br);
    }
  } else if (name === 'mobil') {
    const paint = new THREE.MeshLambertMaterial({ color: 0x5e2a22 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x1c1a18 });
    const glass = new THREE.MeshLambertMaterial({ color: 0x2c3844 });
    box(1.8, 0.62, 4.3, paint, 0, 0.62, 0, g);
    box(1.62, 0.55, 2.1, glass, 0, 1.18, -0.15, g);
    box(1.7, 0.1, 2.2, paint, 0, 1.5, -0.15, g);
    [[-0.82, 1.45], [0.82, 1.45], [-0.82, -1.45], [0.82, -1.45]].forEach((p) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12), dark);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(p[0], 0.36, p[1]);
      wheel.castShadow = true; g.add(wheel);
    });
    box(1.84, 0.22, 0.3, dark, 0, 0.42, 2.2, g);
    box(1.84, 0.22, 0.3, dark, 0, 0.42, -2.2, g);
  }
  shadowify(g);
  return g;
}

/* ----- Penempatan prop di arena ----- */
const PROP_SPOTS = [
  // [nama, x, z, rotY]
  ['mobil', -3.4, -24, 0.22], ['mobil', 3.8, -9, -0.14], ['mobil', -4.2, 8, 0.5],
  ['mobil', 4.5, 21, 2.95], ['mobil', -18, -3.5, Math.PI / 2 + 0.18],
  ['mobil', 19, 4.2, Math.PI / 2 - 0.3], ['mobil', 2.5, -36, 0.08],
  ['peti', -6.2, -16, 0.4], ['peti', -5.3, -15.1, -0.2], ['peti', 6.4, -2, 0.9],
  ['peti', -6.6, 14, 0.15], ['peti', 6.1, 15.2, -0.5], ['peti', -13, -13, 0.7],
  ['peti', 13.5, 12, 0.2], ['peti', -12, 24, -0.35], ['peti', 12.5, -25, 0.55],
  ['peti', -24, 10, 0.3], ['peti', 25, -14, -0.6], ['peti', 0.8, 33, 0.45],
  ['tong', 6.8, -16.5, 0], ['tong', 7.5, -15.7, 0], ['tong', -7.1, -1, 0],
  ['tong', 6.9, 9, 0], ['tong', -6.9, 27, 0], ['tong', 14, -6, 0],
  ['tong', -14.5, 5, 0], ['tong', 22, 18, 0], ['tong', -22, -20, 0],
  ['tong', 30, 2, 0], ['tong', -30, -8, 0],
  ['pohon', -11, -30, 0.7], ['pohon', 11.5, -20, 2.1], ['pohon', -11.5, 2, 4.0],
  ['pohon', 11, 27, 1.2], ['pohon', -26, 26, 3.3], ['pohon', 27, -27, 5.1],
  ['pohon', -33, 14, 2.6], ['pohon', 33, 20, 0.4]
];
const PROP_SIZE = { // target normalisasi + setengah ukuran collider
  peti: { h: 1.0, hx: 0.55, hz: 0.55 },
  tong: { h: 1.08, hx: 0.42, hz: 0.42 },
  pohon: { h: 4.6, hx: 0.36, hz: 0.36 },
  mobil: { len: 4.35, hx: 0.98, hz: 2.15 }
};
function placeProps() {
  PROP_SPOTS.forEach((spot) => {
    const name = spot[0], x = spot[1], z = spot[2], rot = spot[3];
    const spec = PROP_SIZE[name];
    let obj;
    if (MODELS[name]) {
      obj = MODELS[name].clone(true);
      if (spec.len) normalizeLength(obj, spec.len);
      else normalizeHeight(obj, spec.h);
      shadowify(obj);
    } else {
      obj = fallbackProp(name);
    }
    const holder = new THREE.Group();
    holder.add(obj);
    holder.position.set(x, 0, z);
    holder.rotation.y = rot;
    scene.add(holder);
    occluders.push(holder);
    const cos = Math.abs(Math.cos(rot)), sin = Math.abs(Math.sin(rot));
    addCollider(x, z, cos * spec.hx + sin * spec.hz, sin * spec.hx + cos * spec.hz);
  });
  // Tumpukan peti ekstra di beberapa titik (variasi ketinggian)
  [[-6.2, -16], [6.4, -2], [-13, -13]].forEach((p) => {
    let obj;
    if (MODELS.peti) {
      obj = MODELS.peti.clone(true);
      normalizeHeight(obj, 1.0); shadowify(obj);
    } else obj = fallbackProp('peti');
    obj.position.set(p[0] + 0.15, 1.0, p[1] - 0.1);
    obj.rotation.y = rand(-0.4, 0.4);
    scene.add(obj); occluders.push(obj);
  });
}

/* ---------------- 9. Senapan viewmodel ---------------- */
let gunGroup, gunInner, gunHands = {}, gunParts = {};
function fallbackGun() {
  const g = new THREE.Group();
  const body = new THREE.MeshLambertMaterial({ color: 0x2c2c30 });
  const grip = new THREE.MeshLambertMaterial({ color: 0x4a3520 });
  const metal = new THREE.MeshLambertMaterial({ color: 0x17181c });
  box(0.055, 0.09, 0.52, body, 0, 0, -0.08, g);          // receiver
  box(0.045, 0.06, 0.3, grip, 0, -0.015, -0.42, g);      // handguard kayu
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 8), metal);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.02, -0.68); g.add(barrel);
  box(0.03, 0.05, 0.05, metal, 0, 0.07, -0.78, g);       // bidik depan
  box(0.05, 0.11, 0.06, grip, 0, -0.1, 0.02, g);         // magasin
  const handle = box(0.045, 0.13, 0.06, grip, 0, -0.1, 0.17, g);
  handle.rotation.x = 0.35;
  const stock = box(0.05, 0.1, 0.24, grip, 0, -0.03, 0.3, g);
  stock.rotation.x = 0.12;
  box(0.04, 0.05, 0.16, metal, 0, 0.07, 0.02, g);        // rel atas / bidik belakang
  const glove = new THREE.MeshLambertMaterial({ color: 0x3a3f35 });
  const td = box(0.07, 0.08, 0.11, glove, 0, -0.075, -0.42, g); td.name = 'TanganDepan';
  const tb = box(0.07, 0.1, 0.09, glove, 0, -0.11, 0.17, g); tb.name = 'TanganBelakang';
  return g;
}
function buildGun() {
  gunGroup = new THREE.Group();
  gunInner = new THREE.Group();
  gunGroup.add(gunInner);
  let model;
  if (MODELS.senapan) {
    model = MODELS.senapan.clone(true);
    // Orientasi: konvensi viewmodel FPS — laras menghadap -Z (menjauh dari
    // kamera), popor di +Z. Model senapan.glb sudah begitu (Laras/MuzzleBrake
    // di z negatif, Popor di z positif), jadi sumbu Z terpanjang TIDAK
    // diputar. Hanya bila model memanjang di X, putar 90 derajat.
    const bb = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3(); bb.getSize(size);
    if (size.x >= size.z && size.x >= size.y) model.rotation.y = Math.PI / 2;
    normalizeLength(model, 0.92);
    // normalizeLength menaruh alas di y=0; pusatkan vertikal untuk viewmodel
    const bb2 = new THREE.Box3().setFromObject(model);
    model.position.y -= (bb2.min.y + bb2.max.y) / 2;
    model.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  } else {
    model = fallbackGun();
  }
  gunInner.add(model);
  gunHands = {}; gunParts = {};
  model.traverse((o) => {
    if (o.name === 'TanganDepan' || o.name === 'TanganBelakang') {
      gunHands[o.name] = { obj: o, pos: o.position.clone(), rot: o.rotation.clone() };
    }
    if (o.name === 'Kokang' || o.name === 'Magazen') {
      gunParts[o.name] = { obj: o, pos: o.position.clone() };
    }
  });
  // Muzzle flash + cahaya sesaat di ujung laras. Model GLB dinormalisasi
  // panjang 0,92 dan dipusatkan, jadi ujung laras di z sekitar -0,46;
  // senapan fallback larasnya sampai z -0,83.
  const muzzleZ = MODELS.senapan ? -0.5 : -0.86;
  muzzleFlash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: TEX.flash, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  muzzleFlash.position.set(0, 0.03, muzzleZ);
  muzzleFlash.scale.set(0.34, 0.34, 1);
  muzzleFlash.visible = false;
  gunInner.add(muzzleFlash);
  muzzleLight = new THREE.PointLight(0xffa54e, 0, 11, 1.8);
  muzzleLight.position.set(0, 0.05, muzzleZ - 0.05);
  gunInner.add(muzzleLight);
  gunGroup.position.set(0.27, -0.25, -0.55);
  camera.add(gunGroup);
}

/* ---------------- 10. Zombie: pabrik + fallback ---------------- */
const PART_NAMES = ['Kepala', 'Badan', 'LenganKiri', 'LenganKanan', 'KakiKiri', 'KakiKanan'];
function fallbackZombie() {
  const g = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0x7e8f66 });
  const shirt = new THREE.MeshLambertMaterial({ color: 0x4c3a2a });
  const pants = new THREE.MeshLambertMaterial({ color: 0x33302c });
  const dark = new THREE.MeshLambertMaterial({ color: 0x1c1712 });
  const eye = new THREE.MeshBasicMaterial({ color: 0xc62828 });

  const badan = new THREE.Group(); badan.name = 'Badan'; badan.position.y = 0.92;
  box(0.56, 0.72, 0.3, shirt, 0, 0.3, 0, badan);
  box(0.5, 0.16, 0.28, dark, 0, -0.05, 0, badan);
  g.add(badan);

  const kepala = new THREE.Group(); kepala.name = 'Kepala'; kepala.position.y = 1.62;
  box(0.34, 0.38, 0.34, skin, 0, 0.17, 0, kepala);
  box(0.36, 0.1, 0.36, dark, 0, 0.4, 0, kepala); // rambut acak
  box(0.06, 0.05, 0.02, eye, -0.09, 0.2, 0.18, kepala);
  box(0.06, 0.05, 0.02, eye, 0.09, 0.2, 0.18, kepala);
  box(0.16, 0.05, 0.02, dark, 0, 0.04, 0.18, kepala); // mulut
  g.add(kepala);

  function arm(side) {
    const a = new THREE.Group();
    a.name = side < 0 ? 'LenganKiri' : 'LenganKanan';
    a.position.set(side * 0.36, 1.5, 0);
    box(0.17, 0.42, 0.19, shirt, 0, -0.18, 0, a);
    box(0.14, 0.4, 0.15, skin, 0, -0.55, 0, a);
    box(0.15, 0.14, 0.17, skin, 0, -0.8, 0.02, a);
    g.add(a);
    return a;
  }
  function leg(side) {
    const l = new THREE.Group();
    l.name = side < 0 ? 'KakiKiri' : 'KakiKanan';
    l.position.set(side * 0.16, 0.88, 0);
    box(0.2, 0.5, 0.22, pants, 0, -0.25, 0, l);
    box(0.17, 0.42, 0.19, pants, 0, -0.68, 0, l);
    box(0.18, 0.09, 0.3, dark, 0, -0.85, 0.05, l);
    g.add(l);
    return l;
  }
  arm(-1); arm(1); leg(-1); leg(1);
  shadowify(g);
  return g;
}
/** Cari bagian bernama (toleran sufiks .001 dsb. dari ekspor Blender). */
function findPart(root, name) {
  let found = null;
  root.traverse((o) => {
    if (!found && o.name && (o.name === name || o.name.indexOf(name + '.') === 0)) found = o;
  });
  return found;
}
let zombieSeq = 0;
function spawnZombie(hp, speed) {
  let model;
  if (MODELS.zombie) {
    model = MODELS.zombie.clone(true);
    normalizeHeight(model, rand(1.72, 1.88));
    shadowify(model);
    // Material diklon per zombie supaya kilatan kena tembak tidak menular
    model.traverse((o) => {
      if (o.isMesh && o.material) {
        o.material = Array.isArray(o.material)
          ? o.material.map((m) => m.clone()) : o.material.clone();
      }
    });
  } else {
    model = fallbackZombie();
    const s = rand(0.95, 1.05);
    model.scale.setScalar(s);
  }
  const group = new THREE.Group();
  group.add(model);
  scene.add(group);

  // Titik spawn: tepi arena, sejauh mungkin dari pemain
  let sx = 0, sz = -ARENA + 3, best = -1;
  for (let i = 0; i < 10; i++) {
    const edge = (Math.random() * 4) | 0;
    const t = rand(-ARENA + 4, ARENA - 4);
    const cand = [
      [t, -ARENA + 3], [t, ARENA - 3], [-ARENA + 3, t], [ARENA - 3, t]
    ][edge];
    const d = Math.hypot(cand[0] - P.pos.x, cand[1] - P.pos.z);
    if (d > best) { best = d; sx = cand[0]; sz = cand[1]; }
    if (d > 26) break;
  }
  group.position.set(sx, 0, sz);

  const parts = {};
  PART_NAMES.forEach((n) => { parts[n] = findPart(model, n); });
  // WAJIB: segarkan matrixWorld dulu. Tanpa ini bbox bagian dihitung di
  // origin dunia sedangkan posisi part di titik spawn, sehingga deteksi
  // pose lengan di bawah salah total.
  group.updateMatrixWorld(true);
  // Deteksi pose lengan: menggantung (-Y), terangkat ke depan (+Z), atau T-pose.
  // Animasi prosedural menyesuaikan supaya lengan selalu terangkat ke depan.
  const armMode = {};
  ['LenganKiri', 'LenganKanan'].forEach((n) => {
    const part = parts[n];
    if (!part) { armMode[n] = 'none'; return; }
    const bb = new THREE.Box3().setFromObject(part);
    const center = new THREE.Vector3(); bb.getCenter(center);
    const origin = new THREE.Vector3(); part.getWorldPosition(origin);
    const off = center.sub(origin);
    if (off.z > 0.22 && off.z > Math.abs(off.y)) armMode[n] = 'forward';
    else if (Math.abs(off.x) > 0.22 && Math.abs(off.x) > Math.abs(off.y)) armMode[n] = 'tpose';
    else armMode[n] = 'hanging';
  });
  const baseRot = {};
  PART_NAMES.forEach((n) => {
    if (parts[n]) baseRot[n] = parts[n].rotation.clone();
  });

  // Bar HP di atas kepala (dua plane, selalu menghadap kamera)
  const hpGroup = new THREE.Group();
  const hpBg = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.13),
    new THREE.MeshBasicMaterial({ color: 0x140c08, transparent: true, opacity: 0.75, depthWrite: false }));
  const fgGeo = new THREE.PlaneGeometry(0.86, 0.085);
  fgGeo.translate(0.43, 0, 0); // tumbuh dari tepi kiri
  const hpFg = new THREE.Mesh(fgGeo,
    new THREE.MeshBasicMaterial({ color: 0x8fbf4d, transparent: true, opacity: 0.95, depthWrite: false }));
  hpFg.position.set(-0.43, 0, 0.01);
  hpGroup.add(hpBg); hpGroup.add(hpFg);
  hpGroup.position.y = 2.12;
  hpGroup.renderOrder = 20;
  group.add(hpGroup);

  const z = {
    id: ++zombieSeq, group, model, parts, baseRot, armMode, hpGroup, hpFg,
    hp, maxHp: hp, speed,
    phase: rand(0, TAU), attackCd: rand(0.2, 0.7), attackAnim: 0,
    flash: 0, stagger: 0, dead: false, deathT: 0,
    groanTimer: rand(1, 6), knockX: 0, knockZ: 0,
    mats: []
  };
  model.traverse((o) => {
    if (o.isMesh) {
      o.userData.zombie = z;
      // Nama bagian dari leluhur terdekat yang dikenal (untuk headshot)
      let node = o, partName = '';
      while (node) {
        if (PART_NAMES.indexOf(node.name) >= 0) { partName = node.name; break; }
        const base = PART_NAMES.find((n) => node.name && node.name.indexOf(n + '.') === 0);
        if (base) { partName = base; break; }
        node = node.parent;
      }
      o.userData.part = partName;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => { if (m && m.emissive) z.mats.push(m); });
    }
  });
  G.zombies.push(z);
  return z;
}

/* ---------------- 11. Gelombang & skor ---------------- */
function showBanner(text, dur) {
  const b = $('banner');
  b.textContent = text;
  b.style.opacity = '1';
  G.bannerTimer = dur || 2.4;
}
function showHint(text, dur) {
  const h = $('hint');
  h.textContent = text;
  h.style.opacity = '1';
  G.hintTimer = dur || 2;
}
function addScore(n) { G.score += n; }
function startWave(n) {
  G.wave = n;
  G.toSpawn = 5 + n * 3;
  G.spawnTimer = 0.4;
  showBanner('GELOMBANG ' + n, 2.6);
  AudioSys.waveHorn();
  if (n > 1) {
    W.reserve += 60;
    showHint('Amunisi tambahan +60', 2.4);
  }
  updateHUD();
}
function waveZombieStats() {
  return {
    hp: 60 + (G.wave - 1) * 26,
    speed: rand(1.45, 1.95) + Math.min(0.85, (G.wave - 1) * 0.09)
  };
}
function aliveZombies() {
  let n = 0;
  G.zombies.forEach((z) => { if (!z.dead) n++; });
  return n;
}

/* ---------------- 12. Drop amunisi / P3K ---------------- */
function spawnDrop(x, z) {
  const roll = Math.random();
  let type = null;
  if (roll < 0.2) type = 'ammo';
  else if (roll < 0.32) type = 'medkit';
  if (!type) return;
  const g = new THREE.Group();
  if (type === 'ammo') {
    const boxMat = new THREE.MeshLambertMaterial({ color: 0x4c5a2e, emissive: 0x1c2408 });
    box(0.42, 0.24, 0.3, boxMat, 0, 0, 0, g);
    box(0.44, 0.07, 0.32, new THREE.MeshLambertMaterial({ color: 0xc9963c }), 0, 0.14, 0, g);
  } else {
    const white = new THREE.MeshLambertMaterial({ color: 0xe8e2d4, emissive: 0x33302a });
    const red = new THREE.MeshLambertMaterial({ color: 0xc62828, emissive: 0x380a08 });
    box(0.44, 0.3, 0.34, white, 0, 0, 0, g);
    box(0.26, 0.09, 0.36, red, 0, 0.02, 0, g);
    box(0.09, 0.26, 0.36, red, 0, 0.02, 0, g);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: TEX.puff, color: type === 'ammo' ? 0xc9963c : 0xe53935,
    transparent: true, opacity: 0.45, depthWrite: false
  }));
  glow.scale.set(1.15, 1.15, 1);
  g.add(glow);
  g.position.set(x, 0.55, z);
  scene.add(g);
  G.drops.push({ group: g, type, t: 0, life: 26 });
}
function updateDrops(dt) {
  for (let i = G.drops.length - 1; i >= 0; i--) {
    const d = G.drops[i];
    d.t += dt;
    d.group.rotation.y += dt * 2.2;
    d.group.position.y = 0.55 + Math.sin(d.t * 3.2) * 0.09;
    d.group.visible = d.t < d.life - 3 || Math.sin(d.t * 14) > 0; // berkedip mau hilang
    const dist = Math.hypot(d.group.position.x - P.pos.x, d.group.position.z - P.pos.z);
    let taken = false;
    if (dist < 1.45 && G.state === 'playing') {
      if (d.type === 'ammo') {
        W.reserve += 60;
        showHint('Amunisi +60', 1.6);
        taken = true;
      } else if (P.hp < 100) {
        P.hp = Math.min(100, P.hp + 35);
        showHint('P3K +35 kesehatan', 1.6);
        taken = true;
      }
      if (taken) AudioSys.pickup();
    }
    if (taken || d.t >= d.life) {
      scene.remove(d.group);
      G.drops.splice(i, 1);
      updateHUD();
    }
  }
}

/* ---------------- 13. Menembak ---------------- */
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
function makeTracer(from, to) {
  let tr = G.tracers.find((t) => t.life <= 0);
  if (!tr) {
    if (G.tracers.length >= 26) return;
    const geo = new THREE.BoxGeometry(0.012, 0.012, 1);
    geo.translate(0, 0, -0.5);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0xffd98a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    tr = { mesh, life: 0 };
    G.tracers.push(tr);
  }
  const dist = from.distanceTo(to);
  tr.mesh.position.copy(from);
  tr.mesh.lookAt(to);
  tr.mesh.scale.set(1, 1, dist);
  tr.mesh.material.opacity = 0.85;
  tr.mesh.visible = true;
  tr.life = 0.07;
}
function makePuff(pos, color, scale, opts) {
  opts = opts || {};
  let pf = G.puffs.find((p) => p.life <= 0);
  if (!pf) {
    if (G.puffs.length >= 72) return;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TEX.puff, transparent: true, opacity: 0, depthWrite: false
    }));
    scene.add(sprite);
    pf = { sprite, life: 0, maxLife: 0.35 };
    G.puffs.push(pf);
  }
  pf.sprite.position.copy(pos);
  pf.sprite.material.color.setHex(color);
  pf.baseOpacity = opts.opacity != null ? opts.opacity : 0.75;
  pf.sprite.material.opacity = pf.baseOpacity;
  pf.sprite.material.rotation = Math.random() * TAU;
  pf.sprite.scale.set(scale, scale, 1);
  pf.sprite.visible = true;
  pf.life = pf.maxLife = opts.life || 0.35;
  pf.grow = (opts.grow != null ? opts.grow : scale * 2.4);
  pf.vel = opts.vel || null;          // asap melayang + naik perlahan
  pf.spin = rand(-0.7, 0.7);
}

/* Peluru terlihat melesat + selongsong terpental keluar */
function spawnBullet(from, dir, dist) {
  let b = G.bullets.find((x) => x.life <= 0);
  if (!b) {
    if (G.bullets.length >= 24) return;
    const grp = new THREE.Group();
    const brass = new THREE.MeshBasicMaterial({ color: 0xffc95e });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.075, 8), brass);
    body.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.035, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8 }));
    tip.rotation.x = -Math.PI / 2; tip.position.z = -0.055;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TEX.flash, color: 0xffd98a, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(0.09, 0.09, 1);
    grp.add(body); grp.add(tip); grp.add(glow);
    grp.frustumCulled = false;
    scene.add(grp);
    b = { grp, life: 0, vel: new THREE.Vector3() };
    G.bullets.push(b);
  }
  b.grp.position.copy(from);
  b.grp.lookAt(_v3.copy(from).add(dir));
  b.vel.copy(dir).multiplyScalar(150);       // 150 m/s: terlihat melesat
  b.life = Math.max(0.02, dist / 150);
  b.grp.visible = true;
}
function spawnCasing() {
  let c = G.casings.find((x) => x.life <= 0);
  if (!c) {
    if (G.casings.length >= 20) return;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.034, 8),
      new THREE.MeshLambertMaterial({ color: 0xc9a24e }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    c = { mesh, life: 0, vel: new THREE.Vector3(), spin: new THREE.Vector3() };
    G.casings.push(c);
  }
  // Lubang lontar di sisi kanan receiver
  c.mesh.position.copy(gunInner.localToWorld(new THREE.Vector3(0.09, 0.03, -0.08)));
  const rightX = Math.cos(P.yaw), rightZ = -Math.sin(P.yaw);
  c.vel.set(rightX * rand(1.1, 1.7), rand(1.9, 2.6), rightZ * rand(1.1, 1.7));
  c.spin.set(rand(-14, 14), rand(-14, 14), rand(-14, 14));
  c.mesh.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
  c.mesh.scale.set(1, 1, 1);
  c.life = 1.0;
  c.mesh.visible = true;
}
/* Asap tembakan: kepulan dari ujung laras, melayang dan membesar */
function spawnMuzzleSmoke(from, dir) {
  for (let i = 0; i < 3; i++) {
    const vel = new THREE.Vector3(
      dir.x * rand(1.4, 2.6) + rand(-0.25, 0.25),
      rand(0.35, 0.8),
      dir.z * rand(1.4, 2.6) + rand(-0.25, 0.25));
    makePuff(from.clone().addScaledVector(dir, 0.12 * i), 0xb9b3a8,
      rand(0.16, 0.3), { life: rand(0.7, 1.15), vel, opacity: 0.34, grow: rand(0.55, 0.9) });
  }
}
function tryShoot() {
  if (W.inspectT > 0) W.inspectT = 0;   // menembak membatalkan periksa senjata
  if (W.cooldown > 0 || W.reloading > 0) return;
  if (W.mag <= 0) {
    W.cooldown = 0.28;
    AudioSys.emptyClick();
    if (W.reserve > 0) startReload();
    else showHint('Amunisi habis — cari drop dari zombie', 2);
    return;
  }
  W.mag--;
  W.cooldown = 0.125;                 // 8 peluru/detik
  W.spreadHeat = Math.min(1, W.spreadHeat + 0.22);
  // Recoil: impuls pegas, pulih halus (bukan lompat kaku)
  W.recoilVel += P.ads > 0.5 ? 2.6 : 3.6;
  P.tPitch += (P.ads > 0.5 ? 0.006 : 0.011);   // laras terangkat sedikit
  P.tYaw += rand(-0.0022, 0.0022);
  G.shake = Math.min(0.5, G.shake + 0.16);
  AudioSys.shoot();
  Store.vibrate(12);

  // Muzzle flash acak
  muzzleFlash.visible = true;
  muzzleFlash.material.rotation = Math.random() * TAU;
  const fs = rand(0.26, 0.42);
  muzzleFlash.scale.set(fs, fs, 1);
  muzzleLight.intensity = 2.4;
  setTimeout(() => { muzzleFlash.visible = false; }, 42);

  // Raycast dari tengah layar + sebaran sesuai keadaan
  camera.getWorldDirection(_v1);
  const speedH = Math.hypot(P.vel.x, P.vel.z);
  const spread = lerp(0.013, 0.0016, P.ads) + speedH * 0.0011 + W.spreadHeat * 0.006;
  _v1.x += rand(-spread, spread);
  _v1.y += rand(-spread, spread);
  _v1.z += rand(-spread, spread);
  _v1.normalize();
  raycaster.set(camera.position, _v1);

  const hitMeshes = [];
  G.zombies.forEach((z) => {
    if (!z.dead) z.model.traverse((o) => { if (o.isMesh) hitMeshes.push(o); });
  });
  const zombieHits = raycaster.intersectObjects(hitMeshes, false);
  const worldHits = raycaster.intersectObjects(occluders, true);
  const zh = zombieHits[0], wh = worldHits[0];

  muzzleFlash.getWorldPosition(_v2);
  let endPoint;
  if (zh && (!wh || zh.distance < wh.distance)) {
    endPoint = zh.point;
    hitZombie(zh.object.userData.zombie, zh.object.userData.part, zh.point, _v1);
  } else if (wh) {
    endPoint = wh.point;
    makePuff(wh.point, 0x9a8a76, 0.32);
  } else {
    endPoint = _v3.copy(camera.position).addScaledVector(_v1, 90).clone();
  }
  makeTracer(_v2.clone(), endPoint.clone());
  spawnBullet(_v2.clone(), _v1.clone(), _v2.distanceTo(endPoint));
  spawnMuzzleSmoke(_v2.clone(), _v1.clone());
  spawnCasing();
  updateHUD();
}
function hitZombie(z, part, point, dir) {
  if (!z || z.dead) return;
  const head = part === 'Kepala';
  const dmg = head ? 85 : 34;               // headshot 2,5x
  z.hp -= dmg;
  z.flash = 1;
  z.stagger = head ? 0.45 : 0.22;
  z.knockX += dir.x * (head ? 2.4 : 1.3);
  z.knockZ += dir.z * (head ? 2.4 : 1.3);
  makePuff(point, 0x7a1410, head ? 0.55 : 0.42);
  const pan = clamp((z.group.position.x - P.pos.x) * Math.cos(P.yaw) -
                    (z.group.position.z - P.pos.z) * Math.sin(P.yaw), -1, 1) * 0.06;
  AudioSys.zombieHit(pan);
  AudioSys.hitTick(head);
  addScore(head ? 15 : 10);
  const hm = $('hitmarker');
  hm.className = z.hp <= 0 || head ? 'kill' : '';
  hm.style.opacity = '1';
  G.hitmarkTimer = 0.1;
  if (z.hp <= 0) killZombie(z, head);
  updateHUD();
}
function killZombie(z, head) {
  z.dead = true;
  z.deathT = 0;
  z.hpGroup.visible = false;
  G.kills++;
  addScore(head ? 150 : 100);               // bonus headshot +50
  const pan = clamp((z.group.position.x - P.pos.x) * 0.05, -1, 1);
  AudioSys.zombieDie(pan);
  spawnDrop(z.group.position.x, z.group.position.z);
  updateHUD();
}
function startReload() {
  if (W.reloading > 0 || W.mag >= W.magSize || W.reserve <= 0) return;
  W.inspectT = 0;
  W.reloading = 1.6;
  AudioSys.reloadStart();
  showHint('Mengisi ulang...', 1.2);
}
function finishReload() {
  const need = W.magSize - W.mag;
  const take = Math.min(need, W.reserve);
  W.mag += take;
  W.reserve -= take;
  AudioSys.reloadEnd();
  updateHUD();
}

/* ---------------- 14. Pemain kena serangan ---------------- */
function hurtPlayer(dmg) {
  if (G.state !== 'playing') return;
  P.hp -= dmg;
  P.lastHurtAt = G.time;
  G.shake = Math.min(1, G.shake + 0.55);
  const v = $('damageVignette');
  v.style.transition = 'none';
  v.style.opacity = '1';
  requestAnimationFrame(() => {
    v.style.transition = 'opacity 0.7s ease';
    v.style.opacity = '0';
  });
  AudioSys.hurt();
  Store.vibrate(70);
  if (P.hp <= 0) {
    P.hp = 0;
    gameOver();
  }
  updateHUD();
}

/* ---------------- 15. Update zombie ---------------- */
function updateZombies(dt) {
  const camPos = camera.position;
  for (let i = G.zombies.length - 1; i >= 0; i--) {
    const z = G.zombies[i];
    const gp = z.group.position;

    if (z.dead) {
      // Robo: jatuh berputar ke belakang, lalu tenggelam & hilang
      z.deathT += dt;
      const fall = clamp(z.deathT / 0.55, 0, 1);
      const ease = 1 - (1 - fall) * (1 - fall);
      z.group.rotation.x = -ease * Math.PI / 2 * 0.94;
      gp.y = Math.sin(ease * Math.PI) * 0.12 - Math.max(0, z.deathT - 1.5) * 0.55;
      if (z.deathT > 2.6) {
        scene.remove(z.group);
        G.zombies.splice(i, 1);
      }
      continue;
    }

    const dx = P.pos.x - gp.x, dz = P.pos.z - gp.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const dirX = dx / dist, dirZ = dz / dist;

    // Hadap pemain dengan putaran halus (model menghadap +Z)
    const targetYaw = Math.atan2(dx, dz);
    let yawDiff = targetYaw - z.group.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= TAU;
    while (yawDiff < -Math.PI) yawDiff += TAU;
    z.group.rotation.y += yawDiff * dampF(4.5, dt);

    // Gerak mengejar + knockback meluruh halus
    const staggerF = z.stagger > 0 ? 0.25 : 1;
    z.stagger = Math.max(0, z.stagger - dt);
    if (dist > 1.45) {
      const sp = z.speed * staggerF;
      gp.x += dirX * sp * dt;
      gp.z += dirZ * sp * dt;
      z.phase += dt * sp * 2.6;
    } else {
      z.phase += dt * 1.6; // tetap bergoyang saat menyerang
    }
    gp.x += z.knockX * dt;
    gp.z += z.knockZ * dt;
    z.knockX = damp(z.knockX, 0, 7, dt);
    z.knockZ = damp(z.knockZ, 0, 7, dt);

    // Separation antar zombie (tidak menumpuk jadi satu)
    for (let j = 0; j < G.zombies.length; j++) {
      if (j === i) continue;
      const o = G.zombies[j];
      if (o.dead) continue;
      const sx = gp.x - o.group.position.x, sz = gp.z - o.group.position.z;
      const sd = Math.hypot(sx, sz);
      if (sd > 0.001 && sd < 0.95) {
        const push = (0.95 - sd) * 1.9 * dt;
        gp.x += (sx / sd) * push;
        gp.z += (sz / sd) * push;
      }
    }
    collide(gp, 0.42);
    gp.y = Math.abs(Math.sin(z.phase)) * 0.045; // langkah naik-turun kecil

    // Serangan jarak dekat
    z.attackCd -= dt;
    z.attackAnim = Math.max(0, z.attackAnim - dt * 2.6);
    if (dist < 1.7 && z.attackCd <= 0 && G.state === 'playing') {
      z.attackCd = rand(0.85, 1.15);
      z.attackAnim = 1;
      hurtPlayer(rand(8, 14));
    }

    // Erangan berkala, volume & pan mengikuti jarak/arah
    z.groanTimer -= dt;
    if (z.groanTimer <= 0) {
      z.groanTimer = rand(2.5, 7);
      const rightX = Math.cos(P.yaw), rightZ = -Math.sin(P.yaw);
      const pan = clamp(((gp.x - P.pos.x) * rightX + (gp.z - P.pos.z) * rightZ) / Math.max(4, dist), -1, 1);
      AudioSys.groan(dist, pan);
    }

    /* --- Animasi prosedural bagian tubuh --- */
    const ph = z.phase;
    const atk = Math.sin(clamp(z.attackAnim, 0, 1) * Math.PI); // 0..1..0 ayunan serang
    const sway = Math.sin(ph * 0.5) * 0.07;
    ['LenganKiri', 'LenganKanan'].forEach((name, idx) => {
      const part = z.parts[name];
      if (!part) return;
      const base = z.baseRot[name];
      const sidePhase = ph + idx * Math.PI;
      const wave = Math.sin(sidePhase * 0.9) * 0.16 + sway;
      if (z.armMode[name] === 'hanging') {
        // Angkat lengan menggantung ke depan (+Z), goyang + ayun saat serang
        part.rotation.x = base.x - 1.32 + wave - atk * 0.55;
        part.rotation.z = base.z + (idx === 0 ? -1 : 1) * 0.12 + Math.cos(sidePhase * 0.7) * 0.08;
      } else if (z.armMode[name] === 'tpose') {
        part.rotation.z = base.z + (idx === 0 ? 1 : -1) * (1.25 + Math.sin(sidePhase * 0.8) * 0.12);
        part.rotation.x = base.x - 0.25 + wave - atk * 0.5;
      } else { // sudah terangkat ke depan di model
        part.rotation.x = base.x + wave - atk * 0.55;
        part.rotation.z = base.z + Math.cos(sidePhase * 0.7) * 0.09;
      }
    });
    ['KakiKiri', 'KakiKanan'].forEach((name, idx) => {
      const part = z.parts[name];
      if (!part) return;
      const moving = dist > 1.45 ? 1 : 0.25;
      part.rotation.x = z.baseRot[name].x + Math.sin(ph + idx * Math.PI) * 0.52 * moving;
    });
    if (z.parts.Badan) {
      // Kepala/lengan bukan anak Badan di model GLB, jadi tilt badan dijaga
      // kecil supaya leher/bahu tidak terlihat lepas.
      z.parts.Badan.rotation.z = z.baseRot.Badan.z + Math.sin(ph * 0.5) * 0.035;
      z.parts.Badan.rotation.x = z.baseRot.Badan.x + 0.05 + Math.sin(ph) * 0.02 + atk * 0.13;
    }
    if (z.parts.Kepala) {
      z.parts.Kepala.rotation.z = z.baseRot.Kepala.z + 0.17 + Math.sin(ph * 0.35) * 0.09;
      z.parts.Kepala.rotation.x = z.baseRot.Kepala.x + 0.12 + Math.sin(ph * 0.8) * 0.05;
    }

    // Kilatan merah saat kena tembak
    if (z.flash > 0) {
      z.flash = Math.max(0, z.flash - dt * 7);
      z.mats.forEach((m) => m.emissive.setRGB(z.flash * 0.55, z.flash * 0.06, z.flash * 0.04));
    }

    // Bar HP menghadap kamera, warna hijau -> merah
    const frac = clamp(z.hp / z.maxHp, 0, 1);
    z.hpFg.scale.x = frac;
    z.hpFg.material.color.setHSL(frac * 0.29, 0.72, 0.42);
    z.hpGroup.visible = frac < 1 && dist < 30;
    if (z.hpGroup.visible) z.hpGroup.lookAt(camPos);
  }
}

/* ---------------- 16. HUD ---------------- */
const COMPASS_LABELS = ['U', 'TL', 'T', 'TG', 'S', 'BD', 'B', 'BL'];
function buildCompass() {
  const inner = $('compassInner');
  let html = '';
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i < 24; i++) {           // tiap 15 derajat
      const deg = i * 15;
      if (deg % 45 === 0) {
        html += '<span class="major">' + COMPASS_LABELS[deg / 45] + '</span>';
      } else {
        html += '<span>|</span>';
      }
    }
  }
  inner.innerHTML = html;
}
function updateCompass() {
  const heading = ((-P.yaw * 180 / Math.PI) % 360 + 360) % 360;
  const stripW = 24 * 42.5;                  // lebar satu putaran penuh
  const boxW = $('compass').clientWidth || 340;
  const x = boxW / 2 - stripW - (heading / 360) * stripW - 21.25;
  $('compassInner').style.transform = 'translateX(' + x + 'px)';
}
function updateHUD() {
  $('waveLabel').textContent = 'GELOMBANG ' + Math.max(1, G.wave);
  $('zombieLabel').textContent = 'Zombie tersisa: ' + (aliveZombies() + G.toSpawn);
  $('scoreLabel').textContent = 'SKOR ' + G.score;
  $('highLabel').textContent = 'TERBAIK ' + Math.max(G.high, G.score);
  $('hpNum').textContent = Math.ceil(P.hp);
  $('hpBar').style.width = clamp(P.hp, 0, 100) + '%';
  const mag = $('ammoMag');
  mag.textContent = W.mag;
  mag.className = W.mag <= 6 ? 'low' : '';
  $('ammoReserve').textContent = '/ ' + W.reserve;
  $('lowHpVignette').style.opacity = P.hp <= 30 && G.state === 'playing' ? '0.85' : '0';
}

/* ---------------- 17. Gerakan pemain & kamera SMOOTH ---------------- */
let prevYaw = 0, prevPitch = 0, yawVel = 0, pitchVel = 0;
function updatePlayer(dt) {
  // Input arah: joystick + keyboard
  let inF = -Input.joyY, inR = Input.joyX;
  if (Input.keys['KeyW'] || Input.keys['ArrowUp']) inF += 1;
  if (Input.keys['KeyS'] || Input.keys['ArrowDown']) inF -= 1;
  if (Input.keys['KeyD'] || Input.keys['ArrowRight']) inR += 1;
  if (Input.keys['KeyA'] || Input.keys['ArrowLeft']) inR -= 1;
  const inLen = Math.hypot(inF, inR);
  if (inLen > 1) { inF /= inLen; inR /= inLen; }

  // --- Ngesot/meluncur ala Blood Strike ---
  // Sprint (atau lari kencang) lalu tekan NGESOT: badan meluncur rendah,
  // kecepatan melonjak lalu meluruh, tetap bisa menembak, lompat membatalkan
  // ngesot sambil mempertahankan momentum (slide-jump).
  Input.slideQueueT = Math.max(0, Input.slideQueueT - dt);
  P.slideCd = Math.max(0, P.slideCd - dt);
  const speedBefore = Math.hypot(P.vel.x, P.vel.z);
  if (Input.slideQueueT > 0 && P.grounded && P.slideT <= 0 && P.slideCd <= 0 &&
      speedBefore > 3.4 && P.ads < 0.6) {
    Input.slideQueueT = 0;
    W.inspectT = 0;
    P.slideT = 0.72;
    P.slideDirX = P.vel.x / speedBefore;
    P.slideDirZ = P.vel.z / speedBefore;
    if (P.adsOn) setAds(false);
    AudioSys.slide();
    Store.vibrate(25);
  }
  const sliding = P.slideT > 0;
  P.slideAmt = damp(P.slideAmt, sliding ? 1 : 0, sliding ? 13 : 7, dt);

  P.ads = damp(P.ads, P.adsOn ? 1 : 0, 11, dt);
  const joySprint = Input.joyMag > 0.92 && inF > 0.55;
  P.sprinting = !sliding && (Input.sprintBtn || Input.keys['ShiftLeft'] || Input.keys['ShiftRight'] || joySprint) &&
    inF > 0.1 && P.ads < 0.4 && P.grounded;
  const maxSpeed = lerp(P.sprinting ? 7.3 : 4.6, 2.55, P.ads);

  // Arah keinginan dalam ruang dunia mengikuti yaw
  const sinY = Math.sin(P.yaw), cosY = Math.cos(P.yaw);
  const wishX = (-sinY * inF + cosY * inR) * maxSpeed;
  const wishZ = (-cosY * inF - sinY * inR) * maxSpeed;

  if (sliding) {
    P.slideT -= dt;
    // Arah luncur bisa dibelokkan sedikit mengikuti input, tidak bisa putar balik
    if (inLen > 0.25) {
      const wx = wishX / (maxSpeed || 1), wz = wishZ / (maxSpeed || 1);
      P.slideDirX = damp(P.slideDirX, wx, 1.6, dt);
      P.slideDirZ = damp(P.slideDirZ, wz, 1.6, dt);
      const dl = Math.hypot(P.slideDirX, P.slideDirZ) || 1;
      P.slideDirX /= dl; P.slideDirZ /= dl;
    }
    // Kecepatan: lonjakan 10,8 m/s di awal meluruh halus ke ~4,4 m/s
    const prog = 1 - clamp(P.slideT / 0.72, 0, 1);
    const slideSpeed = lerp(10.8, 4.4, prog * prog * (3 - 2 * prog));
    P.vel.x = P.slideDirX * slideSpeed;
    P.vel.z = P.slideDirZ * slideSpeed;
    // Debu beterbangan di kaki selama meluncur
    P.slideDustT -= dt;
    if (P.slideDustT <= 0) {
      P.slideDustT = 0.045;
      makePuff(new THREE.Vector3(
        P.pos.x - P.slideDirX * 0.5 + rand(-0.25, 0.25), 0.16,
        P.pos.z - P.slideDirZ * 0.5 + rand(-0.25, 0.25)), 0x9a8468, rand(0.5, 0.85));
    }
    if (P.slideT <= 0) P.slideCd = 0.55;
  } else {
    // Akselerasi + damping eksponensial: mulai & berhenti terasa berbobot,
    // bukan linear kaku. Di udara kontrol lebih lemah (momentum terjaga).
    const accelK = P.grounded ? 10.5 : 1.7;
    P.vel.x = damp(P.vel.x, wishX, accelK, dt);
    P.vel.z = damp(P.vel.z, wishZ, accelK, dt);
  }
  P.pos.x += P.vel.x * dt;
  P.pos.z += P.vel.z * dt;
  collide(P.pos, 0.45);

  // Lompat + gravitasi + landing dip (pegas kamera)
  if (Input.jumpHeld && P.grounded) {
    if (P.slideT > 0) { P.slideT = 0; P.slideCd = 0.55; }
    P.vy = 5.35;
    P.grounded = false;
    AudioSys.jump();
  }
  if (!P.grounded) {
    P.vy -= 15.5 * dt;
    P.pos.y += P.vy * dt;
    if (P.pos.y <= 0) {
      P.pos.y = 0;
      const impact = -P.vy;
      P.vy = 0;
      P.grounded = true;
      P.landVel -= clamp(impact * 0.2, 0.3, 1.25);
      if (impact > 2.5) AudioSys.land();
    }
  }
  // Pegas landing dip: turun lalu pulih membal halus
  P.landVel += (-P.landDip * 95 - P.landVel * 12) * dt;
  P.landDip += P.landVel * dt;

  const speedH = Math.hypot(P.vel.x, P.vel.z);

  // Head-bob: fase mengikuti jarak langkah, amplitudo mengikuti kecepatan
  if (P.grounded && speedH > 0.25) P.bobPhase += dt * speedH * 1.52;
  const bobTarget = P.grounded
    ? clamp(speedH / 5, 0, 1.25) * (P.sprinting ? 1.4 : 1) * lerp(1, 0.32, P.ads) * (1 - P.slideAmt * 0.9)
    : 0;
  P.bobAmp = damp(P.bobAmp, bobTarget, 6, dt);
  const bobY = Math.sin(P.bobPhase * 2) * 0.031 * P.bobAmp;
  const bobX = Math.cos(P.bobPhase) * 0.019 * P.bobAmp;
  const breathe = Math.sin(G.time * 1.55) * 0.0045 * lerp(1, 0.4, P.ads);

  // Look: target dari sentuhan di-lerp halus ke kamera (anti patah)
  P.yaw = damp(P.yaw, P.tYaw, 21, dt);
  P.pitch = damp(P.pitch, P.tPitch, 21, dt);
  yawVel = dt > 0 ? (P.yaw - prevYaw) / dt : 0;
  pitchVel = dt > 0 ? (P.pitch - prevPitch) / dt : 0;
  prevYaw = P.yaw; prevPitch = P.pitch;

  // Roll miring halus saat strafe + sedikit mengikuti ayunan look
  const rollTarget = -inR * 0.04 - clamp(yawVel, -3, 3) * 0.011 - P.slideAmt * 0.085 +
    Math.sin(P.bobPhase) * 0.0055 * P.bobAmp;
  P.roll = damp(P.roll, rollTarget, 7.5, dt);

  // FOV: melebar saat sprint, menyempit saat ADS, semua transisi halus
  const fovTarget = P.slideAmt > 0.05 ? lerp(72, 83, P.slideAmt)
    : P.ads > 0.03 ? lerp(72, 51, P.ads)
    : (P.sprinting && speedH > 4.5 ? 78.5 : 72);
  P.fov = damp(P.fov, fovTarget, 9, dt);
  if (Math.abs(camera.fov - P.fov) > 0.01) {
    camera.fov = P.fov;
    camera.updateProjectionMatrix();
  }

  G.shake = damp(G.shake, 0, 6.5, dt);
  const shX = (Math.random() - 0.5) * G.shake * 0.02;
  const shY = (Math.random() - 0.5) * G.shake * 0.02;

  camera.position.set(
    P.pos.x + cosY * bobX,
    P.pos.y + lerp(EYE, 0.84, P.slideAmt) + bobY + P.landDip + breathe,
    P.pos.z - sinY * bobX
  );
  camera.rotation.set(P.pitch + shY, P.yaw + shX, P.roll);

  updateGun(dt, speedH);
  updateCompass();

  // Crosshair: menyebar saat bergerak/menembak, rapat saat ADS
  const spreadPx = clamp(6 + W.spreadHeat * 17 + speedH * 1.7 - P.ads * 4.5, 3, 32);
  $('crosshair').style.setProperty('--spread', spreadPx.toFixed(1) + 'px');
}

function updateGun(dt, speedH) {
  if (!gunGroup) return;
  // Sway: senapan tertinggal halus di belakang gerakan look
  const swayScale = lerp(1, 0.22, P.ads);
  W.swayX = damp(W.swayX, clamp(-yawVel * 0.034, -0.065, 0.065) * swayScale, 7, dt);
  W.swayY = damp(W.swayY, clamp(pitchVel * 0.03, -0.055, 0.055) * swayScale, 7, dt);

  // Recoil pegas: tendangan cepat, pulih membal
  W.recoilVel += (-W.recoil * 165 - W.recoilVel * 13.5) * dt;
  W.recoil += W.recoilVel * dt;

  // Bob senapan mengikuti langkah + napas idle
  const gunBobX = Math.cos(P.bobPhase) * 0.013 * P.bobAmp * swayScale;
  const gunBobY = -Math.abs(Math.sin(P.bobPhase)) * 0.015 * P.bobAmp * swayScale +
    Math.sin(G.time * 1.55 + 0.6) * 0.0035 * lerp(1, 0.35, P.ads);

  // Animasi reload: senapan turun, miring, lalu naik lagi
  let reloadDip = 0;
  if (W.reloading > 0) {
    W.reloading -= dt;
    const prog = 1 - clamp(W.reloading / 1.6, 0, 1);
    reloadDip = Math.sin(prog * Math.PI);
    if (W.reloading <= 0) finishReload();
  }

  // Pose periksa senjata (0..1 sepanjang animasi 3 detik)
  let insX = 0, insY = 0, insZ = 0, insRX = 0, insRY = 0, insRZ = 0;
  if (W.inspectT > 0) {
    W.inspectT -= dt;
    const p = 1 - clamp(W.inspectT / 3.0, 0, 1);
    insX = keyTrack(p, [[0, 0], [0.14, -0.15], [0.85, -0.15], [1, 0]]);
    insY = keyTrack(p, [[0, 0], [0.14, 0.075], [0.85, 0.075], [1, 0]]);
    insZ = keyTrack(p, [[0, 0], [0.14, 0.07], [0.85, 0.07], [1, 0]]);
    insRY = keyTrack(p, [[0, 0], [0.2, -0.95], [0.42, -0.95], [0.62, 0.6], [0.8, 0.6], [1, 0]]);
    insRX = keyTrack(p, [[0, 0], [0.2, 0.22], [0.45, -0.12], [0.68, 0.3], [0.85, 0.1], [1, 0]]);
    insRZ = keyTrack(p, [[0, 0], [0.25, 0.38], [0.55, -0.3], [0.8, 0.15], [1, 0]]);
    // Tangan depan: mengelus handguard, turun menepuk magazen 2x, kembali
    const td = gunHands.TanganDepan;
    if (td) {
      const elus = keyTrack(p, [[0, 0], [0.18, 0.16], [0.34, -0.05], [0.46, 0.1], [0.58, 0.1], [0.78, 0], [1, 0]]);
      const tepuk = (p > 0.46 && p < 0.66) ? Math.abs(Math.sin((p - 0.46) / 0.2 * Math.PI * 2)) : 0;
      td.obj.position.set(
        td.pos.x + tepuk * 0.03,
        td.pos.y - tepuk * 0.13,
        td.pos.z + elus + tepuk * 0.22);
      td.obj.rotation.set(td.rot.x - tepuk * 0.5, td.rot.y, td.rot.z + tepuk * 0.3);
    }
    // Tangan belakang memutar grip mengikuti putaran senapan
    const tb = gunHands.TanganBelakang;
    if (tb) tb.obj.rotation.set(tb.rot.x, tb.rot.y + insRY * 0.25, tb.rot.z + insRZ * 0.4);
    // Magazen ikut tertekan saat ditepuk; kokang ditarik di akhir
    const mag = gunParts.Magazen;
    if (mag) {
      const tepuk = (p > 0.46 && p < 0.66) ? Math.abs(Math.sin((p - 0.46) / 0.2 * Math.PI * 2)) : 0;
      mag.obj.position.y = mag.pos.y + tepuk * 0.025;
    }
    const kok = gunParts.Kokang;
    if (kok) kok.obj.position.z = kok.pos.z +
      keyTrack(p, [[0, 0], [0.8, 0], [0.88, 0.09], [0.96, 0], [1, 0]]);
    // Bunyi tahap: elusan, tepukan magazen, kokang
    const stage = p < 0.18 ? 0 : p < 0.46 ? 1 : p < 0.8 ? 2 : 3;
    if (stage !== W.inspectStage) {
      W.inspectStage = stage;
      if (stage === 1) AudioSys.inspectSlide();
      else if (stage === 2) { AudioSys.inspectTap(); setTimeout(() => AudioSys.inspectTap(), 280); }
      else if (stage === 3) AudioSys.reloadStart();
    }
    if (W.inspectT <= 0) {   // kembalikan tangan & bagian ke posisi awal
      Object.values(gunHands).forEach((h) => { h.obj.position.copy(h.pos); h.obj.rotation.copy(h.rot); });
      Object.values(gunParts).forEach((g) => g.obj.position.copy(g.pos));
    }
  }

  const hipX = 0.26, hipY = -0.24, hipZ = -0.58;
  // adsY dipilih supaya scope/bidik senapan segaris crosshair tengah
  const adsX = 0, adsY = -0.125, adsZ = -0.45;
  gunGroup.position.set(
    lerp(hipX, adsX, P.ads) + W.swayX + gunBobX + P.slideAmt * 0.05 + insX,
    lerp(hipY, adsY, P.ads) + W.swayY + gunBobY + W.recoil * 0.014 - reloadDip * 0.13 - P.slideAmt * 0.075 + insY,
    lerp(hipZ, adsZ, P.ads) + W.recoil * 0.038 + P.slideAmt * 0.04 + insZ
  );
  gunInner.rotation.set(
    W.recoil * 0.06 - reloadDip * 0.72 + W.swayY * 0.7 + P.slideAmt * 0.16 + insRX,
    W.swayX * 1.15 - P.slideAmt * 0.12 + insRY,
    reloadDip * 0.28 + P.roll * 0.35 + P.slideAmt * 0.34 + insRZ
  );
  muzzleLight.intensity = damp(muzzleLight.intensity, 0, 26, dt);
}

/* Animasi periksa senjata gaya review: senapan diangkat ke tengah,
   diputar menunjukkan kedua sisi, tangan depan mengelus handguard lalu
   menepuk magazen, kokang ditarik, lalu kembali siap tembak. */
function startInspect() {
  if (G.state !== 'playing' || W.inspectT > 0 || W.reloading > 0 || P.slideT > 0) return;
  if (P.adsOn) setAds(false);
  W.firing = false;
  W.inspectT = 3.0;
  W.inspectStage = 0;
  showHint('Memeriksa senjata...', 1.6);
}
function keyTrack(p, keys) {
  if (p <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (p <= keys[i][0]) {
      const t = (p - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
      const e = t * t * (3 - 2 * t);
      return lerp(keys[i - 1][1], keys[i][1], e);
    }
  }
  return keys[keys.length - 1][1];
}

/* ---------------- 18. Alur permainan ---------------- */
let hudTimer = 0;
function updateGame(dt) {
  G.time += dt;

  // Senjata
  W.cooldown -= dt;
  W.spreadHeat = damp(W.spreadHeat, 0, 5.5, dt);
  if (W.firing) tryShoot();

  updatePlayer(dt);
  updateZombies(dt);
  updateDrops(dt);

  // Spawn gelombang
  if (G.toSpawn > 0) {
    G.spawnTimer -= dt;
    if (G.spawnTimer <= 0 && aliveZombies() < 13) {
      const st = waveZombieStats();
      spawnZombie(st.hp, st.speed);
      G.toSpawn--;
      G.spawnTimer = Math.max(0.45, 1.3 - G.wave * 0.06);
      updateHUD();
    }
  } else if (aliveZombies() === 0) {
    if (G.betweenTimer <= 0) {
      G.betweenTimer = 5;
      addScore(250);
      showBanner('GELOMBANG ' + G.wave + ' BERSIH', 2.6);
      showHint('Bonus +250 — gelombang berikutnya segera datang', 3.4);
      updateHUD();
    } else {
      G.betweenTimer -= dt;
      if (G.betweenTimer <= 0) startWave(G.wave + 1);
    }
  }

  // Regen kesehatan lambat setelah 5 detik tidak kena serangan
  if (P.hp > 0 && P.hp < 100 && G.time - P.lastHurtAt > 5) {
    P.hp = Math.min(100, P.hp + 6.5 * dt);
  }

  // Efek tracer & puff
  G.tracers.forEach((tr) => {
    if (tr.life > 0) {
      tr.life -= dt;
      tr.mesh.material.opacity = clamp(tr.life / 0.07, 0, 1) * 0.38;
      if (tr.life <= 0) tr.mesh.visible = false;
    }
  });
  G.puffs.forEach((pf) => {
    if (pf.life > 0) {
      pf.life -= dt;
      const s = pf.sprite.scale.x + pf.grow * dt;
      pf.sprite.scale.set(s, s, 1);
      pf.sprite.material.opacity = clamp(pf.life / pf.maxLife, 0, 1) * (pf.baseOpacity || 0.75);
      pf.sprite.material.rotation += (pf.spin || 0) * dt;
      if (pf.vel) {                     // asap: melayang, melambat, naik
        pf.sprite.position.addScaledVector(pf.vel, dt);
        pf.vel.multiplyScalar(Math.exp(-2.1 * dt));
        pf.vel.y += 0.35 * dt;
      }
      if (pf.life <= 0) pf.sprite.visible = false;
    }
  });
  G.bullets.forEach((b) => {
    if (b.life > 0) {
      b.life -= dt;
      b.grp.position.addScaledVector(b.vel, dt);
      if (b.life <= 0) b.grp.visible = false;
    }
  });
  G.casings.forEach((c) => {
    if (c.life > 0) {
      c.life -= dt;
      c.vel.y -= 9.8 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      c.mesh.rotation.z += c.spin.z * dt;
      const floorY = P.pos.y + 0.02;
      if (c.mesh.position.y < floorY && c.vel.y < 0) {   // memantul di tanah
        c.mesh.position.y = floorY;
        c.vel.y *= -0.38; c.vel.x *= 0.6; c.vel.z *= 0.6;
        c.spin.multiplyScalar(0.5);
      }
      if (c.life < 0.25) { const k = clamp(c.life / 0.25, 0, 1); c.mesh.scale.set(k, k, k); }
      if (c.life <= 0) c.mesh.visible = false;
    }
  });

  // Debu melayang tertiup angin pelan
  if (dustPoints) {
    dustPoints.position.x = ((G.time * 0.55) % 10) - 5;
    dustPoints.position.y = Math.sin(G.time * 0.4) * 0.35;
  }

  // Timer UI
  if (G.bannerTimer > 0) { G.bannerTimer -= dt; if (G.bannerTimer <= 0) $('banner').style.opacity = '0'; }
  if (G.hintTimer > 0) { G.hintTimer -= dt; if (G.hintTimer <= 0) $('hint').style.opacity = '0'; }
  if (G.hitmarkTimer > 0) { G.hitmarkTimer -= dt; if (G.hitmarkTimer <= 0) $('hitmarker').style.opacity = '0'; }
  hudTimer -= dt;
  if (hudTimer <= 0) { hudTimer = 0.25; updateHUD(); }
}

function clearEntities() {
  G.zombies.forEach((z) => scene.remove(z.group));
  G.zombies = [];
  G.drops.forEach((d) => scene.remove(d.group));
  G.drops = [];
}
function showScreen(id) {
  ['loading', 'menu', 'pause', 'gameover'].forEach((s) => {
    $(s).classList.toggle('hidden', s !== id);
  });
  $('hud').classList.toggle('hidden', !(id === null));
}
function startGame() {
  AudioSys.init();
  clearEntities();
  G.score = 0; G.kills = 0; G.wave = 0;
  G.toSpawn = 0; G.betweenTimer = 0; G.shake = 0;
  P.pos.set(0, 0, 26); P.vel.set(0, 0, 0); P.vy = 0; P.grounded = true;
  P.yaw = P.tYaw = 0; P.pitch = P.tPitch = 0; P.roll = 0;
  P.hp = 100; P.lastHurtAt = -99; P.ads = 0; P.adsOn = false;
  P.bobPhase = 0; P.bobAmp = 0; P.landDip = 0; P.landVel = 0;
  P.slideT = 0; P.slideCd = 0; P.slideAmt = 0; Input.slideQueueT = 0;
  prevYaw = 0; prevPitch = 0;
  W.mag = W.magSize; W.reserve = 120; W.firing = false;
  W.cooldown = 0; W.reloading = 0; W.recoil = 0; W.recoilVel = 0; W.spreadHeat = 0; W.inspectT = 0;
  $('btnAds').classList.remove('on');
  if (gunGroup) gunGroup.visible = true;
  G.state = 'playing';
  showScreen(null);
  startWave(1);
  updateHUD();
}
function pauseGame() {
  if (G.state !== 'playing') return;
  G.state = 'paused';
  W.firing = false;
  showScreen('pause');
  $('hud').classList.remove('hidden');
}
function resumeGame() {
  if (G.state !== 'paused') return;
  AudioSys.init();
  G.state = 'playing';
  showScreen(null);
}
function toMenu() {
  clearEntities();
  G.state = 'menu';
  W.firing = false;
  if (gunGroup) gunGroup.visible = false;
  $('menuHigh').textContent = 'Skor tertinggi: ' + G.high;
  showScreen('menu');
}
function gameOver() {
  G.state = 'over';
  W.firing = false;
  const isRecord = G.score > G.high;
  if (isRecord) {
    G.high = G.score;
    Store.set('highscore', G.high);
  }
  $('finalStats').innerHTML =
    (isRecord ? '<div class="newRecord">REKOR BARU</div>' : '') +
    'Skor akhir <b>' + G.score + '</b><br>' +
    'Bertahan sampai gelombang <b>' + G.wave + '</b><br>' +
    'Zombie dibunuh <b>' + G.kills + '</b><br>' +
    'Skor tertinggi <b>' + G.high + '</b>';
  showScreen('gameover');
  $('hud').classList.remove('hidden');
  Store.vibrate(220);
}

/* ---------------- 19. Input sentuh + keyboard/mouse ---------------- */
function bindHoldButton(id, onDown, onUp) {
  const el = $(id);
  const down = (e) => {
    e.preventDefault(); e.stopPropagation();
    AudioSys.init();
    el.classList.add('on');
    if (onDown) onDown();
  };
  const up = (e) => {
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('on');
    if (onUp) onUp();
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
function setAds(on) {
  P.adsOn = on;
  $('btnAds').classList.toggle('on', on);
}
function bindInput() {
  const joyBase = $('joyBase'), joyKnob = $('joyKnob');
  let joyCx = 0, joyCy = 0;

  document.addEventListener('pointerdown', (e) => {
    AudioSys.init();
    if (G.state !== 'playing') return;
    if (e.target.closest && e.target.closest('button')) return;
    if (e.pointerType === 'mouse') {
      if (e.button === 2) { setAds(!P.adsOn); return; }
      if (e.button !== 0) return;
      Input.lookId = e.pointerId;
      Input.lookLastX = e.clientX; Input.lookLastY = e.clientY;
      W.firing = true; // klik tahan = menembak sambil menggeser pandangan
      return;
    }
    // Sentuh: kiri = joystick dinamis, kanan = look. Multi-touch per pointerId.
    if (e.clientX < window.innerWidth * 0.45 && Input.joyId === null) {
      Input.joyId = e.pointerId;
      joyCx = e.clientX; joyCy = e.clientY;
      joyBase.style.display = 'block';
      joyBase.style.left = joyCx + 'px';
      joyBase.style.top = joyCy + 'px';
      joyKnob.style.transform = 'translate(0px, 0px)';
      Input.joyX = 0; Input.joyY = 0; Input.joyMag = 0;
    } else if (Input.lookId === null) {
      Input.lookId = e.pointerId;
      Input.lookLastX = e.clientX; Input.lookLastY = e.clientY;
    }
  });
  document.addEventListener('pointermove', (e) => {
    if (e.pointerId === Input.joyId) {
      let dx = e.clientX - joyCx, dy = e.clientY - joyCy;
      const len = Math.hypot(dx, dy), maxR = 55;
      if (len > maxR) { dx = dx / len * maxR; dy = dy / len * maxR; }
      joyKnob.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
      Input.joyX = dx / maxR;
      Input.joyY = dy / maxR;
      Input.joyMag = Math.min(1, len / maxR);
      // Deadzone kecil supaya tidak drift
      if (Input.joyMag < 0.12) { Input.joyX = 0; Input.joyY = 0; }
    } else if (e.pointerId === Input.lookId && G.state === 'playing') {
      const dx = e.clientX - Input.lookLastX;
      const dy = e.clientY - Input.lookLastY;
      Input.lookLastX = e.clientX; Input.lookLastY = e.clientY;
      const sens = (e.pointerType === 'mouse' ? 0.0034 : 0.0043) * lerp(1, 0.52, P.ads);
      P.tYaw -= dx * sens;
      P.tPitch = clamp(P.tPitch - dy * sens, -1.35, 1.35);
    }
  });
  const release = (e) => {
    if (e.pointerId === Input.joyId) {
      Input.joyId = null;
      Input.joyX = 0; Input.joyY = 0; Input.joyMag = 0;
      joyBase.style.display = 'none';
    }
    if (e.pointerId === Input.lookId) {
      Input.lookId = null;
      if (e.pointerType === 'mouse') W.firing = false;
    }
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  bindHoldButton('btnFire',
    () => { if (G.state === 'playing') W.firing = true; },
    () => { W.firing = false; });
  bindHoldButton('btnAds', () => { if (G.state === 'playing') setAds(!P.adsOn); }, null);
  bindHoldButton('btnReload', () => { if (G.state === 'playing') startReload(); }, null);
  bindHoldButton('btnJump',
    () => { Input.jumpHeld = true; },
    () => { Input.jumpHeld = false; });
  bindHoldButton('btnSprint',
    () => { Input.sprintBtn = true; },
    () => { Input.sprintBtn = false; });
  bindHoldButton('btnSlide',
    () => { if (G.state === 'playing') Input.slideQueueT = 0.28; }, null);
  bindHoldButton('btnInspect', () => startInspect(), null);

  $('btnPause').addEventListener('click', () => { AudioSys.init(); pauseGame(); });
  const muteBtn = $('btnMute');
  const syncMute = () => { muteBtn.textContent = AudioSys.muted ? 'BISU' : 'SUARA'; };
  syncMute();
  muteBtn.addEventListener('click', () => {
    AudioSys.init();
    AudioSys.setMuted(!AudioSys.muted);
    syncMute();
  });

  $('btnStart').addEventListener('click', startGame);
  $('btnResume').addEventListener('click', resumeGame);
  $('btnRestart').addEventListener('click', startGame);
  $('btnToMenu').addEventListener('click', toMenu);
  $('btnAgain').addEventListener('click', startGame);
  $('btnOverMenu').addEventListener('click', toMenu);

  window.addEventListener('keydown', (e) => {
    AudioSys.init();
    Input.keys[e.code] = true;
    if (e.code === 'Space') { Input.jumpHeld = true; e.preventDefault(); }
    if (G.state === 'playing') {
      if (e.code === 'KeyR') startReload();
      if (e.code === 'KeyF') setAds(!P.adsOn);
      if ((e.code === 'KeyC' || e.code === 'ControlLeft') && !e.repeat) Input.slideQueueT = 0.28;
      if (e.code === 'KeyI' && !e.repeat) startInspect();
      if (e.code === 'Escape' || e.code === 'KeyP') pauseGame();
    } else if (G.state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) {
      resumeGame();
    } else if (G.state === 'menu' && (e.code === 'Enter' || e.code === 'Space')) {
      startGame();
    }
  });
  window.addEventListener('keyup', (e) => {
    Input.keys[e.code] = false;
    if (e.code === 'Space') Input.jumpHeld = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseGame();
  });
}

/* Jembatan siklus hidup dari Kotlin */
window.__pause = function () { pauseGame(); };
window.__back = function () {
  if (G.state === 'playing') { pauseGame(); return true; }
  if (G.state === 'paused') { resumeGame(); return true; }
  if (G.state === 'over') { toMenu(); return true; }
  return false; // di menu: biarkan Android menutup aplikasi
};

/* ---------------- 20. Loop utama & boot ---------------- */
let menuT = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05); // clamp: anti loncat saat lag
  if (G.state === 'playing') {
    updateGame(dt);
  } else if (G.state === 'menu' || G.state === 'loading') {
    // Kamera menu melayang pelan menyusuri jalan kota mati
    menuT += dt;
    camera.position.set(Math.sin(menuT * 0.09) * 6.5, 2.3 + Math.sin(menuT * 0.23) * 0.35, 27);
    camera.lookAt(Math.sin(menuT * 0.05) * 5, 1.5, -14);
    if (camera.fov !== 66) { camera.fov = 66; camera.updateProjectionMatrix(); }
    if (dustPoints) dustPoints.position.x = ((menuT * 0.55) % 10) - 5;
  } else if (G.state === 'over') {
    // Kamera roboh perlahan
    camera.position.y = damp(camera.position.y, 0.65, 2.2, dt);
    camera.rotation.z = damp(camera.rotation.z, 0.5, 2.2, dt);
    camera.rotation.x = damp(camera.rotation.x, -0.25, 2.2, dt);
  }
  renderer.render(scene, camera);
}

async function boot() {
  initThree();
  makeTextures();
  buildWorld();
  buildCompass();
  bindInput();
  $('menuHigh').textContent = 'Skor tertinggi: ' + G.high;
  animate();

  await loadAllModels((frac, name, ok) => {
    $('loadBar').style.width = Math.round(6 + frac * 90) + '%';
    $('loadText').textContent = ok
      ? 'Model ' + name + ' dimuat...'
      : 'Model ' + name + ' memakai cadangan...';
  });
  placeProps();
  buildGun();
  gunGroup.visible = false;
  $('loadBar').style.width = '100%';
  toMenu();
}
boot();
