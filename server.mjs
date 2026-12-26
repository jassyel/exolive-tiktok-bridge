#!/usr/bin/env node
/**
 * ExoLive TikTok LIVE Bridge (AGPL-3.0-only standalone sidecar)
 *
 * Runs as an independent OS process communicating strictly over localhost/internal HTTP + NDJSON.
 * Isolates the AGPL-3.0-only `tiktok-live-connector` dependency from proprietary backend services.
 */

import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { TikTokLiveConnection } from "tiktok-live-connector";

const HOST = process.env.TIKTOK_BRIDGE_HOST || "127.0.0.1";
const PORT = Number(process.env.TIKTOK_BRIDGE_PORT || "8165");
const SHARED_SECRET = (process.env.TIKTOK_BRIDGE_SECRET || "").trim();
const MAX_CONCURRENT_STREAMS = Math.max(1, Number(process.env.TIKTOK_BRIDGE_MAX_STREAMS || "60"));
const CONNECT_TIMEOUT_MS = 18_000;

let activeStreams = 0;

function isAuthorized(req) {
  if (!SHARED_SECRET) return true;
  const authHeader = String(req.headers.authorization || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) return false;
  const token = authHeader.slice(7).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(SHARED_SECRET, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendNdjson(res, frame) {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`${JSON.stringify(frame)}\n`);
  } catch {
    // Client closed stream
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        service: "exolive-tiktok-bridge",
        license: "AGPL-3.0-only",
        activeStreams
      })
    );
    return;
  }

  if (!isAuthorized(req)) {
    res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }

  const streamMatch = req.method === "GET" && /^\/stream\/([^/]+)$/.exec(url.pathname);
  if (!streamMatch) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "not_found" }));
    return;
  }

  const username = decodeURIComponent(streamMatch[1]).trim().toLowerCase().replace(/^@/, "");
  if (!username || !/^[a-z0-9._-]{1,64}$/i.test(username)) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "invalid_username" }));
    return;
  }

  if (activeStreams >= MAX_CONCURRENT_STREAMS) {
    res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "capacity_exceeded" }));
    return;
  }

  activeStreams += 1;
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders?.();

  let closed = false;
  // NEVER pass enableExtendedGiftInfo: true (triggers paid EulerStream endpoint)
  const conn = new TikTokLiveConnection(username, {
    processInitialData: false
  });

  const keepalive = setInterval(() => {
    sendNdjson(res, { type: "ping", ts: Date.now() });
  }, 15_000);
  keepalive.unref?.();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    activeStreams = Math.max(0, activeStreams - 1);
    clearInterval(keepalive);
    try {
      conn.disconnect();
    } catch {
      // ignore
    }
    if (!res.writableEnded) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
  };

  req.on("close", cleanup);
  res.on("close", cleanup);

  for (const eventName of ["roomUser", "chat", "gift", "subscribe", "member", "like", "follow", "share"]) {
    conn.on(eventName, (payload) => {
      if (!closed) {
        sendNdjson(res, { type: eventName, payload });
      }
    });
  }

  conn.on("connected", (state) => {
    if (!closed) {
      sendNdjson(res, { type: "connected", payload: state || {} });
    }
  });

  conn.on("streamEnd", () => {
    sendNdjson(res, { type: "streamEnd" });
    cleanup();
  });

  conn.on("disconnected", () => {
    sendNdjson(res, { type: "disconnected" });
    cleanup();
  });

  conn.on("error", (err) => {
    const message = String(err?.message || err?.info || "Error de conexión en TikTok LIVE");
    sendNdjson(res, { type: "error", payload: { message } });
  });

  let timeoutId = null;
  try {
    const state = await Promise.race([
      conn.connect(),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("Tiempo de espera agotado al conectar con TikTok LIVE"));
        }, CONNECT_TIMEOUT_MS);
        timeoutId.unref?.();
      })
    ]);
    if (!closed) {
      sendNdjson(res, { type: "connected", payload: state || {} });
    }
  } catch (err) {
    sendNdjson(res, {
      type: "connect_error",
      payload: { message: String(err?.message || "No se pudo conectar al directo de TikTok") }
    });
    cleanup();
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[tiktok-bridge] Listening on http://${HOST}:${PORT} (AGPL-3.0-only isolated sidecar)`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
