import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, PATCH, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "PATCH"].includes(req.method)) return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete" }, 503);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign-in required" }, 401);
  const token = authorization.slice(7);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json({ error: "Invalid session" }, 401);

  const adminClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: role, error: roleError } = await adminClient
    .from("user_roles")
    .select("role")
    .eq("user_id", userData.user.id)
    .maybeSingle();

  if (roleError) return json({ error: "Could not verify administrator role" }, 500);
  if (role?.role !== "admin") return json({ error: "Administrator access required" }, 403);

  if (req.method === "GET") {
    const { data, error } = await adminClient
      .from("listings")
      .select("*, profiles(username, avatar_url)")
      .in("status", ["pending", "rejected"])
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) return json({ error: "Could not load moderation queue" }, 500);
    return json({ listings: data ?? [] });
  }

  let input: { listingId?: string; status?: string; moderationNote?: string };
  try { input = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  if (!input.listingId || !/^[0-9a-f-]{36}$/i.test(input.listingId)) {
    return json({ error: "A valid listingId is required" }, 400);
  }
  if (!["approved", "rejected", "removed"].includes(input.status ?? "")) {
    return json({ error: "Status must be approved, rejected, or removed" }, 400);
  }

  const { data, error } = await adminClient
    .from("listings")
    .update({
      status: input.status,
      moderation_note: (input.moderationNote ?? "").slice(0, 1000) || null,
    })
    .eq("id", input.listingId)
    .select("id, status, moderation_note")
    .single();

  if (error) return json({ error: "Could not update listing" }, 500);
  return json({ listing: data });
});
