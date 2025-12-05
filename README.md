<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    
    <style>
      :root { --bg:#060812; --muted:#9bb; --card:#072; }
      html,body{height:100%;margin:0;background:var(--bg);color:#e6f7ff;font-family:Inter,Segoe UI,Roboto,Arial,sans-serif}
      .wrap{display:flex;flex-direction:column;align-items:center;gap:12px;padding:18px}
      header{max-width:980px;text-align:center}
      #status{color:var(--muted);font-size:14px}
      #stage{position:relative;width:100%;max-width:1280px;height:720px;border-radius:10px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,0.6);background:linear-gradient(180deg,#07101a 0%, #02030a 100%)}
      canvas#glow{width:100%;height:100%;display:block}
      video#cam{display:none}
      footer{color:var(--muted);font-size:12px}
      .controls{position:absolute;left:12px;top:12px;background:rgba(0,0,0,0.25);backdrop-filter:blur(6px);padding:8px;border-radius:8px;color:#dff}
      .btn{background:transparent;border:1px solid rgba(255,255,255,0.08);padding:6px 10px;border-radius:6px;color:#dff;cursor:pointer}
    </style>
  </head>
  <body>
    <div class="wrap">
      <header>
        <div id="status">Allow camera access. Place your palm near the camera and hold steady for 5 seconds to create a mystical light.</div>
      </header>

      <div id="stage" aria-live="polite">
        <div class="controls">
          <button id="resetBtn" class="btn">Reset lights</button>
        </div>
        <canvas id="glow" width="1280" height="720"></canvas>
        <video id="cam" playsinline></video>
      </div>

      <footer>
        <small>Works locally over <strong>http://localhost</strong> or HTTPS. Camera access is required.</small>
      </footer>
    </div>

    <!-- MediaPipe Hands and CameraUtils -->
    <script src="https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js"></script>

    <!-- app script -->
    <script src="app.js" defer></script>
  </body>
</html>