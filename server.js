const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ZNIBM OS Control Dashboard</title>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    body { font-family: Arial, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 520px; margin: 0 auto; background: #1e293b; border-radius: 12px; padding: 24px; box-shadow: 0 8px 24px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 8px; font-size: 22px; color: #38bdf8; }
    p { margin: 0 0 20px; font-size: 13px; color: #cbd5e1; }
    label { display: block; font-size: 13px; margin-bottom: 6px; color: #e2e8f0; }
    input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 15px; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; }
    button { padding: 12px; border: none; border-radius: 8px; background: #2563eb; color: #fff; font-size: 14px; font-weight: bold; cursor: pointer; }
    button:hover { background: #1d4ed8; }
    .warn { background: #d97706; }
    .warn:hover { background: #b45309; }
    .danger { background: #dc2626; }
    .danger:hover { background: #b91c1c; }
    .status { font-size: 13px; padding: 10px; border-radius: 8px; background: #0f172a; color: #4ade80; border: 1px solid #334155; }
  </style>
</head>
<body>
  <div class="card">
    <h1>ZNIBM OS Control Dashboard</h1>
    <p>TV ID daalein aur direct command bhejein</p>

    <label for="tvId">TV ID (Pairing Code)</label>
    <input id="tvId" type="text" placeholder="e.g. 5e85b27505f4ef85" />

    <div class="grid">
      <button onclick="sendCmd('volume_up')">Volume +</button>
      <button onclick="sendCmd('volume_down')">Volume -</button>
      <button onclick="sendCmd('mute')">Mute / Unmute</button>
      <button onclick="sendCmd('loop_toggle')">Loop On / Off</button>
      <button class="warn" onclick="sendCmd('rotate_0')">Rotate 0°</button>
      <button class="warn" onclick="sendCmd('rotate_90')">Rotate 90°</button>
      <button class="warn" onclick="sendCmd('rotate_180')">Rotate 180°</button>
      <button class="warn" onclick="sendCmd('rotate_270')">Rotate 270°</button>
      <button onclick="sendCmd('ott_enable')">OTT Enable</button>
      <button class="danger" onclick="sendCmd('ott_disable')">OTT Disable</button>
    </div>

    <div class="status" id="status">Status: Server Ready</div>
  </div>

  <script>
    const socket = io();
    function sendCmd(action) {
      const tvId = document.getElementById('tvId').value.trim();
      const status = document.getElementById('status');
      if (!tvId) {
        status.style.color = '#f87171';
        status.textContent = 'Error: Pehle TV ID daalein!';
        return;
      }
      socket.emit('send_command', { tvId: tvId, action: action });
      status.style.color = '#4ade80';
      status.textContent = 'Sent: ' + action + ' -> TV ID: ' + tvId;
    }
  </script>
</body>
</html>`);
});

io.on('connection', (socket) => {
  console.log('Device connected:', socket.id);

  socket.on('register_tv', (tvId) => {
    socket.join(tvId);
    console.log('TV registered:', tvId);
  });

  socket.on('send_command', (data) => {
    io.to(data.tvId).emit('tv_command', data.action);
    console.log('Command sent:', data.action, '->', data.tvId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server chal raha hai port:', PORT);
});
