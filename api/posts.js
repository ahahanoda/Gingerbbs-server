// In-memory fallback store (used when KV_REST_API_URL is not configured)
const memoryStore = {
  general: [
    {
      id: "1700000000001",
      board: "general",
      name: "System",
      device: "SH-02D (Android 2.3.5)",
      body: "Welcome to GingerBBS! Connected directly from Android 2.3 via TLS 1.2 (mbedTLS).",
      createdAt: new Date().toISOString()
    }
  ],
  devices: [],
  dev: []
};

const VALID_BOARDS = ["general", "devices", "dev"];

function sanitize(str, maxLen) {
  if (typeof str !== "string") return "";
  return str
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, maxLen);
}

// Upstash / Vercel KV REST helper
async function kvCommand(args) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error(`KV error: ${res.status}`);
  const data = await res.json();
  return data.result;
}

async function getPosts(board, limit) {
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    const rawList = await kvCommand(["LRANGE", `bbs:${board}`, 0, limit - 1]);
    if (!Array.isArray(rawList)) return [];
    return rawList.map((item) => {
      try {
        return JSON.parse(item);
      } catch {
        return null;
      }
    }).filter(Boolean);
  }
  const list = memoryStore[board] || [];
  return list.slice(0, limit);
}

async function addPost(board, post) {
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    const key = `bbs:${board}`;
    await kvCommand(["LPUSH", key, JSON.stringify(post)]);
    await kvCommand(["LTRIM", key, 0, 199]); // Keep latest 200 posts per board
    return;
  }
  if (!memoryStore[board]) memoryStore[board] = [];
  memoryStore[board].unshift(post);
  if (memoryStore[board].length > 200) {
    memoryStore[board].length = 200;
  }
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    if (req.method === "GET") {
      const boardParam = sanitize(req.query.board || "general", 20).toLowerCase();
      const board = VALID_BOARDS.includes(boardParam) ? boardParam : "general";
      const limit = Math.min(Math.max(parseInt(req.query.limit || "50", 10) || 50, 1), 100);

      const posts = await getPosts(board, limit);
      return res.status(200).json({
        ok: true,
        board,
        count: posts.length,
        posts
      });
    }

    if (req.method === "POST") {
      let payload = req.body;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {
          return res.status(400).json({ ok: false, error: "Invalid JSON" });
        }
      }
      if (!payload || typeof payload !== "object") {
        return res.status(400).json({ ok: false, error: "Missing body" });
      }

      const boardParam = sanitize(payload.board || "general", 20).toLowerCase();
      const board = VALID_BOARDS.includes(boardParam) ? boardParam : "general";
      const name = sanitize(payload.name, 30) || "Anonymous";
      const device = sanitize(payload.device, 40) || "Android 2.3";
      const body = sanitize(payload.body, 500);

      if (!body) {
        return res.status(400).json({ ok: false, error: "Message body is required" });
      }

      const post = {
        id: String(Date.now()),
        board,
        name,
        device,
        body,
        createdAt: new Date().toISOString()
      };

      await addPost(board, post);
      return res.status(201).json({
        ok: true,
        post
      });
    }

    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || "Internal server error"
    });
  }
}
