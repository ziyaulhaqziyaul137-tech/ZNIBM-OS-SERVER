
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
  payments: [],
  config: { targetTotalTvs: 5000 }
};

if (fs.existsSync(DATA_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    db = Object.assign(db, loaded);
    if (!db.config) db.config = { targetTotalTvs: 5000 };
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
  const entry = { time: new Date().toLocaleString('en-IN'), text: text };
  db.logs.unshift(entry);
  if (db.logs.length > 500) db.logs.pop();
  saveDB();
  io.emit('log_update', entry);
}

function broadcastState() {
  const list = Object.entries(db.devices).map(([id, d]) => Object.assign({ id: id }, d));
  const registeredTotal = list.length;
  const active = list.filter(d => d.status === 'Online').length;
  const pending = list.filter(d => d.status !== 'Online').length;
  const paidAmount = db.payments
    .filter(p => (p.status || 'Paid') === 'Paid')
    .reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const pendingAmount = db.payments
    .filter(p => p.status === 'Pending')
    .reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);

  io.emit('stats_update', {
    targetTotalTvs: db.config.targetTotalTvs || 5000,
    total: registeredTotal,
    active: active,
    pending: pending,
    paidAmount: paidAmount,
    pendingAmount: pendingAmount,
    devices: list,
    payments: db.payments
  });
}

app.get('/export-csv', (req, res) => {
  let csv = 'Time,TV ID,Customer ID,Serial No,Name,Amount,UPI ID,Account Detail,Status\n';
  db.payments.forEach(p => {
    csv += '"' + (p.time || '') + '","' + (p.tvId || '') + '","' + (p.customerId || '') + '","' + (p.serialNo || '') + '","' + (p.name || '') + '","' + (p.amount || '') + '","' + (p.upiId || '') + '","' + (p.accountDetail || '') + '","' + (p.status || 'Paid') + '"\n';
  });
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="znibm_payments_full.csv"');
  res.send(csv);
});

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ZNIBM OS Master Control Dashboard</title>
  <script src="/socket.io/socket.io.js"></script>
  <style>
    body { font-family: Arial, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 16px; }
    .container { max-width: 1120px; margin: auto; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 16px; margin-bottom: 14px; }
    h2 { color: #58a6ff; margin: 0 0 10px; }
    h3 { color: #8b949e; margin: 12px 0 8px; font-size: 13px; text-transform: uppercase; border-bottom: 1px solid #30363d; padding-bottom: 4px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .stat-box { background: #0d1117; border: 1px solid #30363d; border-radius: 8px; padding: 12px; text-align: center; }
    .stat-num { font-size: 24px; font-weight: bold; margin-top: 4px; }
    .c-blue { color: #58a6ff; } .c-green { color: #3fb950; } .c-orange { color: #d29922; } .c-red { color: #f85149; }
    input, select { width: 100%; padding: 8px; margin-top: 4px; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #fff; box-sizing: border-box; }
    .row2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
    .row3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }
    button { padding: 10px; border: none; border-radius: 6px; color: #fff; font-weight: bold; cursor: pointer; font-size: 13px; }
    .blue { background: #1f6feb; } .green { background: #238636; } .orange { background: #d29922; }
    .red { background: #da3633; } .teal { background: #0f766e; } .warn { background: #9e6a03; } .danger { background: #b62324; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
    th, td { border: 1px solid #30363d; padding: 7px; text-align: left; }
    th { background: #0d1117; color: #8b949e; }
    .badge { padding: 3px 8px; border-radius: 12px; font-size: 11px; font-weight: bold; }
    .online { background: #238636; color: #fff; } .offline { background: #da3633; color: #fff; } .pending { background: #d29922; color: #000; }
    #status { margin-top: 10px; padding: 10px; background: #0d1117; border-left: 4px solid #1f6feb; border-radius: 4px; color: #58a6ff; }
    #log { max-height: 200px; overflow-y: auto; background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 10px; font-size: 12px; }
    .log-line { padding: 3px 0; border-bottom: 1px solid #21262d; }
    .qr-box { text-align: center; background: #fff; padding: 10px; border-radius: 8px; display: inline-block; margin-top: 10px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h2>ZNIBM OS - Master Control, Cast & Payment</h2>
        <span id="netStatus" class="badge online">Online</span>
      </div>
      <div class="stats">
        <div class="stat-box"><div>Target Total TVs</div><div id="targetCount" class="stat-num c-blue">5000</div></div>
        <div class="stat-box"><div>Registered TVs</div><div id="totalCount" class="stat-num c-blue">0</div></div>
        <div class="stat-box"><div>Active (Online)</div><div id="activeCount" class="stat-num c-green">0</div></div>
        <div class="stat-box"><div>Pending / Offline</div><div id="pendingCount" class="stat-num c-orange">0</div></div>
        <div class="stat-box"><div>Paid Amount</div><div id="paidAmount" class="stat-num c-green">Rs.0</div></div>
        <div class="stat-box"><div>Pending Balance</div><div id="pendingAmount" class="stat-num c-red">Rs.0</div></div>
      </div>
      <div class="row2" style="margin-top:10px;">
        <input id="targetInput" type="number" placeholder="Target TVs (e.g. 5000 or 50000)" />
        <button class="blue" style="margin-top:4px;" onclick="updateTarget()">Update Target Total TVs</button>
      </div>
    </div>

    <div class="card">
      <h3>Cast / Play YouTube or Browser Link on TV</h3>
      <input id="castUrl" type="text" placeholder="Paste YouTube / Video / Website Link" />
      <div class="row3" style="margin-top:8px;">
        <button class="green" onclick="castLink()">Open Link on TV</button>
        <button class="blue" onclick="sendCmd('open_youtube')">Open YouTube</button>
        <button class="red" onclick="sendCmd('close_media')">Close / Back to ZNIBM</button>
      </div>
    </div>

    <div class="card">
      <h3>Remote Control & Play/Pause Panel</h3>
      <input id="tvId" type="text" placeholder="TV ID (Pairing Code) ya ALL" />
      <div class="grid4">
        <button class="blue" onclick="sendCmd('volume_up')">Volume +</button>
        <button class="blue" onclick="sendCmd('volume_down')">Volume -</button>
        <button class="orange" onclick="sendCmd('mute')">Mute</button>
        <button class="red" onclick="sendCmd('sleep_toggle')">Sleep On/Off</button>
      </div>
      <div class="grid4">
        <button class="green" onclick="sendCmd('play')">Play / Go</button>
        <button class="warn" onclick="sendCmd('pause')">Pause</button>
        <button class="teal" onclick="sendCmd('next')">Next</button>
        <button class="teal" onclick="sendCmd('brightness_up')">Brightness +</button>
      </div>
      <div class="grid4">
        <button class="teal" onclick="sendCmd('brightness_down')">Brightness -</button>
        <button class="warn" onclick="sendCmd('rotate_0')">Rotate 0</button>
        <button class="warn" onclick="sendCmd('rotate_90')">Rotate 90</button>
        <button class="warn" onclick="sendCmd('rotate_180')">Rotate 180</button>
      </div>
      <div class="grid4">
        <button class="warn" onclick="sendCmd('rotate_270')">Rotate 270</button>
        <button class="blue" onclick="sendCmd('ott_enable')">OTT ON</button>
        <button class="orange" onclick="sendCmd('ott_disable')">OTT OFF</button>
        <button class="danger" onclick="sendCmd('kiosk_enable')">Anti-Uninstall ON</button>
      </div>
      <div style="margin-top:8px;">
        <button class="green" style="width:100%;" onclick="sendCmd('kiosk_disable')">Anti-Uninstall OFF</button>
      </div>
      <div id="status">Status: Server Ready (Offline Backup Active)</div>
    </div>

    <div class="card">
      <h3>Payment Details & UPI QR Generator</h3>
      <div class="row3">
        <input id="pTvId" placeholder="TV ID" />
        <input id="pCustId" placeholder="Customer ID" />
        <input id="pSerial" placeholder="Serial No" />
      </div>
      <div class="row3" style="margin-top:8px;">
        <input id="pName" placeholder="Customer Name" />
        <input id="pAmount" type="number" placeholder="Amount (Rs)" />
        <select id="pStatus"><option value="Paid">Paid</option><option value="Pending">Pending</option></select>
      </div>
      <div class="row2" style="margin-top:8px;">
        <input id="pUpi" placeholder="UPI ID (e.g. name@upi)" />
        <input id="pAcc" placeholder="Account / Bank Detail" />
      </div>
      <div class="row2" style="margin-top:10px;">
        <button class="green" onclick="savePayment()">Save Payment (Offline + Online)</button>
        <button class="blue" onclick="generateQR()">Generate UPI QR Code</button>
      </div>
      <div id="qrArea" style="text-align:center;"></div>
    </div>

    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <h3 style="border:none; margin:0;">Payment History</h3>
        <a href="/export-csv"><button class="blue" style="padding:6px 12px;">Export CSV</button></a>
      </div>
      <table>
        <thead><tr><th>Time</th><th>TV ID</th><th>Cust ID</th><th>Serial</th><th>Name</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody id="payTable"><tr><td colspan="7">No payments yet...</td></tr></tbody>
      </table>
    </div>

    <div class="card">
      <h3>TV Data (Active & Offline)</h3>
      <table>
        <thead><tr><th>TV ID</th><th>Status</th><th>Last Command</th><th>Last Seen</th><th>Action</th></tr></thead>
        <tbody id="deviceTable"><tr><td colspan="5">No TVs registered yet...</td></tr></tbody>
      </table>
    </div>

    <div class="card">
      <h3>Total History & Log Details</h3>
      <div id="log"></div>
    </div>
  </div>

  <script>
    var socket = io();
    var offlineQueue = JSON.parse(localStorage.getItem('znibm_offline_queue') || '[]');

    function updateNetBadge(isOnline) {
      var el = document.getElementById('netStatus');
      el.textContent = isOnline ? 'Online' : 'Offline (Saved Locally)';
      el.className = 'badge ' + (isOnline ? 'online' : 'offline');
    }

    function selectTV(id) {
      document.getElementById('tvId').value = id;
      document.getElementById('pTvId').value = id;
    }

    function updateTarget() {
      var val = parseInt(document.getElementById('targetInput').value || '0', 10);
      if (!val) return alert('Valid target number daalein!');
      socket.emit('set_target_tvs', val);
    }

    function castLink() {
      var url = document.getElementById('castUrl').value.trim();
      if (!url) return alert('YouTube ya website link paste karein!');
      if (url.indexOf('http') !== 0) url = 'https://' + url;
      sendCmd('open_url:' + url);
    }

    function sendCmd(action) {
      var tvId = document.getElementById('tvId').value.trim();
      var status = document.getElementById('status');
      if (!tvId) {
        status.style.color = '#f85149';
        status.textContent = 'Error: Pehle TV ID daalein!';
        return alert('TV ID ya ALL daalein!');
      }
      if (socket.connected) {
        socket.emit('send_command', { tvId: tvId, action: action });
        status.style.color = '#3fb950';
        status.textContent = 'Sent: ' + action + ' -> ' + tvId;
      } else {
        offlineQueue.push({ type: 'cmd', data: { tvId: tvId, action: action } });
        localStorage.setItem('znibm_offline_queue', JSON.stringify(offlineQueue));
        status.style.color = '#d29922';
        status.textContent = 'Offline Saved: ' + action + ' -> ' + tvId;
      }
    }

    function savePayment() {
      var p = {
        time: new Date().toLocaleString('en-IN'),
        tvId: document.getElementById('pTvId').value.trim(),
        customerId: document.getElementById('pCustId').value.trim(),
        serialNo: document.getElementById('pSerial').value.trim(),
        name: document.getElementById('pName').value.trim(),
        amount: document.getElementById('pAmount').value.trim(),
        upiId: document.getElementById('pUpi').value.trim(),
        accountDetail: document.getElementById('pAcc').value.trim(),
        status: document.getElementById('pStatus').value
      };
      if (!p.amount) return alert('Amount daalein!');
      if (socket.connected) {
        socket.emit('add_payment', p);
      } else {
        offlineQueue.push({ type: 'pay', data: p });
        localStorage.setItem('znibm_offline_queue', JSON.stringify(offlineQueue));
        alert('Offline mode: Payment locally save ho gaya. Net aane par sync hoga.');
      }
    }

    function generateQR() {
      var upi = document.getElementById('pUpi').value.trim();
      var name = document.getElementById('pName').value.trim() || 'ZNIBM OS';
      var amt = document.getElementById('pAmount').value.trim();
      if (!upi) return alert('UPI ID daalein!');
      var uri = 'upi://pay?pa=' + encodeURIComponent(upi) + '&pn=' + encodeURIComponent(name) + (amt ? '&am=' + encodeURIComponent(amt) : '') + '&cu=INR';
      var qrUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=' + encodeURIComponent(uri);
      var area = document.getElementById('qrArea');
      area.innerHTML = '';
      var box = document.createElement('div');
      box.className = 'qr-box';
      var img = document.createElement('img');
      img.src = qrUrl;
      img.alt = 'UPI QR';
      var lbl = document.createElement('div');
      lbl.style.color = '#000';
      lbl.style.fontSize = '12px';
      lbl.style.marginTop = '4px';
      lbl.textContent = upi + ' | Rs.' + (amt || 'Any');
      box.appendChild(img);
      box.appendChild(lbl);
      area.appendChild(box);
    }

    function flushOfflineQueue() {
      if (!offlineQueue.length) return;
      for (var i = 0; i < offlineQueue.length; i++) {
        var item = offlineQueue[i];
        if (item.type === 'cmd') socket.emit('send_command', item.data);
        if (item.type === 'pay') socket.emit('add_payment', item.data);
      }
      offlineQueue = [];
      localStorage.removeItem('znibm_offline_queue');
    }

    socket.on('connect', function() { updateNetBadge(true); flushOfflineQueue(); });
    socket.on('disconnect', function() { updateNetBadge(false); });
    socket.on('stats_update', function(data) {
      localStorage.setItem('znibm_last_state', JSON.stringify(data));
      renderState(data);
    });

    function renderState(data) {
      document.getElementById('targetCount').textContent = data.targetTotalTvs || 5000;
      document.getElementById('totalCount').textContent = data.total || 0;
      document.getElementById('activeCount').textContent = data.active || 0;
      document.getElementById('pendingCount').textContent = data.pending || 0;
      document.getElementById('paidAmount').textContent = 'Rs.' + (data.paidAmount || 0);
      document.getElementById('pendingAmount').textContent = 'Rs.' + (data.pendingAmount || 0);

      var tbody = document.getElementById('deviceTable');
      tbody.innerHTML = '';
      var devs = data.devices || [];
      if (!devs.length) {
        tbody.innerHTML = '<tr><td colspan="5">No TVs registered yet...</td></tr>';
      } else {
        devs.forEach(function(d) {
          var tr = document.createElement('tr');
          var tdId = document.createElement('td'); tdId.textContent = d.id;
          var tdSt = document.createElement('td');
          var sp = document.createElement('span');
          sp.className = 'badge ' + (d.status === 'Online' ? 'online' : 'offline');
          sp.textContent = d.status;
          tdSt.appendChild(sp);
          var tdCmd = document.createElement('td'); tdCmd.textContent = d.lastCommand || '-';
          var tdSeen = document.createElement('td'); tdSeen.textContent = d.lastSeen || '-';
          var tdAct = document.createElement('td');
          var btn = document.createElement('button');
          btn.className = 'blue';
          btn.style.padding = '4px 8px';
          btn.textContent = 'Select';
          btn.onclick = function() { selectTV(d.id); };
          tdAct.appendChild(btn);
          tr.appendChild(tdId); tr.appendChild(tdSt); tr.appendChild(tdCmd); tr.appendChild(tdSeen); tr.appendChild(tdAct);
          tbody.appendChild(tr);
        });
      }

      var ptbody = document.getElementById('payTable');
      ptbody.innerHTML = '';
      var pays = data.payments || [];
      if (!pays.length) {
        ptbody.innerHTML = '<tr><td colspan="7">No payments yet...</td></tr>';
      } else {
        pays.forEach(function(p) {
          var tr = document.createElement('tr');
          var vals = [p.time || '-', p.tvId || '-', p.customerId || '-', p.serialNo || '-', p.name || '-', 'Rs.' + (p.amount || '0')];
          vals.forEach(function(v) { var td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
          var tdSt = document.createElement('td');
          var sp = document.createElement('span');
          sp.className = 'badge ' + (p.status === 'Pending' ? 'pending' : 'online');
          sp.textContent = p.status || 'Paid';
          tdSt.appendChild(sp);
          tr.appendChild(tdSt);
          ptbody.appendChild(tr);
        });
      }
    }

    var cached = localStorage.getItem('znibm_last_state');
    if (cached) { try { renderState(JSON.parse(cached)); } catch (e) {} }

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

  socket.on('register_tv', (tvId) => {
    socket.tvId = tvId;
    socket.join(tvId);
