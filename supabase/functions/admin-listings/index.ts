import { createClient } from "npm:@supabase/supabase-js@2.58.0";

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

function readKeyMap(name: string): Record<string, string> {
  try { return JSON.parse(Deno.env.get(name) ?? "{}"); } catch { return {}; }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "PATCH"].includes(req.method)) return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? readKeyMap("SUPABASE_PUBLISHABLE_KEYS").default;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? readKeyMap("SUPABASE_SECRET_KEYS").default;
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
    .select("role,is_suspended")
    .eq("user_id", userData.user.id)
    .maybeSingle();

  if (roleError) return json({ error: "Could not verify administrator role" }, 500);
  if (role?.role !== "admin" || role.is_suspended) return json({ error: "Administrator access required" }, 403);

  if (req.method === "GET") {
    const [listingResult, reportResult, userResult, roleResult, profileResult] = await Promise.all([
      adminClient.from("listings").select("id,title,description,price_cad,category,platform,status,created_at,seller_id,profiles(username)").in("status", ["pending", "rejected"]).order("created_at", { ascending: true }).limit(100),
      adminClient.from("listing_reports").select("id,listing_id,reporter_id,reason,status,created_at,listings(title)").eq("status", "open").order("created_at", { ascending: true }).limit(100),
      adminClient.auth.admin.listUsers({ page: 1, perPage: 100 }),
      adminClient.from("user_roles").select("user_id,role,is_suspended"),
      adminClient.from("profiles").select("id,username"),
    ]);
    if (listingResult.error || reportResult.error || userResult.error || roleResult.error || profileResult.error) {
      return json({ error: "Could not load admin dashboard data" }, 500);
    }
    const roles = new Map((roleResult.data ?? []).map((item) => [item.user_id, item]));
    const profiles = new Map((profileResult.data ?? []).map((item) => [item.id, item]));
    const users = (userResult.data.users ?? []).map((user) => ({
      id: user.id,
      email: user.email ?? "",
      created_at: user.created_at,
      username: profiles.get(user.id)?.username ?? "Player",
      role: roles.get(user.id)?.role ?? "member",
      is_suspended: roles.get(user.id)?.is_suspended ?? false,
    }));
    return json({
      listings: listingResult.data ?? [],
      reports: reportResult.data ?? [],
      users,
    });
  }

  let input: {
    action?: string;
    listingId?: string;
    reportId?: string;
    userId?: string;
    status?: string;
    role?: string;
    isSuspended?: boolean;
    moderationNote?: string;
  };
  try { input = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  if (input.action === "moderate_listing") {
    if (!input.listingId || !/^[0-9a-f-]{36}$/i.test(input.listingId)) return json({ error: "A valid listingId is required" }, 400);
    if (!["approved", "rejected", "removed"].includes(input.status ?? "")) return json({ error: "Invalid listing status" }, 400);
    const { data, error } = await adminClient.from("listings").update({
      status: input.status,
      moderation_note: (input.moderationNote ?? "").slice(0, 1000) || null,
    }).eq("id", input.listingId).select("id,status,moderation_note").single();
    if (error) return json({ error: "Could not update listing" }, 500);
    return json({ listing: data });
  }

  if (input.action === "update_report") {
    if (!input.reportId || !/^[0-9a-f-]{36}$/i.test(input.reportId)) return json({ error: "A valid reportId is required" }, 400);
    if (!["resolved", "dismissed"].includes(input.status ?? "")) return json({ error: "Invalid report status" }, 400);
    const { data, error } = await adminClient.from("listing_reports").update({ status: input.status })
      .eq("id", input.reportId).select("id,status").single();
    if (error) return json({ error: "Could not update report" }, 500);
    return json({ report: data });
  }

  if (input.action === "update_user") {
    if (!input.userId || !/^[0-9a-f-]{36}$/i.test(input.userId)) return json({ error: "A valid userId is required" }, 400);
    if (input.userId === userData.user.id) return json({ error: "You cannot change your own administrator status" }, 400);
    if (!["member", "admin"].includes(input.role ?? "") || typeof input.isSuspended !== "boolean") {
      return json({ error: "Provide a valid role and suspension state" }, 400);
    }
    const { data, error } = await adminClient.from("user_roles").update({
      role: input.role,
      is_suspended: input.isSuspended,
    }).eq("user_id", input.userId).select("user_id,role,is_suspended").single();
    if (error) return json({ error: "Could not update user" }, 500);
    return json({ user: data });
  }

  return json({ error: "Unknown admin action" }, 400);
});
