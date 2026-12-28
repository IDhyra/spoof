// Jalankan: node server.js (Node 18+), lalu buka http://localhost:3000
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
// 24 lingkaran radius 250 NM untuk menutup kotak 94–142 BT, 11 LS–6,5 LU
const POINTS = [-8, -2.25, 3.5].flatMap(lat =>
  [97, 103, 109, 115, 121, 127, 133, 139].map(lon => [lat, lon]));

const planes = new Map();
const status = { lastOk: 0, error: "", done: 0, total: POINTS.length, sweeps: 0 };
let lastViewer = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function ingest(a) {
  if (typeof a.lat !== "number" || typeof a.lon !== "number") return;
  if (a.lat < -11 || a.lat > 6.5 || a.lon < 94 || a.lon > 142) return;
  const posTime = Date.now() - (a.seen_pos || 0) * 1000;
  const old = planes.get(a.hex);
  if (old && old.posTime > posTime) return;
  const trail = old ? old.trail : [];
  const last = trail[trail.length - 1];
  if (!last || last[0] !== a.lat || last[1] !== a.lon) trail.push([a.lat, a.lon]);
  if (trail.length > 300) trail.shift();
  planes.set(a.hex, { ...a, posTime, trail });
}

async function poll() {
  let i = 0;
  for (;;) {
    // Berhenti meminta data jika tidak ada halaman yang terbuka
    if (Date.now() - lastViewer > 30000) { await sleep(1000); continue; }
    const [lat, lon] = POINTS[i];
    let wait = 1100; // batas publik adsb.fi: 1 permintaan per detik
    try {
      const res = await fetch(`https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/250`,
        { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`adsb.fi HTTP ${res.status}`);
      const json = await res.json();
      (json.aircraft || json.ac || []).forEach(ingest);
      status.lastOk = Date.now();
      status.error = "";
    } catch (e) {
      status.error = e.message;
      wait = 5000;
    }
    i = (i + 1) % POINTS.length;
    status.done = i;
    if (i === 0) status.sweeps++;
    await sleep(wait);
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/aircraft") {
    lastViewer = Date.now();
    const sel = url.searchParams.get("sel");
    const aircraft = [];
    for (const [hex, p] of planes) {
      if (Date.now() - p.posTime > 120000) { planes.delete(hex); continue; }
      const { trail, ...rest } = p;
      aircraft.push(hex === sel ? p : rest);
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ now: Date.now(), status, aircraft }));
  }
  if (url.pathname !== "/") { res.writeHead(404); return res.end(); }
  fs.readFile(path.join(__dirname, "index.html"), (err, html) => {
    res.writeHead(err ? 500 : 200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(err ? "index.html tidak ditemukan" : html);
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Buka http://localhost:${PORT}`));

poll();
