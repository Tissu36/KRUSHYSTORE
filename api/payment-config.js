export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const raw = process.env.SELLAUTH_CHECKOUT_URL;
  if (!raw) {
    return res.status(200).json({
      configured: false,
      message: "SellAuth checkout is waiting for store setup."
    });
  }

  let checkoutUrl;
  try {
    checkoutUrl = new URL(raw);
  } catch {
    return res.status(503).json({ error: "SellAuth checkout URL is invalid." });
  }

  if (checkoutUrl.protocol !== "https:" || checkoutUrl.username || checkoutUrl.password) {
    return res.status(503).json({ error: "SellAuth checkout must be a secure HTTPS URL." });
  }

  return res.status(200).json({
    configured: true,
    checkoutUrl: checkoutUrl.toString()
  });
}
