const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 5e7 // 50 MB max file size support
});

app.use(express.json({ limit: '50mb' }));

const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
app.use('/uploads', express.static(UPLOAD_DIR));

const DATA_FILE = path.join(__dirname, 'znibm_data.json');

let db = {
  devices: {},
  logs: [],
  payments: [],
  config: { targetTotalTvs: 5000 }
};

if (fs.existsSync(DATA_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    Object.assign(db, loaded);
    if (!db.config) db.config = { targetTotalTvs: 5000 };
    if (!db.devices) db.devices = {};
    if (!db.payments) db.payments = [];
    if (!db.logs) db.logs = [];
  } catch (e) {
    console.error('Data load error:', e);
  }
}

function saveData() {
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
  io.emit('log_update', entry);
  saveData();
}

function getDisplayModeFromRotation(rotation) {
  const r = Number(rotation) || 0;
  return (r === 90 || r === 270) ? 'vertical' : 'display';
}

function broadcastState() {
  const devices = Object.values(db.devices);
  const online = devices.filter(d => d.online).length;
  const verticalOnline = devices.filter(d => d.online && d.mode === 'vertical').length;
  const displayOnline = devices.filter(d => d.online && d.mode !== 'vertical').length;
  const verticalTotal = devices.filter(d => d.mode === 'vertical').length;
  const displayTotal = devices.filter(d => d.mode !== 'vertical').length;

  io.emit('state_update', {
    devices,
    online,
    offline: devices.length - online,
    total: devices.length,
    verticalOnline,
    displayOnline,
    verticalTotal,
    displayTotal,
    target: db.config.targetTotalTvs || 5000,
    payments: db.payments
  });
}

function buildUpiQrUrl(upi, name, amount, note) {
  const upiLink =
    'upi://pay?pa=' + encodeURIComponent(upi || '') +
    '&pn=' + encodeURIComponent(name || 'ZNIBM OS') +
    '&am=' + encodeURIComponent(amount || '0') +
    '&tn=' + encodeURIComponent(note || 'TV EMI Payment') +
    '&cu=INR';
  return 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(upiLink);
}

function checkEmiDue() {
  const today = new Date().toISOString().split('T')[0];
  Object.values(db.devices).forEach(d => {
    const emi = d.emi;
    if (!emi || emi.completed) return;
    const dueDate = emi.nextDueDate || emi.firstDueDate;
    if (dueDate && today >= dueDate && !emi.locked) {
      emi.locked = true;
      const qrUrl = buildUpiQrUrl(emi.upi, emi.customerName, emi.amount, 'EMI ' + ((emi.paidInstallments || 0) + 1) + '/' + (emi.totalInstallments || 6));
      io.to(d.id).emit('command', {
        action: 'show_qr:' + qrUrl,
        meta: { name: emi.customerName || '', amount: emi.amount || '', note: 'EMI Due - Scan to Unlock TV' }
      });
      addLog('Auto EMI QR LOCK sent to TV: ' + d.id + ' (Due: ' + dueDate + ')');
      saveData();
      broadcastState();
    }
  });
}
setInterval(checkEmiDue, 60 * 60 * 1000);

app.post('/upload', (req, res) => {
  try {
    const { filename, dataUrl, tvId } = req.body;
    if (!filename || !dataUrl) return res.status(400).json({ error: 'File missing' });
    const base64Data = dataUrl.split(',')[1];
    if (!base64Data) return res.status(400).json({ error: 'Invalid file data' });
    const safeName = Date.now() + '' + filename.replace(/[^a-zA-Z0-9.-]/g, '_');
    const filePath = path.join(UPLOAD_DIR, safeName);
    fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
    const host = req.get('host');
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const fileUrl = protocol + '://' + host + '/uploads/' + safeName;

    if (tvId) {
      const action = 'open_url:' + fileUrl;
      if (tvId === 'ALL') {
        io.emit('command', { action, filename: safeName });
        addLog('Uploaded & sent to ALL: ' + safeName);
      } else {
        io.to(tvId).emit('command', { action, filename: safeName });
        if (db.devices[tvId]) db.devices[tvId].lastCommand = 'file:' + filename;
        addLog('Uploaded & sent to ' + tvId + ': ' + safeName);
      }
      broadcastState();
    }
    res.json({ ok: true, url: fileUrl, filename: safeName });
  } catch (e) {
    console.error('Upload error:', e);
    res.status(500).json({ error: 'Upload failed' });
  }  
});
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>ZNIBM OS Master Control Dashboard</title>
<script src="/socket.io/socket.io.js"></script>
<style>
  body { background: #0d1117; color: #e6edf3; font-family: Arial, sans-serif; margin: 0; padding: 16px; }
  h1 { color: #d4af37; text-align: center; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 14px; }
  .stat { font-size: 26px; font-weight: bold; color: #3fb950; }
  .gold { color: #d4af37; }
  .blue { color: #58a6ff; }
  input, button, select { padding: 8px 10px; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #fff; margin: 4px 2px; }
  button { cursor: pointer; font-weight: bold; }
  .btn-blue { background: #1f6feb; border: none; }
  .btn-green { background: #238636; border: none; }
  .btn-red { background: #da3633; border: none; }
  .btn-gold { background: #b08800; border: none; }
  .tab-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .tab-btn { background: #21262d; border: 1px solid #30363d; color: #e6edf3; padding: 10px 16px; border-radius: 6px; }
  .tab-btn.active { background: #d4af37; color: #000; border-color: #d4af37; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
  th, td { border: 1px solid #30363d; padding: 8px; text-align: left; }
  th { background: #21262d; color: #d4af37; }
  .online { color: #3fb950; font-weight: bold; }
  .offline { color: #f85149; }
  .log-box { max-height: 220px; overflow-y: auto; font-family: monospace; font-size: 12px; background: #010409; padding: 10px; border-radius: 6px; }
  .log-line { margin-bottom: 4px; border-bottom: 1px solid #161b22; padding-bottom: 2px; }
  #qrBox { text-align: center; margin-top: 10px; }
  label { font-size: 12px; color: #8b949e; display: inline-block; margin-top: 6px; }
</style>
</head>
<body>
<h1>ZNIBM OS - Master Control Dashboard</h1>

<div class="grid">
  <div class="card"><div>Target Total TVs</div><div class="stat gold" id="targetTvs">5000</div></div>
  <div class="card"><div>Total Active (Online)</div><div class="stat" id="onlineTvs">0</div></div>
  <div class="card"><div>Vertical Signage (90°/270°)</div><div class="stat gold" id="verticalTvs">0</div></div>
  <div class="card"><div>Digital Display / Android TV</div><div class="stat blue" id="displayTvs">0</div></div>
  <div class="card"><div>Offline TVs</div><div class="stat" style="color:#f85149" id="offlineTvs">0</div></div>
</div>

<div class="card" style="margin-bottom:16px">
  <h3 class="gold" style="margin-top:0">1. Remote Control Panel</h3>
  <input id="tvId" placeholder="TV ID ya ALL likhein" style="width:240px">
  <span id="status" style="margin-left:10px;color:#3fb950">Status: Ready</span>
  <div style="margin-top:8px">
    <button class="btn-blue" onclick="sendCmd('volume_up')">Volume +</button>
    <button class="btn-blue" onclick="sendCmd('volume_down')">Volume -</button>
    <button class="btn-gold" onclick="sendCmd('mute')">Mute / Unmute</button>
    <button class="btn-red" onclick="sendCmd('sleep_toggle')">Power / Sleep</button>
    <button class="btn-green" onclick="sendCmd('brightness_up')">Brightness +</button>
    <button class="btn-green" onclick="sendCmd('brightness_down')">Brightness -</button>
  </div>
  <div style="margin-top:8px">
    <button class="btn-gold" onclick="sendCmd('rotate_0')">Rotate 0° (Display)</button>
    <button class="btn-gold" onclick="sendCmd('rotate_90')">Rotate 90° (Vertical)</button>
    <button class="btn-gold" onclick="sendCmd('rotate_180')">Rotate 180° (Display)</button>
    <button class="btn-gold" onclick="sendCmd('rotate_270')">Rotate 270° (Vertical)</button>
    <button class="btn-gold" onclick="sendCmd('rotate_360')">Rotate 360° (Display)</button>
  </div>
  <div style="margin-top:8px">
    <button class="btn-red" onclick="sendCmd('kiosk_enable')">Anti-Uninstall ON</button>
    <button class="btn-green" onclick="sendCmd('kiosk_disable')">Anti-Uninstall OFF</button>
    <button class="btn-green" onclick="sendCmd('ott_enable')">OTT / YouTube ON</button>
    <button class="btn-red" onclick="sendCmd('ott_disable')">OTT / YouTube OFF</button>
  </div>
</div>

<div class="card" style="margin-bottom:16px">
  <h3 class="gold" style="margin-top:0">2. Universal Media: YouTube URL + Downloaded File (Video / Image / PDF / Font)</h3>
  <div>
    <input id="castUrl" placeholder="YouTube, Video, Image, PDF ya koi URL paste karein..." style="width:65%;max-width:520px">
    <button class="btn-blue" onclick="castVideo()">Play URL</button>
    <button class="btn-green" onclick="sendCmd('media_play')">Play</button>
    <button class="btn-gold" onclick="sendCmd('media_pause')">Pause</button>
    <button class="btn-red" onclick="sendCmd('media_stop')">Stop</button>
  </div>
  <div style="margin-top:10px;border-top:1px solid #30363d;padding-top:10px">
    <label>Laptop / Hard Disk se File Select karein (Video, Photo, Image, PDF, Font):</label><br>
    <input type="file" id="localFile" accept="video/,image/,.pdf,.ttf,.otf,.woff,.woff2,/">
    <button class="btn-green" onclick="uploadAndPlay()">Upload & Show on TV</button>
    <span id="uploadStatus" style="margin-left:10px;font-size:12px;color:#d4af37"></span>
  </div>
</div>
<div class="grid">
  <div class="card">
    <h3 class="gold" style="margin-top:0">3. EMI Lock (45-Day Cycle / 9 Months / 2 Break Dates)</h3>
    <input id="eTvId" placeholder="TV ID (upar se Select karein)"><br>
    <input id="eName" placeholder="Customer Name"><br>
    <input id="ePhone" placeholder="Mobile Number"><br>
    <input id="eAmount" placeholder="EMI Amount (INR)"><br>
    <input id="eUpi" placeholder="UPI ID (e.g. name@upi)"><br>
    <label>1st Due Date (Pehla Break):</label><br>
    <input type="date" id="eFirstDate"><br>
    <label>2nd Due Date (Dusra Break - optional):</label><br>
    <input type="date" id="eSecondDate"><br>
    <input id="eCycle" type="number" value="45" placeholder="Cycle Days (e.g. 45)" style="width:120px">
    <input id="eMonths" type="number" value="9" placeholder="Total Months (e.g. 9)" style="width:120px"><br>
    <button class="btn-blue" onclick="saveEmi()">Save EMI Plan</button>
    <button class="btn-red" onclick="showQrNow()">Show QR Now (Test)</button>
    <button class="btn-green" onclick="markEmiPaid()">Mark Paid / Hide QR</button>
    <button class="btn-gold" onclick="exportCSV()">Export CSV</button>
    <div id="qrBox"></div>
  </div>
  <div class="card">
    <h3 class="gold" style="margin-top:0">Activity Log</h3>
    <div class="log-box" id="log"></div>
  </div>
</div>

<div class="card">
  <h3 class="gold" style="margin-top:0">4. Separate Dashboards (1 - 5000+ TVs)</h3>
  <div class="tab-bar">
    <button class="tab-btn active" id="tab-all" onclick="setModeTab('all')">All TVs (<span id="cnt-all">0</span>)</button>
    <button class="tab-btn" id="tab-vertical" onclick="setModeTab('vertical')">Vertical Signage (<span id="cnt-vertical">0</span>)</button>
    <button class="tab-btn" id="tab-display" onclick="setModeTab('display')">Android TV / Digital Display (<span id="cnt-display">0</span>)</button>
  </div>
  <input id="searchTv" placeholder="Search TV ID..." oninput="filterTvs()">
  <table>
    <thead><tr><th>#</th><th>TV ID</th><th>Mode / Rotation</th><th>Model</th><th>Status</th><th>Active OTT / App</th><th>EMI Status</th><th>Action</th></tr></thead>
    <tbody id="tvTable"></tbody>
  </table>
</div>

<script>
var socket = io();
var allDevices = [];
var allPayments = [];
var currentTab = 'all';

function setModeTab(tab) {
  currentTab = tab;
  document.getElementById('tab-all').classList.remove('active');
  document.getElementById('tab-vertical').classList.remove('active');
  document.getElementById('tab-display').classList.remove('active');
  document.getElementById('tab-' + tab).classList.add('active');
  filterTvs();
}

function sendCmd(action) {
  var tvId = document.getElementById('tvId').value.trim();
  var status = document.getElementById('status');
  if (!tvId) {
    status.style.color = '#f85149';
    status.textContent = 'Error: Pehle TV ID ya ALL daalein!';
    return alert('TV ID ya ALL daalein!');
  }
  socket.emit('send_command', { tvId: tvId, action: action });
  status.style.color = '#3fb950';
  status.textContent = 'Sent: ' + action + ' -> ' + tvId;
}

function castVideo() {
  var url = document.getElementById('castUrl').value.trim();
  if (!url) return alert('URL paste karein!');
  if (url.indexOf('http') !== 0) url = 'https://' + url;
  sendCmd('open_url:' + url);
}

function uploadAndPlay() {
  var tvId = document.getElementById('tvId').value.trim();
  if (!tvId) return alert('Pehle upar TV ID ya ALL daalein!');
  var fileInput = document.getElementById('localFile');
  if (!fileInput.files || !fileInput.files[0]) return alert('Pehle file select karein!');
  var file = fileInput.files[0];
  var st = document.getElementById('uploadStatus');
  st.textContent = 'Uploading ' + file.name + '...';
  var reader = new FileReader();
  reader.onload = function(e) {
    fetch('/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, dataUrl: e.target.result, tvId: tvId })
    }).then(function(r){ return r.json(); }).then(function(res) {
      if (res.ok) {
        st.textContent = 'Sent to TV: ' + file.name;
      } else {
        st.textContent = 'Upload failed!';
      }
    }).catch(function() { st.textContent = 'Upload error!'; });
  };
  reader.readAsDataURL(file);
}

function saveEmi() {
  var tvId = document.getElementById('eTvId').value.trim() || document.getElementById('tvId').value.trim();
  if (!tvId) return alert('TV ID daalein!');
  var data = {
    tvId: tvId,
    customerName: document.getElementById('eName').value.trim(),
    phone: document.getElementById('ePhone').value.trim(),
    amount: document.getElementById('eAmount').value.trim(),
    upi: document.getElementById('eUpi').value.trim(),
    firstDueDate: document.getElementById('eFirstDate').value,
    secondDueDate: document.getElementById('eSecondDate').value,
    cycleDays: parseInt(document.getElementById('eCycle').value || '45', 10),
    totalMonths: parseInt(document.getElementById('eMonths').value || '9', 10)
  };
  socket.emit('set_emi', data);
  alert('EMI Plan save ho gaya: ' + tvId);
}

function showQrNow() {
  var tvId = document.getElementById('eTvId').value.trim() || document.getElementById('tvId').value.trim();
  if (!tvId) return alert('TV ID daalein!');
  socket.emit('force_show_qr', { tvId: tvId });
}

function markEmiPaid() {
  var tvId = document.getElementById('eTvId').value.trim() || document.getElementById('tvId').value.trim();
  if (!tvId) return alert('TV ID daalein!');
  socket.emit('mark_emi_paid', { tvId: tvId });
}

function exportCSV() {
  var rows = [['Time','TV ID','Name','Phone','Amount','UPI','Note']];
  allPayments.forEach(function(p) {
    rows.push([p.time, p.tvId, p.name, p.phone, p.amount, p.upi, p.note]);
  });
  var csv = rows.map(function(r){ return r.join(','); }).join('\\n');
  var blob = new Blob([csv], { type: 'text/csv' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'znibm_payments.csv';
  a.click();
}

function selectTv(id) {
  document.getElementById('tvId').value = id;
  document.getElementById('eTvId').value = id;
}

function renderTvs(list) {
  var tbody = document.getElementById('tvTable');
  tbody.innerHTML = '';
  list.forEach(function(d, idx) {
    var emiText = '-';
    if (d.emi) {
      if (d.emi.completed) emiText = 'COMPLETED (Unlocked)';
      else emiText = (d.emi.locked ? 'LOCKED (QR)' : 'Active') + ' | Due: ' + (d.emi.nextDueDate || d.emi.firstDueDate || '-');
    }
    var modeLabel = (d.mode === 'vertical') ? ('Vertical (' + (d.rotation || 90) + '°)') : ('Display (' + (d.rotation || 0) + '°)');
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + (idx + 1) + '</td><td>' + d.id + '</td><td>' + modeLabel + '</td><td>' + (d.model || '-') + '</td><td class="' + (d.online ? 'online' : 'offline') + '">' + (d.online ? 'Online' : 'Offline') + '</td><td>' + (d.currentApp || 'ZNIBM OS') + '</td><td>' + emiText + '</td><td><button class="btn-blue" onclick="selectTv(\\'' + d.id + '\\')">Select</button></td>';
    tbody.appendChild(tr);
  });
}

function filterTvs() {
  var q = document.getElementById('searchTv').value.trim().toLowerCase();
  var list = allDevices.filter(function(d) {
    if (currentTab === 'vertical' && d.mode !== 'vertical') return false;
    if (currentTab === 'display' && d.mode === 'vertical') return false;
    return d.id.toLowerCase().indexOf(q) !== -1;
  });
  renderTvs(list);
}

socket.on('state_update', function(s) {
  allDevices = s.devices || [];
  allPayments = s.payments || [];
  document.getElementById('targetTvs').textContent = s.target || 5000;
  document.getElementById('onlineTvs').textContent = s.online || 0;
  document.getElementById('offlineTvs').textContent = s.offline || 0;
  document.getElementById('verticalTvs').textContent = (s.verticalOnline || 0) + ' / ' + (s.verticalTotal || 0);
  document.getElementById('displayTvs').textContent = (s.displayOnline || 0) + ' / ' + (s.displayTotal || 0);
  document.getElementById('cnt-all').textContent = s.total || 0;
  document.getElementById('cnt-vertical').textContent = s.verticalTotal || 0;
  document.getElementById('cnt-display').textContent = s.displayTotal || 0;
  filterTvs();
});

socket.on('log_init', function(logs) {
  var logDiv = document.getElementById('log');
  logDiv.innerHTML = '';
  logs.forEach(function(l) {
    var div = document.createElement('div');
    div.className = 'log-line';
    div.textContent = '[' + l.time + '] ' + l.text;
    logDiv.appendChild(div);
  });
});

socket.on('log_update', function(entry) {
  var logDiv = document.getElementById('log');
  var div = document.createElement('div');
  div.className = 'log-line';
  div.textContent = '[' + entry.time + '] ' + entry.text;
  logDiv.prepend(div);
});
</script>
</body>
</html>`;

app.get('/', (req, res) => {
  res.send(DASHBOARD_HTML);
});

io.on('connection', (socket) => {
  socket.emit('log_init', db.logs);
  broadcastState();

  socket.on('register_tv', (data) => {
    const tvId = typeof data === 'string' ? data : data.tvId;
    if (!tvId) return;
    socket.tvId = tvId;
    socket.join(tvId);
    const prev = db.devices[tvId] || {};
    const rotation = data.rotation !== undefined ? Number(data.rotation) : (prev.rotation || 0);
    db.devices[tvId] = {
      ...prev,
      id: tvId,
      model: data.model || prev.model || '-',
      currentApp: data.currentApp || 'ZNIBM OS',
      rotation,
      mode: getDisplayModeFromRotation(rotation),
      online: true,
      lastSeen: new Date().toLocaleTimeString('en-IN')
    };
    addLog('TV Connected: ' + tvId + ' (' + db.devices[tvId].mode + ')');
    broadcastState();
  });

  socket.on('ott_status', (data) => {
    if (data && data.tvId && db.devices[data.tvId]) {
      db.devices[data.tvId].currentApp = data.app || 'Unknown';
      broadcastState();
    }
  });

  socket.on('send_command', ({ tvId, action }) => {
    let newRot = null;
    if (action && action.startsWith('rotate_')) {
      newRot = parseInt(action.replace('rotate_', ''), 10);
    }

    if (tvId === 'ALL') {
      io.emit('command', { action });
      Object.values(db.devices).forEach(d => {
        d.lastCommand = action;
        if (newRot !== null && !isNaN(newRot)) {
          d.rotation = newRot;
          d.mode = getDisplayModeFromRotation(newRot);
        }
      });
      addLog('Command sent to ALL: ' + action);
    } else {
      io.to(tvId).emit('command', { action });
      if (db.devices[tvId]) {
        db.devices[tvId].lastCommand = action;
        if (newRot !== null && !isNaN(newRot)) {
          db.devices[tvId].rotation = newRot;
          db.devices[tvId].mode = getDisplayModeFromRotation(newRot);
        }
      }
      addLog('Command sent: ' + action + ' -> ' + tvId);
    }
    broadcastState();
  });

  socket.on('set_emi', (data) => {
    if (!data || !data.tvId) return;
    if (!db.devices[data.tvId]) {
      db.devices[data.tvId] = { id: data.tvId, online: false, rotation: 0, mode: 'display' };
    }
    const cycleDays = data.cycleDays || 45;
    const totalMonths = data.totalMonths || 9;
    const totalInstallments = Math.max(1, Math.round((totalMonths * 30) / cycleDays));
    db.devices[data.tvId].emi = {
      customerName: data.customerName || 'Customer',
      phone: data.phone || '',
      amount: data.amount || '0',
      upi: data.upi || '',
      firstDueDate: data.firstDueDate || '',
      secondDueDate: data.secondDueDate || '',
      nextDueDate: data.firstDueDate || '',
      cycleDays,
      totalMonths,
      totalInstallments,
      paidInstallments: 0,
      locked: false,
      completed: false
    };
    addLog('EMI Set for ' + data.tvId + ' | Due: ' + (data.firstDueDate || 'N/A') + ' | Cycle: ' + cycleDays + 'd');
    broadcastState();
  });

  socket.on('force_show_qr', ({ tvId }) => {
    const d = db.devices[tvId];
    if (!d) return;
    const emi = d.emi || { customerName: 'ZNIBM OS', amount: '0', upi: '' };
    const qrUrl = buildUpiQrUrl(emi.upi, emi.customerName, emi.amount, 'EMI Payment');
    if (d.emi) d.emi.locked = true;
    io.to(tvId).emit('command', { action: 'show_qr:' + qrUrl });
    addLog('Manual QR sent to ' + tvId);
    broadcastState();
  });

  socket.on('mark_emi_paid', ({ tvId }) => {
    const d = db.devices[tvId];
    if (!d || !d.emi) return;
    const emi = d.emi;
    emi.locked = false;
    emi.paidInstallments = (emi.paidInstallments || 0) + 1;
    db.payments.unshift({
      time: new Date().toLocaleString('en-IN'),
      tvId,
      name: emi.customerName,
      phone: emi.phone,
      amount: emi.amount,
      upi: emi.upi,
      note: 'EMI ' + emi.paidInstallments + '/' + emi.totalInstallments
    });
    io.to(tvId).emit('command', { action: 'hide_qr' });

    if (emi.paidInstallments >= emi.totalInstallments) {
      emi.completed = true;
      emi.nextDueDate = '';
      addLog('EMI COMPLETED (Unlocked Forever): ' + tvId);
    } else if (emi.paidInstallments === 1 && emi.secondDueDate) {
      emi.nextDueDate = emi.secondDueDate;
      addLog('EMI Paid (1). Next Due: ' + emi.secondDueDate + ' | QR Hidden: ' + tvId);
    } else {
      const next = new Date();
      next.setDate(next.getDate() + (emi.cycleDays || 45));
      emi.nextDueDate = next.toISOString().split('T')[0];
      addLog('EMI Paid. Next Due: ' + emi.nextDueDate + ' | QR Hidden: ' + tvId);
    }
    broadcastState();
  });

  socket.on('disconnect', () => {
    if (socket.tvId && db.devices[socket.tvId]) {
      db.devices[socket.tvId].online = false;
      db.devices[socket.tvId].lastSeen = new Date().toLocaleTimeString('en-IN');
      addLog('TV Disconnected: ' + socket.tvId);
      broadcastState();
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('ZNIBM OS Server running on port', PORT));
