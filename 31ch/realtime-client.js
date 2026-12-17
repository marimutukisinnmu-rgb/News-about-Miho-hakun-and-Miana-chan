/* 31ch live refresh notifications using Supabase private Broadcast.
 * Broadcast payloads are signals only; row data is always fetched through RLS.
 */
(() => {
  "use strict";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  class Ch31Realtime {
    constructor(supabase, onEvent) {
      this.supabase = supabase;
      this.onEvent = typeof onEvent === "function" ? onEvent : () => {};
      this.channel = null;
      this.threadId = null;
      this.subscribed = false;
    }

    isSubscribed() { return this.subscribed; }

    async connect(threadId) {
      if (!UUID_RE.test(String(threadId))) return;
      this.disconnect();
      this.threadId = threadId;

      const channel = this.supabase.channel(`ch31:thread:${threadId}`, {
        config: { private: true }
      });
      this.channel = channel;
      this.subscribed = false;

      channel
        .on("broadcast", { event: "refresh" }, payload => {
          const data = payload && payload.payload ? payload.payload : payload;
          if (!data || String(data.thread_id || "") !== this.threadId) return;
          this.onEvent({
            type: "event",
            event: "refresh",
            threadId: this.threadId
          });
        })
        .subscribe((status, error) => {
          this.subscribed = status === "SUBSCRIBED";
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.warn("31ch realtime channel unavailable", status, error || "");
          }
        });
    }

    disconnect() {
      const channel = this.channel;
      this.channel = null;
      this.threadId = null;
      this.subscribed = false;
      if (channel) {
        void this.supabase.removeChannel(channel);
      }
    }
  }

  window.Ch31Realtime = Ch31Realtime;
})();
