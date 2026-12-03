import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_ORIGIN = "https://marimutukisinnmu-rgb.github.io";

const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : "null",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Content-Type": "application/json; charset=utf-8"
});
function json(status: number, payload: Record<string, unknown>, origin: string | null) {
  return new Response(JSON.stringify(payload), { status, headers: corsHeaders(origin) });
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
async function callRpc(name: string, args: Record<string, unknown>) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      "apikey": SERVICE_KEY,
      "Authorization": `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify(args)
  });
  const raw = await response.text();
  let data: unknown = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) {
    const code = typeof data === "object" && data && "code" in data
      ? String((data as {code: unknown}).code) : "";
    throw Object.assign(new Error("Database request failed"), { status: response.status, code });
  }
  return data;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") {
    if (origin !== ALLOWED_ORIGIN) return new Response(null, { status: 403 });
    return new Response("ok", { headers: corsHeaders(origin) });
  }
  if (request.method !== "POST" || origin !== ALLOWED_ORIGIN) {
    return json(403, { error: "ORIGIN_NOT_ALLOWED" }, origin);
  }
  if (!SUPABASE_URL || !SERVICE_KEY) return json(500, { error: "SERVER_CONFIGURATION_ERROR" }, origin);

  try {
    const rawBody = await request.text();
    if (rawBody.length > 10000) return json(413, { error: "REQUEST_TOO_LARGE" }, origin);
    const body = JSON.parse(rawBody);
    const action = String(body?.action || "");
    const ip = request.headers.get("cf-connecting-ip")
      || request.headers.get("x-real-ip")
      || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      || "";
    const clientKey = String(body?.clientKey || "").slice(0, 100);
    const userAgent = (request.headers.get("user-agent") || "unknown").slice(0, 180);
    const limiterIdentity = ip ? "ip:" + ip : "browser:" + userAgent + ":" + clientKey;
    // The raw IP is never persisted; only a keyed one-way hash is passed to Postgres.
    const rateKey = await sha256(limiterIdentity + ":" + SERVICE_KEY);

    if (action === "create_thread") {
      const title = String(body?.title || "").trim();
      const text = String(body?.body || "").trim();
      if (title.length < 1 || title.length > 120 || text.length < 1 || text.length > 2000) {
        return json(400, { error: "INVALID_INPUT" }, origin);
      }
      const data = await callRpc("ch31_guest_create_thread", {p_title:title,p_body:text,p_rate_key:rateKey});
      return json(200, {threadId:data}, origin);
    }
    if (action === "create_reply") {
      const threadId = String(body?.threadId || "");
      const text = String(body?.body || "").trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(threadId)
        || text.length < 1 || text.length > 2000) return json(400, {error:"INVALID_INPUT"}, origin);
      const data = await callRpc("ch31_guest_create_reply", {p_thread_id:threadId,p_body:text,p_rate_key:rateKey});
      return json(200, {postId:data}, origin);
    }
    if (action === "report") {
      const postId = Number(body?.postId);
      const reason = String(body?.reason || "");
      const detail = String(body?.detail || "").trim();
      if (!Number.isSafeInteger(postId) || postId < 1
        || !["spam","harassment","personal_info","copyright","other"].includes(reason)
        || detail.length > 500) return json(400, {error:"INVALID_INPUT"}, origin);
      const data = await callRpc("ch31_guest_submit_report", {p_post_id:postId,p_reason:reason,p_detail:detail,p_rate_key:rateKey});
      return json(200, {reportId:data}, origin);
    }
    return json(400, {error:"UNKNOWN_ACTION"}, origin);
  } catch (error) {
    const status = (error as {status?:number}).status || 500;
    const code = (error as {code?:string}).code || "";
    if (code === "P0001") return json(429, {error:"RATE_LIMITED"}, origin);
    if (code === "P0002") return json(404, {error:"NOT_FOUND"}, origin);
    if (code === "22023") return json(400, {error:"INVALID_INPUT"}, origin);
    console.error("ch31-guest-post request failed", status, code);
    return json(status >= 400 && status < 500 ? status : 500, {error:status===500?"SERVER_ERROR":"REQUEST_FAILED"}, origin);
  }
});
