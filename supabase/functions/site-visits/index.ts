import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const ALLOWED_ORIGIN = "https://looloosia.github.io";
const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

function koreanDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const value = (kind: string) => parts.find(p => p.type === kind)?.value ?? "";
  return value("year") + "-" + value("month") + "-" + value("day");
}

function privilegedKey() {
  const dictionary = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (dictionary) {
    try {
      const keys = JSON.parse(dictionary);
      if (typeof keys.default === "string" && keys.default) return keys.default;
    } catch { /* fallback to legacy secret */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}

async function makeDailyKey(secret: string, date: string, visitorId: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]
  );
  const bytes = new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, encoder.encode(date + ":" + visitorId)
  ));
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}


// The daily HMAC keys stored since Nov 17, 2026 are not linkable by themselves.
// When the *same browser* returns with its stored UUID, derive prior daily
// hashes on the server and match them without storing the plaintext UUID.
const LEGACY_FIRST_DAY = "2026-11-17";
const LEGACY_LAST_DAY = "2026-11-29";
const SESSION_GAP_MS = 30 * 60 * 1000;
type ServiceClient = ReturnType<typeof createClient>;

function priorDays() {
  const items: string[] = [];
  const end = new Date(LEGACY_LAST_DAY + "T00:00:00Z").getTime();
  const start = new Date(LEGACY_FIRST_DAY + "T00:00:00Z").getTime();
  for (let time = start; time <= end; time += 86400000)
    items.push(new Date(time).toISOString().slice(0, 10));
  return items;
}
async function findEarlierDays(admin: ServiceClient, secret: string, visitorId: string) {
  const candidates = await Promise.all(
    priorDays().map(async date => ({ date, key: await makeDailyKey(secret, date, visitorId) }))
  );
  const expected = new Map(candidates.map(pair => [pair.key, pair.date]));
  const { data, error } = await admin.from("site_visit_days")
    .select("visited_on,visitor_key")
    .in("visitor_key", candidates.map(item => item.key));
  if (error) throw error;
  return (data ?? []).filter(row => expected.get(row.visitor_key) === row.visited_on)
    .map(row => String(row.visited_on));
}
async function rememberAnonymousBrowser(
  admin: ServiceClient, secret: string, visitorId: string, today: string, confirmedGuest: boolean
) {
  const browserKey = await makeDailyKey(secret, "browser", visitorId);
  const now = new Date(), nowIso = now.toISOString();
  const { data: previous, error: previousError } = await admin.from("site_visitor_stats")
    .select("visitor_key,first_seen,visit_sessions,last_session_at,guest_confirmed")
    .eq("visitor_key", browserKey).maybeSingle();
  if (previousError) throw previousError;

  // Existing daily records are recovered only on a browser's first return.
  // For unreturned historical browsers, identity across dates remains unknown.
  let recoveredDates: string[] = [];
  if (!previous) {
    recoveredDates = await findEarlierDays(admin, secret, visitorId);
    const initialDates = [...new Set([...recoveredDates, today])].sort();
    const { error: createError } = await admin.from("site_visitor_stats").upsert({
      visitor_key: browserKey,
      first_seen: initialDates[0],
      last_seen: today,
      visit_days: initialDates.length,
      visit_sessions: 1,
      guest_confirmed: confirmedGuest,
      last_session_at: nowIso,
      updated_at: nowIso,
    }, { onConflict: "visitor_key", ignoreDuplicates: true });
    if (createError) throw createError;
  }
  const days = [...new Set([...recoveredDates, today])];
  const { error: dayError } = await admin.from("site_visitor_days").upsert(
    days.map(date => ({ visitor_key: browserKey, visited_on: date })),
    { onConflict: "visitor_key,visited_on", ignoreDuplicates: true }
  );
  if (dayError) throw dayError;

  const { count, error: countError } = await admin.from("site_visitor_days")
    .select("visited_on", { count: "exact", head: true })
    .eq("visitor_key", browserKey);
  if (countError) throw countError;

  const lastSession = previous ? new Date(previous.last_session_at).getTime() : NaN;
  const nextSession = previous && Number.isFinite(lastSession) &&
    now.getTime() - lastSession >= SESSION_GAP_MS;
  const sessionCount = previous
    ? Number(previous.visit_sessions ?? 1) + (nextSession ? 1 : 0)
    : 1;
  const { error: updateError } = await admin.from("site_visitor_stats")
    .update({
      first_seen: previous?.first_seen ?? days.slice().sort()[0],
      last_seen: today,
      visit_days: Math.max(1, count ?? 1),
      visit_sessions: sessionCount,
      guest_confirmed: confirmedGuest || Boolean(previous?.guest_confirmed),
      last_session_at: nextSession || !previous ? nowIso : previous.last_session_at,
      updated_at: nowIso,
    }).eq("visitor_key", browserKey);
  if (updateError) throw updateError;
}


async function rememberSignedInMember(admin: ServiceClient, memberId: string, today: string) {
  const now = new Date(), iso = now.toISOString();
  const { data: old, error: readError } = await admin.from("site_member_visit_stats")
    .select("member_id,first_seen,visit_sessions,last_session_at")
    .eq("member_id", memberId).maybeSingle();
  if (readError) throw readError;
  if (!old) {
    const { error } = await admin.from("site_member_visit_stats").upsert({
      member_id: memberId, first_seen: today, last_seen: today,
      visit_days: 1, visit_sessions: 1, last_session_at: iso, updated_at: iso
    }, { onConflict: "member_id", ignoreDuplicates: true });
    if (error) throw error;
  }
  const { error: dayError } = await admin.from("site_member_visit_days").upsert({
    member_id: memberId, visited_on: today
  }, { onConflict: "member_id,visited_on", ignoreDuplicates: true });
  if (dayError) throw dayError;

  const { count, error: countError } = await admin.from("site_member_visit_days")
    .select("visited_on", { count: "exact", head: true }).eq("member_id", memberId);
  if (countError) throw countError;
  const prev = old ? new Date(old.last_session_at).getTime() : NaN;
  const isNewSession = Boolean(old && Number.isFinite(prev) &&
    now.getTime() - prev >= SESSION_GAP_MS);
  const { error: updateError } = await admin.from("site_member_visit_stats").update({
    first_seen: old?.first_seen ?? today,
    last_seen: today, visit_days: Math.max(1,count??1),
    visit_sessions: old ? Number(old.visit_sessions||1) + Number(isNewSession) : 1,
    last_session_at: isNewSession || !old ? iso : old.last_session_at,
    updated_at: iso
  }).eq("member_id",memberId);
  if (updateError) throw updateError;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const origin = request.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) return reply(403, { error: "origin_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const key = privilegedKey();
  if (!url || !key) return reply(503, { error: "not_configured" });

  try {
    const payload = await request.json();
    const visitorId = String(payload?.visitorId ?? "");
    // Random browser-scoped ID; never store the plaintext ID.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorId)) {
      return reply(400, { error: "invalid_visitor_id" });
    }
    const day = koreanDate();
    const digest = await makeDailyKey(key, day, visitorId);
    const admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const inserted = await admin.from("site_visit_days")
      .upsert({ visited_on: day, visitor_key: digest },
        { onConflict: "visited_on,visitor_key", ignoreDuplicates: true });
    if (inserted.error) throw inserted.error;

    // The public counter must remain functional even if private visitor
    // statistics encounter a temporary error.
    try {
      const mode = String(payload?.visitMode || "");
      const authorization = request.headers.get("authorization") || "";
      const token = authorization.match(/^Bearer (.+)$/i)?.[1];
      if (mode === "member" && token) {
        // Never trust a user ID supplied in JSON. Verify the JWT with Supabase Auth.
        const session = await admin.auth.getUser(token);
        if (session.data.user && !session.error) {
          await rememberSignedInMember(admin,session.data.user.id,day);
        } else {
          console.warn("Member visitor token invalid; public counter retained.");
        }
      } else {
        // Earlier browser clients did not send login state; keep those unknown.
        const confirmedGuest = mode === "guest" && !token;
        await rememberAnonymousBrowser(admin,key,visitorId,day,confirmedGuest);
      }
    } catch (statsError) {
      console.error("Member/guest visitor statistics unavailable:", String(statsError));
    }

    const [all, today] = await Promise.all([
      admin.from("site_visit_days").select("visitor_key", { head: true, count: "exact" }),
      admin.from("site_visit_days").select("visitor_key", { head: true, count: "exact" }).eq("visited_on", day),
    ]);
    if (all.error) throw all.error;
    if (today.error) throw today.error;
    return reply(200, {
      total: all.count ?? 0,
      today: today.count ?? 0,
      counting: "one_per_browser_per_day",
      timezone: "Asia/Seoul",
    });
  } catch (error) {
    console.error("Site visit counting failed", String(error));
    return reply(500, { error: "counter_unavailable" });
  }
});
