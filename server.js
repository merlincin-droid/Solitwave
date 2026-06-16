const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

function generateCode() {
  return Math.random().toString(36).substring(2, 6).toUpperCase();
}

const LAYER_LABELS = ['A', 'B', 'C'];

io.on('connection', (socket) => {

  socket.on('create_room', ({ song }) => {
    const code = generateCode();
    rooms[code] = {
      hostId: socket.id,
      guests: [],
      song: song || 'Sin nombre',
      readySet: new Set(),
      state: { playing: false, position: 0 }
    };
    socket.join(code);
    socket.roomCode = code;
    socket.layer = 0;
    socket.emit('room_created', { code, layer: 0, song });
  });

  socket.on('join_room', ({ code }) => {
    const room = rooms[code];
    if (!room) { socket.emit('error', { message: 'Sala no encontrada.' }); return; }
    if (room.guests.length >= 2) { socket.emit('error', { message: 'Sala llena (máx. 3 dispositivos).' }); return; }

    const layerIndex = room.guests.length + 1;
    room.guests.push(socket.id);
    socket.join(code);
    socket.roomCode = code;
    socket.layer = layerIndex;

    socket.emit('room_joined', { code, layer: layerIndex, song: room.song });
    io.to(code).emit('room_update', {
      total: 1 + room.guests.length,
      layers: [room.hostId, ...room.guests].map((id, i) => ({ id, layer: i }))
    });
  });

  socket.on('ready', () => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    const room = rooms[code];
    room.readySet.add(socket.id);
    const total = 1 + room.guests.length;
    io.to(code).emit('ready_update', { readyCount: room.readySet.size, total });
    if (room.readySet.size >= total) {
      const startAt = Date.now() + 3000;
      io.to(code).emit('start_sync', { startAt });
      room.readySet.clear();
    }
  });

  socket.on('rehearsal_start', () => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    if (socket.id !== rooms[code].hostId) return;
    io.to(code).emit('rehearsal_start');
    rooms[code].readySet.clear();
  });

  socket.on('transport', ({ action, position, serverTime }) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    if (socket.id !== rooms[code].hostId) return;
    rooms[code].state = { playing: action === 'play', position };
    socket.to(code).emit('transport', { action, position, serverTime: Date.now() });
  });

  socket.on('master_volume', ({ volume }) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    if (socket.id !== rooms[code].hostId) return;
    socket.to(code).emit('master_volume', { volume });
  });

  socket.on('vu_level', ({ level, layer }) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    socket.volatile.to(code).emit('vu_level', { level, layer });
  });

  socket.on('chat_message', ({ text }) => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    const clean = String(text).substring(0, 300);
    io.to(code).emit('chat_message', {
      text: clean,
      layer: socket.layer,
      senderId: socket.id,
      time: Date.now()
    });
  });

  socket.on('ping_time', () => socket.emit('pong_time', { serverTime: Date.now() }));

  socket.on('disconnect', () => {
    const code = socket.roomCode;
    if (!code || !rooms[code]) return;
    socket.to(code).emit('peer_disconnected', { layer: socket.layer });
    if (socket.id === rooms[code].hostId) {
      delete rooms[code];
    } else {
      rooms[code].guests = rooms[code].guests.filter(id => id !== socket.id);
      rooms[code].readySet.delete(socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`SplitWave running on port ${PORT}`));
