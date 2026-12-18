// নামহীন আড্ডা — server (পুরোপুরি বেনামী সংস্করণ)
// কাজ: (১) ওয়েবপেজ দেখানো (২) একই ঘরের মানুষদের মেসেজ পৌঁছে দেওয়া।
// কোনো ডাটাবেস নেই, কোনো লগ নেই, তাই মেসেজ কোথাও জমা থাকে না।
//
// বেনামী রাখার নিয়ম:
//  - কারো নাম, আইডি বা রঙ নেই। সবার মেসেজ দেখতে একই।
//  - প্রতিটা মেসেজে শুধু লেখা যায়। সাথে "mine" নামে একটা হ্যাঁ/না চিহ্ন যায়,
//    যেটা শুধু প্রেরকের নিজের কাছে "হ্যাঁ" হয়, যাতে সে নিজের মেসেজ ডানদিকে দেখে।
//  - কে ঢুকল বা বেরোল সেই খবর যায় না। শুধু কতজন আছে সেই সংখ্যা যায়।

const http = require("http");
const fs = require("fs");
const path = require("path");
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

function send(client, data) {
  if (client.readyState === 1) client.send(JSON.stringify(data));
}

function broadcast(room, data) {
  const text = JSON.stringify(data);
  for (const client of room) {
    if (client.readyState === 1) client.send(text);
  }
}

// মেসেজ সবাইকে পাঠানো হয় একই চেহারায়। শুধু প্রেরকের কপিতে mine: true থাকে।
function broadcastMessage(room, sender, text) {
  for (const client of room) {
    send(client, { type: "msg", mine: client === sender, text });
  }
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, "http://localhost");
  const roomId = url.searchParams.get("room") || "";

  if (!/^[a-z0-9]{4,16}$/.test(roomId)) return ws.close(4000, "bad room");

  if (!rooms.has(roomId)) rooms.set(roomId, new Set());
  const room = rooms.get(roomId);

  if (room.size >= MAX_PEOPLE_PER_ROOM) return ws.close(4001, "room full");

  ws.alive = true;
  ws.recent = []; // স্প্যাম আটকাতে: শেষ কয়েকটা মেসেজের সময়
  room.add(ws);

  send(ws, { type: "welcome", count: room.size });
  broadcast(room, { type: "count", count: room.size });

  ws.on("pong", () => (ws.alive = true));

  ws.on("message", (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!data || typeof data.text !== "string") return;
    const text = data.text.trim().slice(0, MAX_TEXT_LENGTH);
    if (!text) return;

    // ৫ সেকেন্ডে ৬টার বেশি মেসেজ নয়
    const now = Date.now();
    ws.recent = ws.recent.filter((t) => now - t < 5000);
    if (ws.recent.length >= 6) {
      return send(ws, { type: "system", text: "একটু ধীরে লেখো 🙂" });
    }
    ws.recent.push(now);

    broadcastMessage(room, ws, text);
  });

  ws.on("close", () => {
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(roomId); // সবাই বেরিয়ে গেলে ঘর মুছে যায়
    } else {
      broadcast(room, { type: "count", count: room.size });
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
