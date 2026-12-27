const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));

const rooms = new Map();
function makeCode() { return crypto.randomBytes(3).toString("hex").toUpperCase(); }

io.on("connection", (socket) => {
  socket.on("create-room", async (_, done) => {
    let code = makeCode();
    while (rooms.has(code)) code = makeCode();
    rooms.set(code, { host: socket.id, players: new Map() });
    socket.join(code);
    // Use the public host/protocol when deployed behind a hosting proxy.
    const headers = socket.handshake.headers;
    const proto = (headers["x-forwarded-proto"] || "https").split(",")[0].trim();
    const host = headers["x-forwarded-host"] || headers.host;
    const origin = host ? `${proto}://${host}` : "";
    const joinUrl = `${origin}/controller.html?room=${code}`;
    const qr = await QRCode.toDataURL(joinUrl);
    if (typeof done === "function") done({ code, qr, joinUrl });
  });

  socket.on("join-room", ({ code, name }, done) => {
    code = String(code || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return done?.({ ok: false, error: "Room not found" });
    if (room.players.size >= 4) return done?.({ ok: false, error: "Room is full (4 players max)" });
    const playerId = socket.id;
    const player = { id: playerId, name: String(name || `Player ${room.players.size + 1}`).slice(0, 16) };
    room.players.set(playerId, player);
    socket.join(code);
    socket.data.room = code;
    io.to(code).emit("players", [...room.players.values()]);
    done?.({ ok: true, player });
  });

  socket.on("controller-input", (input) => {
    const code = socket.data.room;
    if (!code || !rooms.has(code)) return;
    const safe = {
      x: Math.max(-1, Math.min(1, Number(input?.x) || 0)),
      y: Math.max(-1, Math.min(1, Number(input?.y) || 0)),
      buttons: Array.isArray(input?.buttons) ? input.buttons.slice(0, 8).map(String) : []
    };
    io.to(code).emit("player-input", { id: socket.id, ...safe });
  });

  socket.on("start-game", () => {
    const code = [...rooms.entries()].find(([, r]) => r.host === socket.id)?.[0];
    if (code) io.to(code).emit("game-started");
  });

  socket.on("disconnect", () => {
    for (const [code, room] of rooms) {
      if (room.players.delete(socket.id)) io.to(code).emit("players", [...room.players.values()]);
      if (room.host === socket.id && room.players.size === 0) rooms.delete(code);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`PLAYVERSE running on ${PORT}`));
