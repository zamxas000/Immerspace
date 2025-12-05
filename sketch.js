// sketch.js
// p5.js + MediaPipe Hands example
// Detects a palm; if a palm is continuously present for >5s, spawns a mystical light at the palm center.

let videoElement;
let hands;
let camera;
let canvasW = 1280;
let canvasH = 720;

// detection timing
let detectionStart = null;
const PERSIST_MS = 5000; // 5 seconds
let triggered = false;
let triggerPos = null; // {x, y}

// visual light object
let light = null;

function setup() {
  // create a canvas inside the container
  const container = document.getElementById('container');
  const cnv = createCanvas(canvasW, canvasH);
  cnv.parent(container);
  pixelDensity(1);

  // create a hidden video element for MediaPipe camera
  videoElement = document.createElement('video');
  videoElement.style.display = 'none';
  videoElement.setAttribute('playsinline', '');
  document.body.appendChild(videoElement);

  // create MediaPipe Hands
  hands = new Hands({locateFile: (file) => {
    return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
  }});

  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.7,
    minTrackingConfidence: 0.6
  });

  hands.onResults(onHandsResults);

  // request camera and pipe to MediaPipe Camera util
  navigator.mediaDevices.getUserMedia({video: {width: canvasW, height: canvasH}, audio: false})
    .then((stream) => {
      videoElement.srcObject = stream;
      videoElement.play();

      camera = new Camera(videoElement, {
        onFrame: async () => {
          await hands.send({image: videoElement});
        },
        width: canvasW,
        height: canvasH
      });
      camera.start();
    })
    .catch((err) => {
      console.error('Camera error:', err);
      document.getElementById('status').innerText = 'Camera access denied or unavailable. Make sure you are using localhost/https and allow the camera.';
    });

  // initial ambient background
  noStroke();
}

function draw() {
  // deep dark background
  background(6, 8, 18);

  // mirror video frame faintly as background (low alpha)
  if (videoElement && videoElement.readyState >= 2) {
    push();
    translate(width, 0);
    scale(-1, 1); // mirror
    tint(255, 40);
    image(videoElement, 0, 0, width, height);
    pop();
  }

  // draw the mystical light if present
  if (light) {
    light.update();
    light.draw();
    if (light.dead) {
      light = null;
    }
  }

  // debug: show instruction / detection status
  push();
  fill(255, 220);
  textSize(14);
  textAlign(CENTER);
  const statusEl = document.getElementById('status');
  if (!videoElement || (videoElement && videoElement.srcObject == null)) {
    statusEl.innerText = 'Waiting for camera...';
  }
  pop();
}

function onHandsResults(results) {
  const now = Date.now();

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    // use the first hand
    const landmarks = results.multiHandLandmarks[0];

    // approximate palm center as average of landmarks 0(wrist), 1, 5, 9, 13, 17 (rough palm region)
    const idx = [0, 1, 5, 9, 13, 17];
    let ax = 0, ay = 0;
    for (let i of idx) {
      ax += landmarks[i].x;
      ay += landmarks[i].y;
    }
    ax /= idx.length;
    ay /= idx.length;

    // landmarks are normalized [0..1] with origin top-left in camera coordinates
    // Mirror X so it matches the canvas mirror used during drawing
    const px = width - ax * width;
    const py = ay * height;

    // detection persistence logic
    if (!detectionStart) {
      detectionStart = now;
      triggered = false;
    } else {
      // still detecting
      const elapsed = now - detectionStart;
      if (elapsed >= PERSIST_MS && !triggered) {
        // trigger mystical light
        triggered = true;
        triggerPos = { x: px, y: py };
        spawnLight(triggerPos.x, triggerPos.y);
        document.getElementById('status').innerText = 'Mystical light created! Move your hand to create another after it fades.';
      }
    }
    // continuously update small visual hint (not the created light)
    // show a small marker where palm is detected
    push();
    noStroke();
    fill(255, 180);
    ellipse(px, py, 14, 14);
    pop();
  } else {
    // no hand detected -> reset detection timer
    detectionStart = null;
    triggered = false;
  }
}

function spawnLight(x, y) {
  light = new MysticLight(x, y);
}

class MysticLight {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.age = 0;
    this.lifetime = 9000; // ms
    this.dead = false;
    this.created = Date.now();
    // choose a mystical color
    this.color = [120, 200, 255]; // cyan-ish

    // small particle sparks for more dynamic glow
    this.particles = [];
    for (let i = 0; i < 28; i++) {
      const ang = random(TWO_PI);
      const r0 = random(6, 32);
      const sp = random(0.1, 1.8);
      this.particles.push({
        x: cos(ang) * r0,
        y: sin(ang) * r0,
        vx: cos(ang) * sp,
        vy: sin(ang) * sp * random(0.6, 1.4),
        life: random(800, 2200),
        born: Date.now()
      });
    }
  }
  update() {
    this.age = Date.now() - this.created;
    if (this.age > this.lifetime) this.dead = true;

    // update particle motion
    const now = Date.now();
    for (let p of this.particles) {
      const dt = (now - p.born) / 1000.0;
      const lifeT = (now - p.born) / p.life;
      p.x += p.vx * (1 + 0.5 * lifeT);
      p.y += p.vy * (1 + 0.5 * lifeT) - dt * 0.02; // slight upward drift
    }
  }
  draw() {
    const t = constrain(this.age / this.lifetime, 0, 1);
    // base radius with easing and pulse
    const baseR = lerp(48, 200, easeOutCubic(t));
    const pulse = 10 * sin((this.age / 350) * TWO_PI);

    push();
    translate(this.x, this.y);
    blendMode(ADD);

    // large soft halos (multiple concentric soft ellipses)
    for (let i = 0; i < 8; i++) {
      const alpha = pow(1 - t, 1.2) * map(i, 0, 7, 140, 6);
      const r = baseR * (1 + i * 0.22) + pulse * (1 - i * 0.12);
      fill(this.color[0], this.color[1], this.color[2], alpha);
      ellipse(0, 0, r * 2, r * 2);
    }

    // flickering corona dots
    for (let i = 0; i < 10; i++) {
      const ang = i * TWO_PI / 10 + (this.age / 6000);
      const rr = baseR * 0.62 + 8 * sin(this.age / 200 + i);
      const px = cos(ang) * rr;
      const py = sin(ang) * rr * 0.6;
      fill(255, 240, 220, 60 * (1 - t));
      ellipse(px, py, 6 + (i % 2) * 4, 6 + (i % 2) * 4);
    }

    // particle sparks
    for (let p of this.particles) {
      const lifeFrac = constrain((Date.now() - p.born) / p.life, 0, 1);
      const alpha = (1 - lifeFrac) * 220 * (1 - t);
      fill(255, 230, 200, alpha);
      ellipse(p.x, p.y, 4 + 6 * (1 - lifeFrac), 4 + 6 * (1 - lifeFrac));
    }

    // bright luminous core
    fill(255, 255, 235, 255 * (1 - t));
    ellipse(0, 0, 40 + pulse * 0.8, 40 + pulse * 0.8);

    blendMode(BLEND);
    pop();
  }
}

// small easing helper
function easeOutCubic(x) {
  return 1 - pow(1 - x, 3);
}

// optional: handle window resize to keep canvas sized to window while preserving aspect
function windowResized() {
  // keep aspect; fit to available width but not larger than original
  const maxW = min(windowWidth - 40, canvasW);
  const newH = Math.round((maxW / canvasW) * canvasH);
  resizeCanvas(maxW, newH);
}