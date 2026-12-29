const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.get('/', (req, res) => {
  res.send('ZNIBM OS Cloud Server is Running!');
});

io.on('connection', (socket) => {
  console.log('नया डिवाइस कनेक्ट हुआ:', socket.id);

  socket.on('register_tv', (tvId) => {
    socket.join(tvId);
    console.log('TV रजिस्टर हुआ:', tvId);
  });

  socket.on('send_command', (data) => {
    io.to(data.tvId).emit('tv_command', data.action);
    console.log('कमांड भेजी गई:', data.action, '->', data.tvId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server chal raha hai port:', PORT);
});
