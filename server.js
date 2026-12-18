// নামহীন আড্ডা — server
// কাজ: (১) ওয়েবপেজ দেখানো (২) একই ঘরের মানুষদের মেসেজ পৌঁছে দেওয়া।
// কোনো ডাটাবেস নেই, তাই মেসেজ কোথাও জমা থাকে না।

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const MAX_PEOPLE_PER_ROOM = 50;
const MAX_TEXT_LENGTH = 500;

const page = fs.readFileSync(path.join(__dirname, "index.html"));

// ---------- ১. সাধারণ ওয়েব সার্ভার ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const isHome = url.pathname === "/";
  const isRoom = /^\/r\/[a-z0-9]{4,16}$/.test(url.pathname);

  if (isHome || isRoom) {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer", // লিংক অন্য সাইটে ফাঁস হবে না
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    res.end(page);
  } else if (url.pathname === "/health") {
    res.writeHead(200);
    res.end("ok");
  } else {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("পেজটা পাওয়া যায়নি");
  }
});

// ---------- ২. WebSocket: সারাক্ষণ খোলা ফোন-লাইন ----------
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 2048 });

// rooms: ঘরের নাম -> সেই ঘরের সবাই
const rooms = new Map();

const ANIMALS = [
  ["🐯", "বাঘ"], ["🐘", "হাতি"], ["🦚", "ময়ূর"], ["🐟", "ইলিশ"],
  ["🦊", "শিয়াল"], ["🦜", "টিয়া"], ["🦌", "হরিণ"], ["🐢", "কচ্ছপ"],
  ["🦉", "পেঁচা"], ["🐒", "বানর"], ["🐬", "শুশুক"], ["🦆", "হাঁস"],
];

const toBn = (n) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);

function pickIdentity(room) {
  const taken = new Set([...room].map((c) => c.identity.name));
  for (let tries = 0; tries < 200; tries++) {
    const [emoji, animal] = ANIMALS[crypto.randomInt(ANIMALS.length)];
    const base = `অচেনা ${animal}`;
    const name = tries < 20 ? base : `${base} ${toBn(crypto.randomInt(2, 100))}`;
    if (!taken.has(name)) {
      return { id: crypto.randomUUID().slice(0, 8), name, emoji, hue: crypto.randomInt(360) };
    }
  }
  return { id: crypto.randomUUID().slice(0, 8), name: "অচেনা", emoji: "👤", hue: 200 };
}

function send(client, data) {
  if (client.readyState === 1) client.send(JSON.stringify(data));
}

function broadcast(room, data) {
  const text = JSON.stringify(data);
  for (const client of room) {
    if (client.readyState === 1) client.send(text);
  }
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const roomId = url.searchParams.get("room") || "";

  if (!/^[a-z0-9]{4,16}$/.test(roomId)) return ws.close(4000, "bad room");

  if (!rooms.has(roomId)) rooms.set(roomId, new Set());
  const room = rooms.get(roomId);

  if (room.size >= MAX_PEOPLE_PER_ROOM) return ws.close(4001, "room full");

  ws.identity = pickIdentity(room);
  ws.alive = true;
  ws.recent = []; // স্প্যাম আটকাতে: শেষ কয়েকটা মেসেজের সময়
  room.add(ws);

  send(ws, { type: "welcome", you: ws.identity, count: room.size });
  broadcast(room, { type: "count", count: room.size });
  broadcast(room, { type: "system", text: `${ws.identity.emoji} ${ws.identity.name} ঢুকেছে` });

  ws.on("pong", () => (ws.alive = true));

  ws.on("message", (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (typeof data.text !== "string") return;
    const text = data.text.trim().slice(0, MAX_TEXT_LENGTH);
    if (!text) return;

    // ৫ সেকেন্ডে ৬টার বেশি মেসেজ নয়
    const now = Date.now();
    ws.recent = ws.recent.filter((t) => now - t < 5000);
    if (ws.recent.length >= 6) {
      return send(ws, { type: "system", text: "একটু ধীরে লেখো 🙂" });
    }
    ws.recent.push(now);

    broadcast(room, {
      type: "msg",
      from: ws.identity.id,
      name: ws.identity.name,
      emoji: ws.identity.emoji,
      hue: ws.identity.hue,
      text,
    });
  });

  ws.on("close", () => {
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(roomId); // সবাই বেরিয়ে গেলে ঘর মুছে যায়
    } else {
      broadcast(room, { type: "count", count: room.size });
      broadcast(room, { type: "system", text: `${ws.identity.emoji} ${ws.identity.name} বেরিয়ে গেছে` });
    }
  });
});

// প্রতি ৩০ সেকেন্ডে দেখা: কেউ কি চুপচাপ হারিয়ে গেছে?
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => {
  console.log(`চালু হয়েছে: http://localhost:${PORT}`);
});
