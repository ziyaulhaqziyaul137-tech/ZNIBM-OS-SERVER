const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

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
  const entry = { time: new Date().toLocaleTimeString('en-IN'), text: text };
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
    csv += '"' + (p.time || '') + '","' + (p.tvId || '') + '","' + (p.name || '') + '","' + (p.amount || '') + '","' + (p.upiId || '') + '","' + (p.accountDetail || '') + '","' + (p.serialNo || '') + '","' + (p.customerId || '') + '"\n';
  });
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="znibm_payments.csv"');
  res.send(csv);
});

app.get('/', (req, res) => {
  res.send('<!DOCTYPE html>' +
'<html lang="hi">' +
'<head>' +
'  <meta charset="UTF-8" />' +
'  <meta name="viewport" content="width=device-width, initial-scale=1.0" />' +
'  <title>ZNIBM OS Master Control Dashboard</title>' +
'  <script src="/socket.io/socket.io.js"></script>' +
'  <style>' +
'    body { font-family: Arial, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 20px; }' +
'    .container { max-width: 960px; margin: auto; }' +
'    .card { background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 18px; margin-bottom: 16px; }' +
'    h2 { color: #58a6ff; margin: 0 0 10px; }' +
'    h3 { color: #8b949e; margin: 14px 0 8px; font-size: 13px; text-transform: uppercase; border-bottom: 1px solid #30363d; padding-bottom: 4px; }' +
'    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }' +
'    .stat-box { background: #0d1117; border: 1px solid #30363d; border-radius: 8px; padding: 14px; text-align: center; }' +
'    .stat-num { font-size: 28px; font-weight: bold; margin-top: 4px; }' +
'    .c-blue { color: #58a6ff; } .c-green { color: #3fb950; } .c-orange { color: #d29922; }' +
'    label { display: block; font-size: 13px; color: #8b949e; margin-top: 6px; }' +
'    input { width: 100%; padding: 9px; margin-top: 4px; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #fff; box-sizing: border-box; }' +
'    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 8px; }' +
'    .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }' +
'    button { padding: 10px; border: none; border-radius: 6px; color: #fff; font-weight: bold; cursor: pointer; font-size: 13px; }' +
'    .blue { background: #1f6feb; } .green { background: #238636; } .orange { background: #d29922; }' +
'    .red { background: #da3633; } .teal { background: #0f766e; } .warn { background: #9e6a03; } .danger { background: #b62324; }' +
'    button:hover { opacity: 0.9; }' +
'    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }' +
'    th, td { border: 1px solid #30363d; padding: 8px; text-align: left; }' +
'    th { background: #0d1117; color: #8b949e; }' +
'    .badge { padding: 3px 8px; border-radius: 12px; font-size: 11px; font-weight: bold; }' +
'    .online { background: #238636; color: #fff; } .offline { background: #da3633; color: #fff; }' +
'    #status { margin-top: 10px; padding: 10px; background: #0d1117; border-left: 4px solid #1f6feb; border-radius: 4px; color: #58a6ff; }' +
'    #log { max-height: 180px; overflow-y: auto; background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 10px; font-size: 12px; }' +
'    .log-line { padding: 3px 0; border-bottom: 1px solid #21262d; }' +
'  </style>' +
'</head>' +
'<body>' +
'  <div class="container">' +
'    <div class="card">' +
'      <h2>ZNIBM OS - Master Control Dashboard</h2>' +
'      <div class="stats">' +
'        <div class="stat-box"><div>Total TVs</div><div id="totalCount" class="stat-num c-blue">0</div></div>' +
'        <div class="stat-box"><div>Active (Online)</div><div id="activeCount" class="stat-num c-green">0</div></div>' +
'        <div class="stat-box"><div>Pending / Offline</div><div id="pendingCount" class="stat-num c-orange">0</div></div>' +
'      </div>' +
'    </div>' +
'    <div class="card">' +
'      <h3>Remote Control Panel</h3>' +
'      <label for="tvId">TV ID (Pairing Code)</label>' +
'      <input id="tvId" type="text" placeholder="e.g. 5c9b3759049af495" />' +
'      <h3>Volume & Power</h3>' +
'      <div class="grid4">' +
'        <button class="blue" onclick="sendCmd(\'volume_up\')">Volume +</button>' +
'        <button class="blue" onclick="sendCmd(\'volume_down\')">Volume -</button>' +
'        <button class="orange" onclick="sendCmd(\'mute\')">Mute / Unmute</button>' +
'        <button class="red" onclick="sendCmd(\'sleep_toggle\')">Sleep On / Off</button>' +
'      </div>' +
'      <h3>Brightness & Rotation</h3>' +
'      <div class="grid">' +
'        <button class="teal" onclick="sendCmd(\'brightness_up\')">Brightness +</button>' +
'        <button class="teal" onclick="sendCmd(\'brightness_down\')">Brightness -</button>' +
'      </div>' +
'      <div class="grid4">' +
'        <button class="warn" onclick="sendCmd(\'rotate_0\')">Rotate 0</button>' +
'        <button class="warn" onclick="sendCmd(\'rotate_90\')">Rotate 90</button>' +
'        <button class="warn" onclick="sendCmd(\'rotate_180\')">Rotate 180</button>' +
'        <button class="warn" onclick="sendCmd(\'rotate_270\')">Rotate 270</button>' +
'      </div>' +
'      <h3>Security & Anti-Uninstall</h3>' +
'      <div class="grid">' +
'        <button class="danger" onclick="sendCmd(\'kiosk_enable\')">Anti-Uninstall ON</button>' +
'        <button class="green" onclick="sendCmd(\'kiosk_disable\')">Anti-Uninstall OFF</button>' +
'      </div>' +
'      <div id="status">Status: Server Ready</div>' +
'    </div>' +
'    <div class="card">' +
'      <div style="display:flex; justify-content:space-between; align-items:center;">' +
'        <h3 style="border:none; margin:0;">Activity Log</h3>' +
'        <a href="/export-csv"><button class="blue" style="padding:6px 12px;">Export Payments CSV</button></a>' +
'      </div>' +
'      <div id="log" style="margin-top:8px;"></div>' +
'    </div>' +
'    <div class="card">' +
'      <h3>Connected TVs</h3>' +
'      <table>' +
'        <thead><tr><th>TV ID</th><th>Status</th><th>Last Command</th><th>Last Seen</th><th>Action</th></tr></thead>' +
'        <tbody id="deviceTable"><tr><td colspan="5">No TVs registered yet...</td></tr></tbody>' +
'      </table>' +
'    </div>' +
'  </div>' +
'  <script>' +
'    var socket = io();' +
'    function selectTV(id) { document.getElementById("tvId").value = id; }' +
'    function sendCmd(action) {' +
'      var tvId = document.getElementById("tvId").value.trim();' +
'      var status = document.getElementById("status");' +
'      if (!tvId) { status.style.color = "#f85149"; status.textContent = "Error: Pehle TV ID daalein!"; return alert("TV ID ya ALL daalein!"); }' +
'      socket.emit("send_command", { tvId: tvId, action: action });' +
'      status.style.color = "#3fb950"; status.textContent = "Sent: " + action + " -> TV ID: " + tvId;' +
'    }' +
'    socket.on("stats_update", function(data) {' +
'      document.getElementById("totalCount").textContent = data.total;' +
'      document.getElementById("activeCount").textContent = data.active;' +
'      document.getElementById("pendingCount").textContent = data.pending;' +
'      var tbody = document.getElementById("deviceTable");' +
'      if (!data.devices.length) { tbody.innerHTML = "<tr><td colspan=\\"5\\">No TVs registered yet...</td></tr>"; return; }' +
'      var html = "";' +
'      for (var i = 0; i < data.devices.length; i++) {' +
'        var d = data.devices[i];' +
'        var cls = d.status === "Online" ? "online" : "offline";' +
'        html += "<tr><td>" + d.id + "</td><td><span class=\\"badge " + cls + "\\">" + d.status + "</span></td><td>" + (d.lastCommand || "-") + "</td><td>" + (d.lastSeen || "-") + "</td><td><button class=\\"blue\\" style=\\"padding:4px 8px;\\" onclick=\\"selectTV(\x27" + d.id + "\x27)\\">Select</button></td></tr>";' +
'      }' +
'      tbody.innerHTML = html;' +
'    });' +
'    socket.on("log_init", function(logs) {' +
'      var logDiv = document.getElementById("log");' +
'      var html = "";' +
'      for (var i = 0; i < logs.length; i++) { html += "<div class=\\"log-line\\">[" + logs[i].time + "] " + logs[i].text + "</div>"; }' +
'      logDiv.innerHTML = html;' +
'    });' +
'    socket.on("log_update", function(entry) {' +
'      var logDiv = document.getElementById("log");' +
'      var div = document.createElement("div");' +
'      div.className = "log-line";' +
'      div.textContent = "[" + entry.time + "] " + entry.text;' +
'      logDiv.prepend(div);' +
'    });' +
'  </script>' +
'</body>' +
'</html>');
});

io.on('connection', (socket) => {
  console.log('Device connected:', socket.id);
  socket.emit('log_init', db.logs);
  broadcastState();

  socket.on('register_tv', (tvId) => {
    socket.tvId = tvId;
    socket.join(tvId);
    db.devices[tvId] = Object.assign({}, db.devices[tvId] || {}, {
      status: 'Online',
      pending: false,
      lastSeen: new Date().toLocaleTimeString('en-IN')
    });
    addLog('TV Connected: ' + tvId);
    broadcastState();
  });

  socket.on('send_command', (data) => {
    const tvId = data.tvId;
    const action = data.action;
    if (tvId === 'ALL') {
      io.emit('tv_command', action);
    } else {
      io.to(tvId).emit('tv_command', action);
      if (db.devices[tvId]) {
        db.devices[tvId].lastCommand = action;
        db.devices[tvId].lastSeen = new Date().toLocaleTimeString('en-IN');
      }
    }
    addLog('Command sent: ' + action + ' -> ' + tvId);
    broadcastState();
  });

  socket.on('disconnect', () => {
    if (socket.tvId && db.devices[socket.tvId]) {
      db.devices[socket.tvId].status = 'Offline';
      db.devices[socket.tvId].lastSeen = new Date().toLocaleTimeString('en-IN');
      addLog('TV Disconnected: ' + socket.tvId);
      broadcastState();
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('ZNIBM OS Server v2 running on port', PORT);
});
