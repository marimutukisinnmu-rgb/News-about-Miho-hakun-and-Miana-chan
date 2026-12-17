import { DurableObject } from "cloudflare:workers";

interface Env {
  ASSETS: Fetcher;
  THREAD_EVENTS: DurableObjectNamespace<ThreadEvents>;
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      return json({ ok: true, service: "31ch-worker" });
    }

    if (url.pathname === "/api/threads/notify" && request.method === "POST") {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin && origin !== "https://marimutukisinnmu-rgb.github.io") {
        return json({ error: "origin_not_allowed" }, 403);
      }

      const auth = request.headers.get("authorization") || "";
      const expected = request.headers.get("x-31ch-notify-secret") || "";
      // Notifications are authenticated server-to-server only. Never expose this secret to browsers.
      if (!expected || auth !== `Bearer ${expected}`) {
        return json({ error: "unauthorized" }, 401);
      }

      let body: { threadId?: string; event?: string };
      try {
        body = await request.json();
      } catch {
        return json({ error: "invalid_json" }, 400);
      }

      const threadId = String(body.threadId || "");
      const event = String(body.event || "refresh");
      if (!isUuid(threadId) || !["refresh", "thread_deleted"].includes(event)) {
        return json({ error: "invalid_event" }, 400);
      }

      const id = env.THREAD_EVENTS.idFromName(threadId);
      const stub = env.THREAD_EVENTS.get(id);
      return stub.fetch("https://thread-events.internal/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, threadId }),
      });
    }

    if (url.pathname.startsWith("/ws/")) {
      const threadId = url.pathname.slice(4);
      if (!isUuid(threadId)) return json({ error: "invalid_thread_id" }, 400);
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "websocket_upgrade_required" }, 426);
      }
      const id = env.THREAD_EVENTS.idFromName(threadId);
      return env.THREAD_EVENTS.get(id).fetch(request);
    }

    // Keep static assets as the default path; the board remains in its existing folder.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class ThreadEvents extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/publish" && request.method === "POST") {
      let message: { event?: string; threadId?: string };
      try {
        message = await request.json();
      } catch {
        return json({ error: "invalid_json" }, 400);
      }

      if (!["refresh", "thread_deleted"].includes(String(message.event))) {
        return json({ error: "invalid_event" }, 400);
      }

      const payload = JSON.stringify({
        type: "event",
        event: message.event,
        threadId: String(message.threadId || ""),
      });

      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(payload);
        } catch (error) {
          console.warn("websocket send failed", error);
        }
      }
      return json({ ok: true, connections: this.ctx.getWebSockets().length });
    }

    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "websocket_upgrade_required" }, 426);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectedAt: Date.now() });
    server.send(JSON.stringify({ type: "ready" }));

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Clients can request a resync, but cannot publish events or mutate board data.
    if (typeof message !== "string" || message.length > 128) {
      socket.close(1003, "unsupported message");
      return;
    }
    try {
      const parsed = JSON.parse(message) as { type?: string };
      if (parsed.type === "ping") {
        socket.send(JSON.stringify({ type: "pong", at: Date.now() }));
      }
    } catch {
      socket.close(1003, "invalid message");
    }
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
      socket.close(code, reason);
    } else {
      socket.close();
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    socket.close(1011, "websocket error");
  }
}
