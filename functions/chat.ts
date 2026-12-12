import { randomUUID } from "node:crypto";
import { attachDatabasePool, upgradeWebSocket } from "@neon/functions";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Pool } from "pg";

const ROOMS = new Set(["general", "random", "tech"]);
// Comma-separated. An empty list lets nobody in.
const ALLOWED_EMAILS = new Set(
  (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);
const CLOSE_FORBIDDEN = 4403; // keep in sync with src/hooks/useChatRoom.ts
const MAX_BODY = 2000;
const POLL_MS = 1_000;
const HEARTBEAT_MS = 20_000;
const DEAD_AFTER_MS = 60_000;

interface Conn {
  id: string;
  socket: WebSocket;
  room: string;
  userId: string;
  username: string;
  joinedAt: Date;
  lastPong: number;
  sentPresence: string;
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
attachDatabasePool(pool);

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL!));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL!).origin;

// Sockets held by this isolate only. Other isolates are reached through Postgres.
const conns = new Map<string, Conn>();
const seen = new Map<string, number>();

function send(socket: WebSocket, event: unknown) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
}

async function verify(token: string | null) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer });
    // The SDK also issues anonymous tokens; only real users may chat.
    if (!payload.sub || typeof payload.email !== "string") return null;
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    return {
      userId: payload.sub,
      username: name || payload.email.split("@")[0],
      allowed: ALLOWED_EMAILS.has(payload.email.toLowerCase()),
    };
  } catch {
    return null;
  }
}

/** Delivers new messages and presence changes. Idle isolates never query, so the database can suspend. */
async function sync() {
  if (conns.size === 0) return;

  const [messages, presence] = await Promise.all([
    pool.query(
      `select id, room, user_id, username, body, created_at from chat_messages
       where created_at > now() - interval '30 seconds' order by created_at`
    ),
    pool.query(
      `select conn_id, room, user_id, username from chat_presence
       where last_seen > now() - interval '60 seconds' order by joined_at, conn_id`
    ),
  ]);

  for (const row of messages.rows) {
    if (seen.has(row.id)) continue;
    seen.set(row.id, Date.now());
    for (const conn of conns.values()) {
      if (conn.room !== row.room || row.created_at < conn.joinedAt) continue;
      send(conn.socket, {
        type: "message",
        id: row.id,
        userId: row.user_id,
        username: row.username,
        message: row.body,
        timestamp: row.created_at,
      });
    }
  }

  for (const conn of conns.values()) {
    const users = presence.rows
      .filter((row) => row.room === conn.room)
      .map((row) => ({ id: row.conn_id, userId: row.user_id, username: row.username }));
    const snapshot = JSON.stringify(users);
    if (snapshot === conn.sentPresence) continue;
    conn.sentPresence = snapshot;
    send(conn.socket, { type: "presence", users });
  }
}

// Runs one sync at a time; a request made mid-sync triggers one more pass.
let running = false;
let again = false;
async function requestSync() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await sync();
    } while (again);
  } catch (err) {
    console.error("[sync]", err);
  } finally {
    running = false;
  }
}

async function heartbeat() {
  const now = Date.now();
  for (const [id, at] of seen) if (now - at > 120_000) seen.delete(id);
  if (conns.size === 0) return;

  for (const conn of conns.values()) {
    if (now - conn.lastPong > DEAD_AFTER_MS) {
      conn.socket.close();
      void leave(conn);
    } else {
      send(conn.socket, { type: "ping" });
    }
  }
  try {
    await pool.query("update chat_presence set last_seen = now() where conn_id = any($1::uuid[])", [
      [...conns.keys()],
    ]);
    await pool.query("delete from chat_presence where last_seen < now() - interval '60 seconds'");
    await pool.query("delete from chat_messages where created_at < now() - interval '5 minutes'");
  } catch (err) {
    console.error("[heartbeat]", err);
  }
}

setInterval(() => void requestSync(), POLL_MS).unref();
setInterval(() => void heartbeat(), HEARTBEAT_MS).unref();

async function leave(conn: Conn) {
  conns.delete(conn.id);
  try {
    await pool.query("delete from chat_presence where conn_id = $1", [conn.id]);
  } catch (err) {
    console.error("[leave]", err); // the heartbeat purge removes the row later
  }
  void requestSync();
}

async function join(conn: Conn) {
  try {
    const { rows } = await pool.query(
      `insert into chat_presence (conn_id, room, user_id, username)
       values ($1, $2, $3, $4) returning joined_at`,
      [conn.id, conn.room, conn.userId, conn.username]
    );
    conn.joinedAt = rows[0].joined_at;
  } catch (err) {
    console.error("[join]", err);
    conn.socket.close(1011, "join failed");
    return;
  }
  if (conn.socket.readyState !== WebSocket.OPEN) return leave(conn);
  conns.set(conn.id, conn);
  send(conn.socket, { type: "joined", room: conn.room });
  void requestSync();
}

async function receive(conn: Conn, data: unknown) {
  conn.lastPong = Date.now();
  let event: { type?: unknown; body?: unknown } | null;
  try {
    event = JSON.parse(String(data));
  } catch {
    return;
  }
  if (event?.type !== "message" || typeof event.body !== "string") return;

  const body = event.body.trim();
  if (!conns.has(conn.id) || !body || body.length > MAX_BODY) {
    send(conn.socket, { type: "error" });
    return;
  }
  try {
    await pool.query(
      "insert into chat_messages (room, user_id, username, body) values ($1, $2, $3, $4)",
      [conn.room, conn.userId, conn.username, body]
    );
    void requestSync();
  } catch (err) {
    console.error("[message]", err);
    send(conn.socket, { type: "error" });
  }
}

export default async function handler(request: Request): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected a websocket upgrade", { status: 426 });
  }

  const params = new URL(request.url).searchParams;
  const room = params.get("room") ?? "";
  if (!ROOMS.has(room)) return new Response("unknown room", { status: 404 });

  const user = await verify(params.get("token"));
  if (!user) return new Response("unauthorized", { status: 401 });

  const { socket, response } = upgradeWebSocket(request);
  if (!user.allowed) {
    // Browsers can't read a rejected handshake's status, so refuse with a close code.
    socket.addEventListener("open", () => socket.close(CLOSE_FORBIDDEN, "not allowed"));
    return response;
  }
  const conn: Conn = {
    id: randomUUID(),
    socket,
    room,
    userId: user.userId,
    username: user.username,
    joinedAt: new Date(),
    lastPong: Date.now(),
    sentPresence: "",
  };
  socket.addEventListener("open", () => void join(conn));
  socket.addEventListener("message", (event) => void receive(conn, event.data));
  socket.addEventListener("close", () => {
    if (conns.has(conn.id)) void leave(conn);
  });
  return response;
}
