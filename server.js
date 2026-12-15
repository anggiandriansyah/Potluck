const http = require("http");
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const DATA_FILE = path.join(DIR, "potloki-state.json");

const DEFAULT_CATEGORIES = [
  { id: "karbo", name: "Karbohidrat", count: 3, color: "#0f766e" },
  { id: "lauk", name: "Lauk Utama", count: 8, color: "#c2410c" },
  { id: "camilan", name: "Camilan", count: 3, color: "#b45309" },
  { id: "dessert", name: "Dessert & Buah", count: 3, color: "#9f1239" },
  { id: "minuman", name: "Minuman", count: 2, color: "#64748b" }
];

function buildInterleavedSlots(catList) {
  const groups = catList
    .map(function (c) { return { catId: c.id, count: c.count }; })
    .filter(function (g) { return g.count > 0; })
    .sort(function (a, b) { return b.count - a.count; });

  const total = groups.reduce(function (s, g) { return s + g.count; }, 0);
  const res = new Array(total);
  const order = [];
  for (let i = 0; i < total; i += 2) order.push(i);
  for (let i = 1; i < total; i += 2) order.push(i);

  let cursor = 0;
  groups.forEach(function (g) {
    for (let k = 0; k < g.count; k++) {
      res[order[cursor]] = g.catId;
      cursor += 1;
    }
  });
  return res;
}

function createInitialState() {
  return {
    categories: DEFAULT_CATEGORIES,
    slots: buildInterleavedSlots(DEFAULT_CATEGORIES),
    assignments: []
  };
}

function loadState() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      if (parsed && Array.isArray(parsed.slots) && Array.isArray(parsed.assignments)) {
        return parsed;
      }
    }
  } catch (err) {
    // Fallback to initial state
  }
  const init = createInitialState();
  saveState(init);
  return init;
}

function saveState(state) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch (err) {
    // Ignore disk write error
  }
}

let state = loadState();

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req, callback) {
  let raw = "";
  req.on("data", function (chunk) {
    raw += chunk;
    if (raw.length > 1e5) req.destroy();
  });
  req.on("end", function () {
    try {
      callback(null, raw ? JSON.parse(raw) : {});
    } catch (err) {
      callback(err);
    }
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

const server = http.createServer(function (req, res) {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/api/state" && req.method === "GET") {
    return sendJson(res, 200, state);
  }

  if (urlPath === "/api/spin" && req.method === "POST") {
    return readBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: "Format data tidak valid." });

      const deviceId = String(body.deviceId || "").trim();
      const name = String(body.name || "").trim().slice(0, 40);
      const pickedIndex = Number(body.pickedIndex);
      const spunAt = String(body.spunAt || "");

      if (!deviceId || !name) {
        return sendJson(res, 400, { error: "Nama dan device ID wajib diisi." });
      }

      const existing = state.assignments.find(function (a) { return a.deviceId === deviceId; });
      if (existing) {
        return sendJson(res, 409, { error: "Perangkat ini sudah melakukan spin.", existing: existing, state: state });
      }

      if (state.slots.length === 0) {
        return sendJson(res, 409, { error: "Semua slot sudah habis.", state: state });
      }

      const safeIdx = Number.isInteger(pickedIndex) && pickedIndex >= 0 && pickedIndex < state.slots.length
        ? pickedIndex
        : Math.floor(Math.random() * state.slots.length);

      const catId = state.slots.splice(safeIdx, 1)[0];
      const cat = state.categories.find(function (c) { return c.id === catId; }) || { name: "Kategori", color: "#64748b" };

      const record = {
        turnNumber: state.assignments.length + 1,
        deviceId: deviceId,
        name: name,
        categoryId: catId,
        categoryName: cat.name,
        categoryColor: cat.color,
        spunAt: spunAt
      };
      state.assignments.push(record);
      saveState(state);

      return sendJson(res, 200, { ok: true, record: record, state: state });
    });
  }

  const filePath = path.join(DIR, urlPath === "/" ? "index.html" : urlPath);
  if (!filePath.startsWith(DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

server.on("error", function (e) {
  if (e.code === "EADDRINUSE") {
    server.listen(0, "127.0.0.1");
  } else {
    throw e;
  }
});

server.listen(8000, "127.0.0.1", function () {
  console.log("SERVING http://localhost:" + server.address().port);
});
