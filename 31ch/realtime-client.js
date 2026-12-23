/* 31ch live refresh notifications over Cloudflare Durable Objects. */
(() => {
 "use strict";
 const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const WS_BASE="wss://mhn-31ch.marimu-tukisinnmu.workers.dev/ws/";
 class Ch31Realtime{
  constructor(_supabase,onEvent){this.onEvent=typeof onEvent==="function"?onEvent:()=>{};this.socket=null;this.threadId=null;this.subscribed=false;}
  isSubscribed(){return this.subscribed;}
  connect(id){if(!UUID_RE.test(String(id)))return;this.disconnect();this.threadId=id;const ws=new WebSocket(WS_BASE+encodeURIComponent(id));this.socket=ws;ws.onopen=()=>{this.subscribed=true;};ws.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==="event"&&m.threadId===this.threadId)this.onEvent(m);}catch(_){}};ws.onclose=()=>{this.subscribed=false;};ws.onerror=()=>{this.subscribed=false;};}
  disconnect(){const s=this.socket;this.socket=null;this.threadId=null;this.subscribed=false;if(s&&s.readyState<2)s.close(1000,"navigation");}
 }
 window.Ch31Realtime=Ch31Realtime;
})();