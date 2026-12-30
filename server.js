
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json());

const DATA_FILE = path.join(__dirname, 'znibm_data.json');

let db = {
  devices: {},
  logs: [],
  payments: []
};

if (fs.existsSync(DATA_FILE)) {
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    console.error('Data load error:', e);
  }
}

function saveDB() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
  } catch (e) {
    console.error('Data save error:', e);
  }
}

function addLog(text) {
  const entry = { time: new Date().toLocaleTimeString('en-IN'), text };
  db.logs.unshift(entry);
  if (db.logs.length > 100) db.logs.pop();
  saveDB();
  io.emit('log_update', entry);
}

function broadcastState() {
  const list = Object.entries(db.devices).map(([id, d]) => ({ id, ...d }));
  const total = list.length;
  const active = list.filter(d => d.status === 'Online').length;
  const pending = list.filter(d => d.status !== 'Online' || d.pending).length;
  io.emit('stats_update', { total, active, pending, devices: list });
}

app.get('/export-csv', (req, res) => {
  let csv = 'Time,TV ID,Name,Amount,UPI ID,Account Detail,Serial No,Customer ID\n';
  db.payments.forEach(p => {
    csv += "${p.time}","${p.tvId}","${p.name}","${p.amount}","${p.upiId}","${p.accountDetail}","${p.serialNo}","${p.customerId}"\n;
  });
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="znibm_payments.csv"');
  res.send(csv);
});

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ZNIBM OS Master Control Dashboard</title>
  <style>
    body { font-family: Arial, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 16px; }
    .container { max-width: 960px; margin: auto; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 18px; margin-bottom: 16px; }
    h2 { color: #58a6ff; margin: 0 0 10px; }
    h3 { color: #8b949e; margin: 14px 0 8px; font-size: 13px; text-transform: uppercase; border-bottom: 1px solid #30363d; padding-bottom: 4px; }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .stat-box { background: #0d1117; border: 1px solid #30363d; border-radius: 8px; padding: 14px; text-align: center; }
    .stat-num { font-size: 28px; font-weight: bold; margin-top: 4px; }
    .c-blue { color: #58a6ff; }
    .c-green { color: #3fb950; }
    .c-orange { color: #d29922; }
    label { display: block; font-size: 12px; color: #8b949e; margin-top: 8px; }
    input { width: 100%; padding: 9px; margin-top: 4px; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #fff; box-sizing: border-box; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 8px; }
    .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 8px; }
    .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }
    button { padding: 10px; border: none; border-radius: 6px; color: #fff; font-weight: bold; cursor: pointer; font-size: 13px; }
    .blue { background: #1f6feb; }
    .green { background: #238636; }
    .orange { background: #d29922; }
    .red { background: #da3633; }
    .purple { background: #8957e5; }
    .teal { background: #0f766e; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    th, td { border: 1px solid #30363d; padding: 8px; text-align: left; }
    th { background: #0d1117; color: #8b949e; }
    .badge { padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: bold; }
    .online { background: #238636; color: #fff; }
    .offline { background: #da3633; color: #fff; }
    #status { margin-top: 10px; padding: 10px; background: #0d1117; border-left: 4px solid #3fb950; font-size: 13px; color: #3fb950; }
    #log { max-height: 180px; overflow-y: auto; background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 10px; font-size: 12px; }
    .log-item { padding: 3px 0; border-bottom: 1px solid #21262d; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <h2>ZNIBM OS — Master Control & Real-Time Dashboard</h2>
      <div class="stats">
        <div class="stat-box"><div>Total Quantity</div><div id="totalCount" class="stat-num c-blue">0</div></div>
        <div class="stat-box"><div>Active (Online)</div><div id="activeCount" class="stat-num c-green">0</div></div>
        <div class="stat-box"><div>Pending / Offline</div><div id="pendingCount" class="stat-num c-orange">0</div></div>
      </div>
      <h3>Real-Time TV Status</h3>
      <table>
        <thead><tr><th>TV ID</th><th>Status</th><th>Last Command</th><th>Last Seen</th><th>Action</th></tr></thead>
        <tbody id="deviceTable"><tr><td colspan="5">No TVs registered yet...</td></tr></tbody>
      </table>
    </div>

    <div class="card">
      <label>Target TV ID (या सभी TV के लिए ALL लिखें)</label>
      <input id="tvId" value="5e85b27505f4ef85" placeholder="TV ID या ALL" />

      <h3>Volume, Brightness & Security Lock</h3>
      <div class="grid4">
        <button class="blue" onclick="sendCmd('volume_up')">Volume +</button>
        <button class="blue" onclick="sendCmd('volume_down')">Volume -</button>
        <button class="blue" onclick="sendCmd('mute')">Mute / Unmute</button>
        <button class="purple" onclick="sendCmd('loop_toggle')">Loop On / Off</button>
      </div>
      <div class="grid">
        <button class="teal" onclick="sendCmd('brightness_down')">Brightness - (कम)</button>
        <button class="teal" onclick="sendCmd('brightness_up')">Brightness + (ज़्यादा)</button>
      </div>
      <div class="grid">
        <button class="red" onclick="sendCmd('lock_screen')">Lock TV (Payment Due)</button>
        <button class="green" onclick="sendCmd('unlock_screen')">Unlock TV</button>
      </div>

      <h3>Screen Rotation</h3>
      <div class="grid4">
        <button class="orange" onclick="sendCmd('rotate_0')">Rotate 0°</button>
        <button class="orange" onclick="sendCmd('rotate_90')">Rotate 90°</button>
        <button class="orange" onclick="sendCmd('rotate_180')">Rotate 180°</button>
        <button class="orange" onclick="sendCmd('rotate_270')">Rotate 270°</button>
      </div>

      <h3>Media Control</h3>
      <div class="grid3">
        <button class="green" onclick="sendCmd('play')">Play</button>
        <button class="orange" onclick="sendCmd('pause')">Pause</button>
        <button class="red" onclick="sendCmd('stop')">Stop</button>
        <button class="blue" onclick="sendCmd('reverse')">Reverse (-10s)</button>
        <button class="blue" onclick="sendCmd('forward')">Forward (+10s)</button>
        <button class="blue" onclick="sendCmd('next')">Next</button>
      </div>

      <h3>Video Download & Play (MP4 Link)</h3>
      <input id="videoUrl" placeholder="https://example.com/video.mp4" />
      <div class="grid">
        <button class="green" onclick="sendVideo('download_video')">Download & Save to TV</button>
        <button class="blue" onclick="sendVideo('play_video')">Play Video URL</button>
      </div>

      <h3>UPI / Account / Customer Details (QR on TV)</h3>
      <div class="grid3">
        <div><label>Name</label><input id="custName" placeholder="Shop / Customer Name" /></div>
        <div><label>Amount (₹)</label><input id="amount" placeholder="500" /></div>
        <div><label>UPI ID</label><input id="upiId" placeholder="example@upi" /></div>
        <div><label>Account Detail</label><input id="accountDetail" placeholder="A/C No & IFSC" /></div>
        <div><label>Serial Number</label><input id="serialNo" placeholder="SN-00123" /></div>
        <div><label>Customer ID</label><input id="customerId" placeholder="CUST-101" /></div>
      </div>
      <div class="grid">
        <button class="green" onclick="sendPayment()">Send QR & Details to TV</button>
        <button class="red" onclick="sendCmd('clear_qr')">Hide QR / Payment</button>
      </div>

      <div id="status">Status: Server Ready</div>
    </div>

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3 style="border:none; margin:0;">Activity Log (Online + Offline Stored)</h3>
        <a href="/export-csv"><button class="blue" style="padding:6px 12px;">Export Payments CSV</button></a>
      </div>
      <div id="log" style="margin-top:8px;"></div>
    </div>
  </div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    function selectTV(id) { document.getElementById('tvId').value = id; }
    function setStatus(msg) { document.getElementById('status').textContent = msg; }

    function sendCmd(action) {
      const tvId = document.getElementById('tvId').value.trim();
      if (!tvId) return alert('TV ID ya ALL daalein!');
      socket.emit('send_command', { tvId, action });
      setStatus('Sent: ' + action + ' -> ' + tvId);
    }
    function sendVideo(type) {
      const tvId = document.getElementById('tvId').value.trim();
      const url = document.getElementById('videoUrl').value.trim();
      if (!tvId || !url) return alert('TV ID aur Video URL daalein!');
      socket.emit('send_command', { tvId, action: type, url });
      setStatus('Sent: ' + type + ' -> ' + tvId);
    }
    function sendPayment() {
      const tvId = document.getElementById('tvId').value.trim();
      if (!tvId) return alert('TV ID ya ALL daalein!');
      const payload = {
        tvId,
        action: 'show_payment',
        name: document.getElementById('custName').value.trim(),
        amount: document.getElementById('amount').value.trim(),
        upiId: document.getElementById('upiId').value.trim(),
        accountDetail: document.getElementById('accountDetail').value.trim(),
        serialNo: document.getElementById('serialNo').value.trim(),
        customerId: document.getElementById('customerId').value.trim()
      };
      socket.emit('send_command', payload);
      setStatus('Sent Payment QR: ₹' + (payload.amount || '0') + ' -> ' + tvId);
    }

    socket.on('stats_update', (data) => {
      document.getElementById('totalCount').textContent = data.total;
      document.getElementById('activeCount').textContent = data.active;
      document.getElementById('pendingCount').textContent = data.pending;
      const tbody = document.getElementById('deviceTable');
      if (!data.devices.length) {
        tbody.innerHTML = '<tr><td colspan="5">No TVs registered yet...</td></tr>';
        return;
      }
      tbody.innerHTML = data.devices.map(d => \`
        <tr>
          <td><b>\${d.id}</b></td>
          <td><span class="badge \${d.status === 'Online' ? 'online' : 'offline'}">\${d.status}</span></td>
          <td>\${d.lastCommand || '-'}</td>
          <td>\${d.lastSeen || '-'}</td>
          <td><button class="blue" style="padding:4px 8px;" onclick="selectTV('\${d.id}')">Select</button></td>
        </tr>\`).join('');
    });

    socket.on('log_init', (logs) => {
      const logDiv = document.getElementById('log');
      logDiv.innerHTML = logs.map(l => '<div class="log-item">[' + l.time + '] ' + l.text + '</div>').join('');
    });
    socket.on('log_update', (entry) => {
      const logDiv = document.getElementById('log');
      const div = document.createElement('div');
      div.className = 'log-item';
      div.textContent = '[' + entry.time + '] ' + entry.text;
      logDiv.prepend(div);
    });
  </script>
</body>
</html>`);
});

io.on('connection', (socket) => {
  socket.emit('log_init', db.logs);
  broadcastState();

  socket.on('register_tv', (tvId) => {
    socket.tvId = tvId;
    socket.join(tvId);
    db.devices[tvId] = {
      ...(db.devices[tvId] || {}),
      status: 'Online',
      pending: false,
      lastSeen: new Date().toLocaleTimeString('en-IN')
    };
    addLog('TV Connected: ' + tvId);
    broadcastState();
  });

  socket.on('send_command', (data) => {
    if (!data || !data.tvId) return;
    if (data.action === 'show_payment') {
      db.payments.unshift({
        time: new Date().toLocaleString('en-IN'),
        tvId: data.tvId,
        name: data.name || '',
        amount: data.amount || '',
        upiId: data.upiId || '',
        accountDetail: data.accountDetail || '',
        serialNo: data.serialNo || '',
        customerId: data.customerId || ''
      });
      saveDB();
    }
    if (data.tvId.toUpperCase() === 'ALL') {
      io.emit('tv_command', data);
      addLog('Broadcast ALL -> ' + data.action);
    } else {
      io.to(data.tvId).emit('tv_command', data);
      if (db.devices[data.tvId]) {
        db.devices[data.tvId].lastCommand = data.action;
        db.devices[data.tvId].lastSeen = new Date().toLocaleTimeString('en-IN');
      }
      addLog('Command -> ' + data.tvId + ' : ' + data.action);
    }
    broadcastState();
  });

  socket.on('tv_ack', (msg) => {
    addLog('TV ACK: ' + msg);
  });

  socket.on('disconnect', () => {
    if (socket.tvId && db.devices[socket.tvId]) {
      db.devices[socket.tvId].status = 'Offline';
      db.devices[socket.tvId].pending = true;
      db.devices[socket.tvId].lastSeen = new Date().toLocaleTimeString('en-IN');
      addLog('TV Offline: ' + socket.tvId);
      broadcastState();
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('ZNIBM OS Master Server running on port ' + PORT));
