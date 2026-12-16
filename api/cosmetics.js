const API = "https://fortnite-api.com/v2/cosmetics/br/search/all";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const name = typeof req.query.name === "string" ? req.query.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    return res.status(400).json({ status: 400, error: "Enter a search term between 2 and 80 characters." });
  }

  try {
    const upstream = await fetch(
      API + "?name=" + encodeURIComponent(name) + "&matchMethod=contains&language=en",
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) }
    );

    const body = await upstream.json();
    if (!upstream.ok) {
      return res.status(upstream.status).json({
        status: upstream.status,
        error: "The cosmetics provider is temporarily unavailable."
      });
    }

    return res.status(200).json(body);
  } catch {
    return res.status(502).json({
      status: 502,
      error: "Could not reach the Fortnite cosmetics provider."
    });
  }
}
