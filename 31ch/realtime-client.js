/* Optional WebSocket event client for 31ch.
 * Events are signals only. Supabase remains the source of truth.
 */
(() => {
  "use strict";

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  class Ch31Realtime {
    constructor(onEvent, options = {}) {
      this.onEvent = typeof onEvent === "function" ? onEvent : () => {};
      this.basePath = options.basePath || "/ws/";
      this.socket = null;
      this.threadId = null;
      this.retry = 0;
      this.timer = null;
      this.closedByUser = false;
    }

    connect(threadId) {
      if (!UUID_RE.test(String(threadId))) return;
      this.disconnect();
      this.closedByUser = false;
      this.threadId = threadId;
      this.open();
    }

    open() {
      if (!this.threadId || this.closedByUser) return;
      const scheme = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${scheme}//${location.host}${this.basePath}${this.threadId}`);
      this.socket = socket;

      socket.addEventListener("open", () => {
        this.retry = 0;
        socket.send(JSON.stringify({ type: "ping" }));
      });
      socket.addEventListener("message", event => {
        if (typeof event.data !== "string" || event.data.length > 2048) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (!message || typeof message !== "object") return;
        if (message.type === "event" &&
            message.threadId === this.threadId &&
            ["refresh", "thread_deleted"].includes(message.event)) {
          this.onEvent(message);
        }
      });
      socket.addEventListener("close", () => {
        if (this.closedByUser || this.socket !== socket) return;
        const delay = Math.min(30000, 1000 * (2 ** this.retry++));
        this.timer = setTimeout(() => this.open(), delay);
      });
    }

    disconnect() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.socket) {
        const old = this.socket;
        this.socket = null;
        old.close(1000, "navigation");
      }
      this.closedByUser = true;
    }
  }

  window.Ch31Realtime = Ch31Realtime;
})();
