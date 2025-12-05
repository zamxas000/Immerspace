// app.js — Canvas-based website version (no p5.js)
// MediaPipe Hands + canvas glow effect with 5s palm persistence

const PERSIST_MS = 3000; // milliseconds required to hold palm (3s trigger)
// Audio helper: will create a short "drop" sound when a light is spawned
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}
function playDrop(x) {
  try {
    ensureAudio();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const W = canvas ? (canvas.width / (devicePixelRatio || 1)) : 1280;
    const pan = Math.max(-1, Math.min(1, ((x || W/2) / W) * 2 - 1));

    // bright quick bell (sine sweep down)
    const o = audioCtx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(900, now);
    o.frequency.exponentialRampToValueAtTime(240, now + 0.18);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    const p = audioCtx.createStereoPanner();
    p.pan.setValueAtTime(pan, now);
    o.connect(g); g.connect(p); p.connect(audioCtx.destination);
    o.start(now); o.stop(now + 0.42);

    // soft low thump underneath for body
    const o2 = audioCtx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(120, now);
    const g2 = audioCtx.createGain();
    g2.gain.setValueAtTime(0.12, now);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    o2.connect(g2); g2.connect(audioCtx.destination);
    o2.start(now); o2.stop(now + 0.28);
  } catch (e) {
    console.warn('Audio playback failed', e);
  }
}

// Many browsers require a user gesture before audio can play. Add a
// one-time gesture listener to resume/unlock the AudioContext.
let audioUnlocked = false;
function tryUnlockAudio() {
  try {
    ensureAudio();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(() => {
        audioUnlocked = true;
        console.log('Audio unlocked');
      }).catch((e) => {
        console.warn('Audio unlock failed', e);
      });
    } else {
      audioUnlocked = true;
    }
  } catch (e) {
    console.warn('Audio unlock error', e);
  }
}

document.addEventListener('pointerdown', tryUnlockAudio, { once: true });
document.addEventListener('keydown', tryUnlockAudio, { once: true });

const videoEl = document.getElementById('cam');
const canvas = document.getElementById('glow');
const ctx = canvas.getContext('2d', { alpha: true });
const statusEl = document.getElementById('status');

let cameraStream = null;
let cameraUtil = null;
// trackers will hold currently-seen hands and their persistence state
let trackers = []; // {id, x, y, startTime|null, lastSeen, triggered}
let nextHandId = 1;
let lights = [];

const MATCH_DIST = 120; // px: max distance to match hands between frames

// --- Water simulation --------------------------------------------------
const water = (function(){
  // grid cell size in pixels (rendered scaled up)
  let cell = 8;
  let gw = 0, gh = 0;
  let map = [], mapPrev = [];
  let offCanvas = null, offCtx = null, imageData = null;
  let damping = 0.99;

  function init() {
    const W = Math.max(200, Math.round((canvas.width/devicePixelRatio) / cell));
    const H = Math.max(120, Math.round((canvas.height/devicePixelRatio) / cell));
    gw = W; gh = H;
    map = new Float32Array(gw*gh);
    mapPrev = new Float32Array(gw*gh);
    // offscreen canvas for smooth upscaling (avoids visible grid)
    offCanvas = document.createElement('canvas');
    offCanvas.width = gw; offCanvas.height = gh;
    offCtx = offCanvas.getContext('2d');
    imageData = offCtx.createImageData(gw, gh);
  }

  function resize() {
    init();
  }

  function disturbAt(px, py, radius=18, strength=600) {
    if (gw === 0) init();
    const W = canvas.width/devicePixelRatio;
    const H = canvas.height/devicePixelRatio;
    const cx = Math.floor((px / W) * gw);
    const cy = Math.floor((py / H) * gh);
    const r = Math.max(1, Math.round(radius / cell));
    for (let y = Math.max(1, cy-r); y < Math.min(gh-1, cy+r); y++) {
      for (let x = Math.max(1, cx-r); x < Math.min(gw-1, cx+r); x++) {
        const dx = x - cx; const dy = y - cy;
        const d = Math.sqrt(dx*dx + dy*dy);
        if (d <= r) {
          const idx = x + y*gw;
          mapPrev[idx] += (1 - (d / r)) * strength * (0.4 + Math.random()*0.6);
        }
      }
    }
  }

  function update() {
    if (gw === 0) init();
    // simple 2D wave propagation
    for (let y = 1; y < gh-1; y++) {
      let row = y*gw;
      for (let x = 1; x < gw-1; x++) {
        const idx = row + x;
        // average of neighbors
        const sum = mapPrev[idx-1] + mapPrev[idx+1] + mapPrev[idx-gw] + mapPrev[idx+gw];
        let v = (sum / 2) - map[idx];
        v *= damping;
        map[idx] = v;
      }
    }
    // swap buffers
    const tmp = mapPrev; mapPrev = map; map = tmp;
  }

  function render(ctx) {
    if (gw === 0) init();
    const W = canvas.width/devicePixelRatio;
    const H = canvas.height/devicePixelRatio;
    const sx = W / gw;
    const sy = H / gh;

    // render into offscreen ImageData for smooth scaling (removes grid look)
    const data = imageData.data;
    // fill pixel data
    for (let y = 0; y < gh; y++) {
      let row = y * gw;
      for (let x = 0; x < gw; x++) {
        const idx = row + x;
        const v = mapPrev[idx] || 0;
        const shade = Math.max(-1, Math.min(1, v * 0.0009));
        // base bluish tone slightly modulated
        let base = 28 + shade * -10;
        base = Math.max(6, Math.min(220, base));
        const r = Math.max(0, Math.min(255, Math.round(base + 6)));
        const g = Math.max(0, Math.min(255, Math.round(base + 12)));
        const b = Math.max(0, Math.min(255, Math.round(base + 44)));
        const off = (y * gw + x) * 4;
        data[off] = r;
        data[off+1] = g;
        data[off+2] = b;
        // alpha: stronger for larger disturbances — scale up opacity to simulate denser water
        const raw = 220 + Math.abs(shade) * 30;
        // scale factor to simulate requested higher opacity (will be clamped to 255)
        const a = Math.min(255, Math.round(raw * 1.75));
        data[off+3] = a;
      }
    }
    // put to offscreen and draw scaled with smoothing
    offCtx.putImageData(imageData, 0, 0);
    offCtx.imageSmoothingEnabled = true;
    ctx.drawImage(offCanvas, 0, 0, W, H);
    // overlay a subtle darkening layer to increase perceived opacity (water looks denser)
    ctx.fillStyle = 'rgba(6,12,28,0.36)';
    ctx.fillRect(0, 0, W, H);
  }

  // interactive handlers
  canvas.addEventListener('pointermove', (e)=>{
    if (e.pressure && e.pressure === 0) return; // only if touching
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left);
    const y = (e.clientY - rect.top);
    disturbAt(x, y, 28, 240);
  });
  canvas.addEventListener('pointerdown', (e)=>{
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left);
    const y = (e.clientY - rect.top);
    disturbAt(x, y, 44, 800);
  });

  // expose API
  return { init, resize, disturbAt, update, render };
})();

window.addEventListener('resize', () => water.resize());

// --- Seaweed ribbons (soft luminous lines that sway like seaweed) ------
const seaweed = (function(){
  let items = [];
  function makeItem(W, H) {
    const anchorX = Math.random() * W;
    // allow some seaweed to start a bit higher and with varied lengths
    const baseY = H * (0.75 + Math.random() * 0.22);
    const len = H * (0.14 + Math.random() * 0.30);
    const segs = 6 + Math.floor(Math.random() * 7);
    const hue = 140 + Math.random() * 100; // green-teal range
    // keep motion meditative: small, slow, gently varied
    const amp = 6 + Math.random() * 12; // sway amplitude (gentle)
    const speed = 0.06 + Math.random() * 0.14; // very slow per-stalk speed
    const phase = Math.random() * Math.PI * 2;
    const noisePhase = Math.random() * Math.PI * 2;
    const noiseSpeed = 0.00012 + Math.random() * 0.0006; // very subtle noise evolution
    return { anchorX, baseY, len, segs, hue, amp, speed, phase, noisePhase, noiseSpeed, wiggle: 0 };
  }
  function init() {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    // increase seaweed density for a lusher scene
    const count = Math.max(12, Math.round(W / 110));
    items = [];
    for (let i = 0; i < count; i++) items.push(makeItem(W, H));
  }
  function resize() { init(); }

  function disturbAt(px, py, strength = 1) {
    // nudge nearby seaweed phase/amp
    for (const s of items) {
      const dx = s.anchorX - px; const dy = s.baseY - py;
      const d = Math.hypot(dx, dy);
      if (d < 180) {
        s.phase += (Math.random() - 0.5) * 1.2 * strength;
        s.wiggle = Math.min(1.6, s.wiggle + 0.6 * strength);
      }
    }
  }

  function update(dt) {
    for (const s of items) {
      // advance base phase slowly and a very subtle noise phase for meditative motion
      s.phase += s.speed * dt * 0.9;
      s.noisePhase += s.noiseSpeed * dt * 60;
      // decay temporary wiggle
      s.wiggle *= 0.96;
    }
  }

  function render(ctx, time) {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'lighter';
    for (const s of items) {
      // build points along the ribbon
      const pts = [];
      for (let i = 0; i <= s.segs; i++) {
        const frac = i / s.segs;
        const y = s.baseY - frac * s.len;
        const sway = Math.sin(s.phase + s.noisePhase * 0.6 + frac * 3.2 + time * 0.00028) * (s.amp * (0.25 + frac)) * (1 + s.wiggle);
        const x = s.anchorX + sway;
        pts.push({x, y});
      }

      // draw a soft luminous stroke following pts
      // green seaweed gradient
      const grd = ctx.createLinearGradient(s.anchorX, s.baseY - s.len, s.anchorX, s.baseY);
      grd.addColorStop(0, `hsla(140,60%,30%,0.03)`);
      grd.addColorStop(0.6, `hsla(140,65%,45%,0.08)`);
      grd.addColorStop(1, `hsla(140,70%,60%,0.12)`);

      // thicker translucent glow
      ctx.strokeStyle = grd;
      ctx.lineWidth = 10;
  ctx.shadowBlur = 18;
  ctx.shadowColor = `hsla(140,70%,45%,0.08)`;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i-1];
        const cur = pts[i];
        const cx = (prev.x + cur.x) / 2;
        const cy = (prev.y + cur.y) / 2;
        ctx.quadraticCurveTo(prev.x, prev.y, cx, cy);
      }
      ctx.stroke();

      // thin bright edge
  ctx.shadowBlur = 6;
  ctx.strokeStyle = `hsla(140,85%,88%,0.12)`;
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i-1];
        const cur = pts[i];
        const cx = (prev.x + cur.x) / 2;
        const cy = (prev.y + cur.y) / 2;
        ctx.quadraticCurveTo(prev.x, prev.y, cx, cy);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  return { init, resize, disturbAt, update, render };
})();

window.addEventListener('resize', () => seaweed.resize());

// --- Thin white ribbons (many small swaying lines) --------------------
const ribbons = (function(){
  let items = [];
  function makeItem(W, H) {
    const x = Math.random() * W;
    const y0 = H * (0.15 + Math.random() * 0.7);
    const len = 60 + Math.random() * 280; // Longer ribbons
    const segs = 8 + Math.floor(Math.random() * 8);
    const phase = Math.random() * Math.PI * 2;
    const speed = 0.15 + Math.random() * 0.4; // Slightly slower movement
    const amp = 6 + Math.random() * 24; // More amplitude in movement
    const width = 0.8 + Math.random() * 2.0; // Slightly thicker ribbons
    const alpha = 0.06 + Math.random() * 0.14; // More opacity
    return {x, y0, len, segs, phase, speed, amp, width, alpha};
  }
  function init() {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    const count = Math.max(20, Math.round(W / 60)); // Increased number of ribbons
    items = [];
    for (let i = 0; i < count; i++) items.push(makeItem(W, H));
  }
  function resize() { init(); }
  function disturbAt(px, py, strength=1) {
    for (const r of items) {
      const dx = r.x - px, dy = r.y0 - py;
      const d = Math.hypot(dx, dy);
      if (d < 140) {
        r.phase += (Math.random() - 0.5) * 1.6 * strength;
        r.amp = Math.min(40, r.amp + 6 * strength);
      }
    }
  }
  function update(dt) {
    for (const r of items) {
      r.phase += r.speed * dt;
      r.amp *= 0.997;
    }
  }
  function render(ctx, time) {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of items) {
      const pts = [];
      for (let i = 0; i <= r.segs; i++) {
        const f = i / r.segs;
        const y = r.y0 - f * r.len;
        const sway = Math.sin(r.phase + f * 3.0 + time * 0.0012) * (r.amp * (0.2 + f * 0.9));
        const x = r.x + sway;
        pts.push({x,y});
      }
      ctx.lineWidth = r.width;
      // base white stroke
      ctx.strokeStyle = `rgba(255,255,255,${r.alpha})`;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i-1], p1 = pts[i];
        const cx = (p0.x + p1.x)/2, cy = (p0.y + p1.y)/2;
        ctx.quadraticCurveTo(p0.x, p0.y, cx, cy);
      }
      ctx.stroke();

      // overlay tinted glow from nearest light (if within range)
      if (lights && lights.length) {
        let bestDist = Infinity, bestHue = null;
        for (const L of lights) {
          const dx = L.x - r.x;
          const dy = (L.y) - r.y0;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) { bestDist = d; bestHue = L.hue; }
        }
        const influenceRadius = 220;
        if (bestHue !== null && bestDist < influenceRadius) {
          const inf = 1 - (bestDist / influenceRadius);
          // draw a subtle colored overlay stroke to make ribbons pick up light color
          ctx.lineWidth = r.width + 1.2;
          ctx.strokeStyle = `hsla(${bestHue},95%,75%,${Math.min(0.32, inf * 0.28)})`;
          ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i-1], p1 = pts[i];
            const cx = (p0.x + p1.x)/2, cy = (p0.y + p1.y)/2;
            ctx.quadraticCurveTo(p0.x, p0.y, cx, cy);
          }
          ctx.stroke();
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
  return { init, resize, disturbAt, update, render };
})();

window.addEventListener('resize', () => ribbons.resize());

// --- Meditative Tapeworms (slow-moving light beings) --------------------
const tapeworms = (function(){
  let worms = [];
  
  function makeWorm(W, H) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const segments = 15 + Math.floor(Math.random() * 8);
    const points = [];
    
    // Initialize segments in a gentle curve
    for (let i = 0; i < segments; i++) {
      const angle = (Math.random() * 0.5 + 0.75) * Math.PI; // Mostly upward
      const r = 2 + Math.random() * 3;
      points.push({
        x: x + Math.cos(angle) * r * i,
        y: y + Math.sin(angle) * r * i,
        vx: 0,
        vy: 0,
        phase: Math.random() * Math.PI * 2
      });
    }
    
    return {
      points,
      // Very slow, meditative movement
      speed: 0.15 + Math.random() * 0.2,
      // Slow, gentle wiggling
      wiggleSpeed: 0.2 + Math.random() * 0.3,
      wiggleAmount: 1.5 + Math.random() * 2,
      thickness: 2.5 + Math.random() * 2,
      // Target for smooth wandering
      targetX: x,
      targetY: y,
      // Time tracking
      age: 0,
      nextDirectionChange: 3000 + Math.random() * 4000, // Longer time between direction changes
      noisePhase: Math.random() * Math.PI * 2,
      noiseSpeed: 0.1 + Math.random() * 0.15 // Slower direction evolution
    };
  }

  function init() {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    const count = Math.max(5, Math.round(W / 240)); // Fewer worms for calmer scene
    worms = [];
    for (let i = 0; i < count; i++) {
      worms.push(makeWorm(W, H));
    }
  }
  
  function resize() { init(); }

  function update(dt) {
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    
    for (const worm of worms) {
      worm.age += dt * 1000;
      
      // Smooth directional changes using noise
      worm.noisePhase += worm.noiseSpeed * dt;
      const angleOffset = Math.sin(worm.noisePhase * 0.5) * Math.PI * 0.3;
      
      // Update direction occasionally with gentle transitions
      if (worm.age > worm.nextDirectionChange) {
        // Choose new target with preference for upward movement
        const angle = (Math.random() * 0.7 + 0.65) * Math.PI + angleOffset;
        const distance = 100 + Math.random() * 200;
        worm.targetX = worm.points[0].x + Math.cos(angle) * distance;
        worm.targetY = worm.points[0].y + Math.sin(angle) * distance;
        worm.nextDirectionChange = worm.age + 3000 + Math.random() * 4000;
      }
      
      // Move head (first point) with very smooth movement
      const head = worm.points[0];
      const dx = worm.targetX - head.x;
      const dy = worm.targetY - head.y;
      const dist = Math.hypot(dx, dy);
      
      if (dist > 1) {
        // Very gentle acceleration
        head.vx += (dx / dist) * worm.speed * dt * 30;
        head.vy += (dy / dist) * worm.speed * dt * 30;
      }
      
      // Strong damping for smooth motion
      head.vx *= Math.pow(0.95, dt * 60);
      head.vy *= Math.pow(0.95, dt * 60);
      
      // Update head position
      head.x += head.vx * dt;
      head.y += head.vy * dt;
      
      // Gentle bounds checking
      head.x = Math.max(20, Math.min(W - 20, head.x));
      head.y = Math.max(20, Math.min(H - 20, head.y));
      
      // Update body segments with smooth follow behavior
      for (let i = 1; i < worm.points.length; i++) {
        const point = worm.points[i];
        const prev = worm.points[i - 1];
        const spacing = 4; // Consistent segment spacing
        
        // Add very subtle sinusoidal motion
        point.phase += worm.wiggleSpeed * dt;
        const wiggleX = Math.sin(point.phase) * worm.wiggleAmount * (1 - i / worm.points.length);
        const wiggleY = Math.cos(point.phase * 0.7) * worm.wiggleAmount * (1 - i / worm.points.length);
        
        // Smooth follow with slight delay
        const targetX = prev.x + wiggleX;
        const targetY = prev.y + wiggleY;
        point.x += (targetX - point.x) * 0.08; // Very smooth following
        point.y += (targetY - point.y) * 0.08;
        
        // Maintain spacing gently
        const dx = point.x - prev.x;
        const dy = point.y - prev.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const scale = spacing / dist;
        point.x = prev.x + dx * scale;
        point.y = prev.y + dy * scale;
      }
    }
  }

  function render(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    
    for (const worm of worms) {
      // Draw main body with ethereal glow
      ctx.beginPath();
      ctx.moveTo(worm.points[0].x, worm.points[0].y);
      
      // Create smooth curve through points
      for (let i = 1; i < worm.points.length - 2; i++) {
        const xc = (worm.points[i].x + worm.points[i + 1].x) / 2;
        const yc = (worm.points[i].y + worm.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(worm.points[i].x, worm.points[i].y, xc, yc);
      }
      
      // Connect to last point
      const last = worm.points.length - 1;
      ctx.quadraticCurveTo(
        worm.points[last-1].x, 
        worm.points[last-1].y,
        worm.points[last].x,
        worm.points[last].y
      );
      
      // Large soft outer glow
      ctx.shadowBlur = 20;
      ctx.shadowColor = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = worm.thickness * 4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.stroke();
      
      // Medium glow layer
      ctx.shadowBlur = 10;
      ctx.lineWidth = worm.thickness * 2.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.stroke();
      
      // Core glow
      ctx.shadowBlur = 5;
      ctx.lineWidth = worm.thickness * 1.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.stroke();
      
      // Bright center
      ctx.shadowBlur = 2;
      ctx.lineWidth = worm.thickness * 0.8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.stroke();
    }
    
    ctx.restore();
  }

  return { init, resize, update, render };
})();

window.addEventListener('resize', () => tapeworms.resize());

function fitCanvasToContainer() {
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.round(rect.width * devicePixelRatio);
  canvas.height = Math.round(rect.height * devicePixelRatio);
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}

window.addEventListener('resize', () => fitCanvasToContainer());
fitCanvasToContainer();

// Initialize all components
water.init();
seaweed.init();
ribbons.init();
tapeworms.init();

// simple easing
function easeOutCubic(x) { return 1 - Math.pow(1 - x, 3); }

class Light {
  constructor(x, y, hue = Math.floor(Math.random() * 360)) {
    this.x = x; this.y = y;
    this.hue = hue; // hue for fluorescent color
  this.created = performance.now();
  this.lifetime = 60000; // ms (1 minute)
    this.particles = [];
  // meditative wandering parameters
  this.vx = 0;
  this.vy = 0;
  this.baseSpeed = 8 + Math.random() * 12; // px/sec
  this.noisePhase = Math.random() * Math.PI * 2;
  this.noiseSpeed = 0.15 + Math.random() * 0.25; // how quickly direction evolves
  this.lastUpdate = performance.now();
    for (let i = 0; i < 28; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r0 = 6 + Math.random() * 26;
      const sp = 0.1 + Math.random() * 1.7;
      this.particles.push({
        x: Math.cos(ang) * r0,
        y: Math.sin(ang) * r0,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp * (0.6 + Math.random() * 0.8),
        life: 800 + Math.random() * 1400,
        born: performance.now()
      });
    }
  }
  age() { return performance.now() - this.created; }
  alive() { return this.age() < this.lifetime; }
  update() {
    const now = performance.now();
    const dt = Math.max(0, (now - this.lastUpdate) / 1000);

    // meditative smooth wandering using slow sinusoidal/phase variation
    this.noisePhase += this.noiseSpeed * dt;
    const angle = Math.sin(this.noisePhase * 0.9) * Math.PI * 1.2 + Math.cos(this.noisePhase * 0.6) * 0.4;
    const targetVx = Math.cos(angle) * this.baseSpeed;
    const targetVy = Math.sin(angle) * this.baseSpeed;
    // smoothly approach target velocity
    const smoothK = 1 - Math.pow(0.001, dt); // frame-rate independent smoothing
    this.vx += (targetVx - this.vx) * smoothK;
    this.vy += (targetVy - this.vy) * smoothK;
    // update position
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // simple separation (avoid collisions) with other lights
    // push each light away slightly if they get too close
    const separationStrength = 240; // tune strength
    for (const other of lights) {
      if (other === this) continue;
      const dx = this.x - other.x;
      const dy = this.y - other.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      // desired minimum distance based on current visual size
      const desired = Math.max(36, (24 + (100 - 24) * easeOutCubic(Math.min(1, this.age()/this.lifetime))) * 0.9);
      if (dist < desired) {
        const push = (desired - dist) / desired * (separationStrength * dt);
        this.vx += (dx / dist) * push;
        this.vy += (dy / dist) * push;
      }
    }

    // keep inside canvas bounds with bounce
    const W = canvas.width / devicePixelRatio;
    const H = canvas.height / devicePixelRatio;
    const padding = 20;
    if (this.x < padding) { this.x = padding; this.vx = Math.abs(this.vx) * 0.6; }
    if (this.x > W - padding) { this.x = W - padding; this.vx = -Math.abs(this.vx) * 0.6; }
    if (this.y < padding) { this.y = padding; this.vy = Math.abs(this.vy) * 0.6; }
    if (this.y > H - padding) { this.y = H - padding; this.vy = -Math.abs(this.vy) * 0.6; }

    // update particles
    for (const p of this.particles) {
      const lifeT = (now - p.born) / p.life;
      p.x += p.vx * (1 + 0.5 * lifeT);
      p.y += p.vy * (1 + 0.5 * lifeT) - (now - p.born) / 1000 * 0.02;
    }
    this.lastUpdate = now;
  }
  draw(ctx) {
  const t = Math.min(1, this.age() / this.lifetime);
  // reduce glow size by half compared to previous design
  const baseR = 0.5 * (48 + (200 - 48) * easeOutCubic(t));
    const pulse = 10 * Math.sin((this.age() / 350) * Math.PI * 2);

    ctx.save();
    ctx.translate(this.x, this.y);

    // additive glow
    ctx.globalCompositeOperation = 'lighter';
    // softer large halos (more layers, lower alpha)
  const haloLayers = 12;
  // make halos much subtler
  const baseAlpha = Math.pow(1 - t, 1.35) * 0.22; // overall halo strength (reduced)
    for (let i = 0; i < haloLayers; i++) {
      const layerFrac = 1 - i / haloLayers;
      const alpha = baseAlpha * layerFrac * (0.9 - i * 0.02);
  const r = baseR * (1 + i * 0.14) + pulse * (1 - i * 0.08);
      const g = ctx.createRadialGradient(0,0,0,0,0,r);
  g.addColorStop(0, `hsla(${this.hue},90%,75%,${alpha})`);
  g.addColorStop(0.6, `hsla(${this.hue},85%,60%,${alpha*0.35})`);
      g.addColorStop(1, `rgba(8,10,12,0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.fill();
    }

    // corona dots (softer)
    for (let i = 0; i < 10; i++) {
      const ang = i * Math.PI * 2 / 10 + (this.age() / 6000);
      const rr = baseR * 0.62 + 6 * Math.sin(this.age() / 200 + i);
      const px = Math.cos(ang) * rr;
      const py = Math.sin(ang) * rr * 0.6;
  ctx.fillStyle = `hsla(${this.hue},100%,85%,${0.08 * (1 - t)})`;
      ctx.beginPath(); ctx.arc(px, py, 2 + (i % 2) * 1.5, 0, Math.PI * 2); ctx.fill();
    }

    // particles (more subtle)
    for (const p of this.particles) {
      const lifeFrac = Math.min(1, (performance.now() - p.born) / p.life);
      const alpha = (1 - lifeFrac) * 0.28 * (1 - t);
      ctx.fillStyle = `hsla(${this.hue},100%,85%,${alpha})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, 0.6 + 2 * (1 - lifeFrac), 0, Math.PI*2); ctx.fill();
    }

    // bright soft core using shadow blur for bloom
    ctx.save();
    // much softer core: lower blur and opacity
    ctx.shadowBlur = 20;
    ctx.shadowColor = `hsla(${this.hue},90%,80%,0.45)`;
    ctx.fillStyle = `hsla(${this.hue},90%,95%,${0.5 * (1 - t)})`;
    ctx.beginPath(); ctx.arc(0,0,10 + pulse * 0.4, 0, Math.PI*2); ctx.fill();
    ctx.restore();

    // (ripple effect intentionally removed for meditative movement)

    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
  }
}

function clearCanvas() {
  ctx.clearRect(0,0,canvas.width,canvas.height);
}

function renderLoop() {
  fitCanvasToContainer();
  // update and draw water background
  water.update();
  water.render(ctx);
  
  // update and render tapeworms with meditative movement
  const now = performance.now();
  tapeworms.update((now - (tapeworms._last || now)) / 1000);
  tapeworms._last = now;
  tapeworms.render(ctx);
  
  // seaweed update/render should sit above the water so it looks embedded in it
  seaweed.update((now - (seaweed._last || now)) / 1000);
  seaweed._last = now;
  seaweed.render(ctx, now);
  // thin white ribbons overlay (swaying lines)
  ribbons.update((now - (ribbons._last || now)) / 1000);
  ribbons._last = now;
  ribbons.render(ctx, now);

  // optional: draw faint mirrored video as backdrop
  if (videoEl && videoEl.readyState >= 2) {
    const w = canvas.width / devicePixelRatio;
    const h = canvas.height / devicePixelRatio;
    ctx.save();
    ctx.translate(w,0); ctx.scale(-1,1);
    // draw video faintly above water to blend camera with scene
    ctx.globalAlpha = 0.06;
    ctx.drawImage(videoEl, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // update and draw lights
  for (let i = lights.length - 1; i >= 0; i--) {
    const L = lights[i];
    if (!L.alive()) { lights.splice(i,1); continue; }
    L.update();
    L.draw(ctx);
  }

  requestAnimationFrame(renderLoop);
}

// MediaPipe onResults handler
function onResults(results) {
  const now = performance.now();
  const w = canvas.width / devicePixelRatio;
  const h = canvas.height / devicePixelRatio;

  // gather current palm centers (cap at 5)
  const centers = [];
  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    const maxHands = 5;
    for (let i = 0; i < Math.min(results.multiHandLandmarks.length, maxHands); i++) {
      const landmarks = results.multiHandLandmarks[i];
      const idx = [0,1,5,9,13,17];
      let ax = 0, ay = 0;
      for (const j of idx) { ax += landmarks[j].x; ay += landmarks[j].y; }
      ax /= idx.length; ay /= idx.length;
      const px = w - ax * w; // mirror X
      const py = ay * h;
      centers.push({x: px, y: py});
      // disturb water and nudge seaweed slightly at hand position for interactive effect
      water.disturbAt(px, py, 26, 220);
      seaweed.disturbAt(px, py, 1.2);
      ribbons.disturbAt(px, py, 1.0);
    }
  }

  // match centers to existing trackers (nearest within MATCH_DIST)
  const matchedTrackerIds = new Set();
  for (const c of centers) {
    let best = null;
    let bestDist = Infinity;
    for (const t of trackers) {
      const dx = t.x - c.x; const dy = t.y - c.y;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) { bestDist = d; best = t; }
    }
    if (best && bestDist <= MATCH_DIST) {
      // update tracker
      best.x = (best.x * 0.6) + (c.x * 0.4); // slight smoothing
      best.y = (best.y * 0.6) + (c.y * 0.4);
      if (!best.startTime) best.startTime = now;
      best.lastSeen = now;
      matchedTrackerIds.add(best.id);
      // check trigger
      if (!best.triggered && (now - best.startTime) >= PERSIST_MS) {
        best.triggered = true;
        // spawn with a random fluorescent hue
        const hue = Math.floor(Math.random() * 360);
        lights.push(new Light(best.x, best.y, hue));
        // subtle drop sound at palm center
        try { playDrop(best.x); } catch (e) { /* ignore audio failures */ }
        statusEl.textContent = `Mystical light created for hand ${best.id}!`;
        // after triggering, reset startTime so it requires re-hold to spawn again
        best.startTime = null;
      } else {
        if (!best.triggered) {
          const remain = Math.max(0, Math.round((PERSIST_MS - (now - best.startTime))/100)/10);
          statusEl.textContent = `Hand ${best.id} detected — ${remain}s to trigger`;
        }
      }
    } else {
      // create new tracker only if we haven't reached the 5-hand cap
      if (trackers.length < 5) {
        const newT = { id: nextHandId++, x: c.x, y: c.y, startTime: now, lastSeen: now, triggered: false };
        trackers.push(newT);
        statusEl.textContent = `New hand ${newT.id} detected — hold to create a light`;
        matchedTrackerIds.add(newT.id);
      } else {
        // ignore extra hands beyond 5
        statusEl.textContent = 'Detected more than 5 hands — extra hands are ignored.';
      }
    }
  }

  // mark trackers not matched this frame as not currently detected
  for (let i = trackers.length - 1; i >= 0; i--) {
    const t = trackers[i];
    if (!matchedTrackerIds.has(t.id)) {
      // if not seen recently, clear startTime and maybe remove if stale
      if ((now - t.lastSeen) > 600) {
        trackers.splice(i,1);
      } else {
        t.startTime = null;
      }
    }
  }

  // draw small markers for current centers
  for (const c of centers) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }
  if (centers.length === 0 && lights.length === 0) {
    statusEl.textContent = 'No hand detected. Allow camera and place your palm near the view.';
  }
}

// start camera and MediaPipe
async function start() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
    cameraStream = stream;
    videoEl.srcObject = stream;
    await videoEl.play();

  const hands = new Hands({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}` });
  // allow up to 5 hands (we also cap processing to 5)
  hands.setOptions({ maxNumHands: 5, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.6 });
    hands.onResults(onResults);

    cameraUtil = new Camera(videoEl, { onFrame: async () => { await hands.send({ image: videoEl }); }, width: 1280, height: 720 });
    cameraUtil.start();

    statusEl.textContent = 'Camera ready. Place your palm near the camera.';
    requestAnimationFrame(renderLoop);
  } catch (err) {
    console.error('Camera error', err);
    statusEl.textContent = 'Camera access denied or unavailable. Serve via http://localhost or HTTPS and allow the camera.';
  }
}

start();