export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    return res.status(503).json({
      error: "KRUSHYSTORE backend is not configured yet.",
      code: "BACKEND_NOT_CONFIGURED"
    });
  }

  return res.status(200).json({
    supabaseUrl: url,
    supabasePublishableKey: publishableKey
  });
}
