// GET /api/health -> whether the AI tutor is configured (never reveals the key).
export default function handler(req, res) {
  const ai = Boolean((process.env.NEBIUS_API_KEY || "").trim() && (process.env.NEBIUS_MODEL_ID || "").trim());
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ ok: true, ai, model: ai ? process.env.NEBIUS_MODEL_ID : null });
}
