// POST /api/tutor
// Body: { pathwayId, stepIndex, mode, level, lang, question, history }
// Grounds an open model on Nebius Token Factory in the curated fact sheet for
// one pathway step, and returns { text, telemetry } for the runtime badge.
// The API key stays on the server (Vercel environment variable).

import { getPathway, stepFactSheet } from "../lib/pathways.mjs";

export const config = { maxDuration: 30 };

const BASE_URL = (process.env.NEBIUS_BASE_URL || "https://api.tokenfactory.nebius.com/v1").replace(/\/+$/, "");
const TIMEOUT_MS = 20000;

const LEVELS = {
  intro: "a first-year student meeting this for the first time; use an everyday analogy and avoid jargon until you have explained it",
  undergrad: "a biochemistry undergraduate; be precise and use correct terms",
  exam: "a student revising for an exam (MCAT, USMLE Step 1 or a university final); stress high-yield facts, regulation and classic traps",
};

const LANGS = {
  en: "English",
  zh: "Simplified Chinese (keep enzyme and metabolite names in English in brackets after the Chinese name the first time)",
  es: "Spanish",
};

const MODES = {
  explain: "Explain this step clearly.",
  why: "Explain why this step happens and why the cell does it this way (thermodynamics, purpose).",
  regulation: "Explain how this step is regulated and what that means for the cell in fed and fasting states.",
  clinical: "Connect this step to a real clinical example and explain the mechanism.",
  quiz: "Write ONE multiple-choice question (A to D) that tests real understanding of this step, not trivia. Do not reveal the answer. End by asking the student to reply with a letter.",
  ask: "Answer the student's question.",
};

// Best-effort, per-instance rate limit so one visitor cannot drain the credits.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 40;
}

function clip(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function systemPrompt({ facts, level, lang }) {
  return [
    "You are Stepwise, a warm and patient biochemistry tutor. You teach one metabolic pathway step at a time.",
    `Teach at the level of ${LEVELS[level] || LEVELS.undergrad}.`,
    `Reply in ${LANGS[lang] || LANGS.en}.`,
    "Ground truth for the current step is below. Never contradict it. If the student asks about something it does not cover, answer from standard biochemistry and say so if you are unsure. Do not invent numbers.",
    "Style: under 170 words, short paragraphs or a short list, use **bold** for key terms only, no headings, no tables. Unless you are writing a quiz question, finish with one short question that checks understanding.",
    "Stay on biochemistry and the student's learning. Politely decline anything unrelated. Do not give personal medical advice.",
    "",
    "=== Current step facts ===",
    facts,
  ].join("\n");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST" });
  }

  const apiKey = (process.env.NEBIUS_API_KEY || "").trim();
  const model = (process.env.NEBIUS_MODEL_ID || "").trim();
  if (!apiKey || !model) {
    return res.status(503).json({ error: "The AI tutor is not configured yet.", offline: true });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) {
    return res.status(429).json({ error: "You're asking quickly! Take a breath and try again in a few minutes." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const pathway = getPathway(clip(body.pathwayId, 40));
  const stepIndex = Number.isInteger(body.stepIndex) ? body.stepIndex : -1;
  if (!pathway || stepIndex < 0 || stepIndex >= pathway.steps.length) {
    return res.status(400).json({ error: "Unknown pathway or step." });
  }

  const mode = MODES[body.mode] ? body.mode : "ask";
  const level = LEVELS[body.level] ? body.level : "undergrad";
  const lang = LANGS[body.lang] ? body.lang : "en";
  const question = clip(body.question, 600).trim();
  if (mode === "ask" && !question) {
    return res.status(400).json({ error: "Type a question first." });
  }

  const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
  const messages = [{ role: "system", content: systemPrompt({ facts: stepFactSheet(pathway, stepIndex), level, lang }) }];
  for (const turn of history) {
    if (!turn || (turn.role !== "user" && turn.role !== "assistant")) continue;
    const content = clip(turn.content, 1200);
    if (content) messages.push({ role: turn.role, content });
  }
  messages.push({ role: "user", content: [MODES[mode], question].filter(Boolean).join("\n\nStudent: ") });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const upstream = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, temperature: 0.4, max_tokens: 550, messages }),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const detail = (await upstream.text().catch(() => "")).slice(0, 200);
      console.error("Nebius error", upstream.status, detail);
      return res.status(502).json({ error: "The tutor's model didn't answer. Please try again." });
    }
    const data = await upstream.json();
    const latencyMs = Math.max(1, Date.now() - started);
    let text = data?.choices?.[0]?.message?.content || "";
    // Some open reasoning models put their thinking in <think> tags; students don't need it.
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const completionTokens = typeof data?.usage?.completion_tokens === "number" ? data.usage.completion_tokens : null;
    return res.status(200).json({
      text: text || "Sorry, I lost my train of thought. Could you ask again?",
      telemetry: {
        provider: "nebius-token-factory",
        model: data?.model || model,
        latency_ms: latencyMs,
        completion_tokens: completionTokens,
        tokens_per_sec: completionTokens ? Number(((completionTokens / latencyMs) * 1000).toFixed(1)) : null,
      },
    });
  } catch (err) {
    const timedOut = err && err.name === "AbortError";
    console.error("Tutor failure", timedOut ? "timeout" : err);
    return res.status(504).json({ error: timedOut ? "The tutor took too long. Please try again." : "Something went wrong. Please try again." });
  } finally {
    clearTimeout(timer);
  }
}
