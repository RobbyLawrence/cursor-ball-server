import express from "express";
import http from "http";
import { Server } from "socket.io";

const app = express();
const server = http.createServer(app);

// Allow UTK static origin to connect (tighten if desired)
const io = new Server(server, {
  cors: {
    origin: ["https://web.eecs.utk.edu"],
    methods: ["GET", "POST"]
  }
});

// Sim constants
const TICK_HZ = 60;
const DT = 1 / TICK_HZ;
const ACCEL = 1400; // px/s^2
const DRAG  = 0.8;  // 1/s
const REST  = 0.6;  // wall restitution
const R     = 16;   // ball radius
const WORLD = { w: 1280, h: 720 };

const players = new Map(); // id -> {x,y,vx,vy,tx,ty,color}

function randomColor() {
  const hue = Math.floor(Math.random() * 360);
  return `hsl(${hue}, 80%, 60%)`;
}

function addPlayer(id) {
  players.set(id, {
    x: Math.random() * (WORLD.w - 2 * R) + R,
    y: Math.random() * (WORLD.h - 2 * R) + R,
    vx: 0, vy: 0,
    tx: WORLD.w / 2, ty: WORLD.h / 2,
    color: randomColor()
  });
}

function removePlayer(id) { players.delete(id); }

io.on("connection", (socket) => {
  addPlayer(socket.id);
  socket.emit("hello", { id: socket.id, world: WORLD, r: R });

  socket.on("cursor", ({ x, y }) => {
    const p = players.get(socket.id);
    if (p) {
      p.tx = Math.max(0, Math.min(WORLD.w, x));
      p.ty = Math.max(0, Math.min(WORLD.h, y));
    }
  });

  socket.on("disconnect", () => removePlayer(socket.id));
});

function applyForces(p) {
  const dx = p.tx - p.x, dy = p.ty - p.y;
  const dist = Math.hypot(dx, dy) || 1e-6;
  const ax = (dx / dist) * ACCEL;
  const ay = (dy / dist) * ACCEL;

  // integrate velocity (semi-implicit Euler)
  p.vx += ax * DT; p.vy += ay * DT;

  // exponential drag
  const decay = Math.exp(-DRAG * DT);
  p.vx *= decay; p.vy *= decay;

  // integrate position
  p.x += p.vx * DT; p.y += p.vy * DT;

  // walls
  if (p.x - R < 0)        { p.x = R;           p.vx =  Math.abs(p.vx) * REST; }
  if (p.x + R > WORLD.w)  { p.x = WORLD.w - R; p.vx = -Math.abs(p.vx) * REST; }
  if (p.y - R < 0)        { p.y = R;           p.vy =  Math.abs(p.vy) * REST; }
  if (p.y + R > WORLD.h)  { p.y = WORLD.h - R; p.vy = -Math.abs(p.vy) * REST; }
}

function resolveBallBall() {
  const arr = [...players.values()];
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      const A = arr[i], B = arr[j];
      const nx = B.x - A.x, ny = B.y - A.y;
      const d = Math.hypot(nx, ny);
      const minDist = 2 * R;
      if (d > 0 && d < minDist) {
        const overlap = (minDist - d);
        const ux = nx / d, uy = ny / d;

        // positional correction
        A.x -= ux * overlap / 2; A.y -= uy * overlap / 2;
        B.x += ux * overlap / 2; B.y += uy * overlap / 2;

        // equal-mass elastic-ish collision along normal
        const va = A.vx * ux + A.vy * uy;
        const vb = B.vx * ux + B.vy * uy;
        const elast = 0.9;
        const vaNew = vb * elast;
        const vbNew = va * elast;

        const Atx = A.vx - va * ux, Aty = A.vy - va * uy;
        const Btx = B.vx - vb * ux, Bty = B.vy - vb * uy;
        A.vx = Atx + vaNew * ux; A.vy = Aty + vaNew * uy;
        B.vx = Btx + vbNew * ux; B.vy = Bty + vbNew * uy;
      }
    }
  }
}

setInterval(() => {
  players.forEach(applyForces);
  resolveBallBall();

  // include color per player
  const snapshot = [];
  players.forEach((p, id) => snapshot.push({ id, x: p.x, y: p.y, color: p.color }));
  io.emit("state", snapshot);
}, 1000 / TICK_HZ);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Server listening on " + PORT));

