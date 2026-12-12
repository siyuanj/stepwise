import { PATHWAYS, ENERGY_KEYS, ENERGY_LABELS, getPathway } from "/lib/pathways.mjs";

const $ = (sel) => document.querySelector(sel);
const SVG_NS = "http://www.w3.org/2000/svg";

const state = {
  pathway: PATHWAYS[0],
  step: 0,
  mode: "learn",
  chats: {}, // key `${pathwayId}:${step}` -> [{role, content, telemetry}]
  aiOnline: null,
  busy: false,
  quiz: null,
  quizzes: {}, // pathwayId -> quiz in progress, so switching pathways never loses a score
};

// ---------- helpers ----------
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Tiny, safe formatter for tutor answers: escape first, then allow **bold**,
// simple bullet/numbered lists and paragraphs. No raw HTML from the model.
function formatAnswer(text) {
  const blocks = escapeHtml(text).split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const isList = lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l));
      const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>");
      if (isList) {
        return "<ul>" + lines.map((l) => `<li>${inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>`).join("") + "</ul>";
      }
      return `<p>${inline(lines.join("<br>"))}</p>`;
    })
    .join("");
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function chatKey() {
  return `${state.pathway.id}:${state.step}`;
}

function saveLocation() {
  const url = new URL(location.href);
  url.searchParams.set("p", state.pathway.id);
  url.searchParams.set("s", String(state.step + 1));
  history.replaceState(null, "", url);
  try { localStorage.setItem("stepwise:last", JSON.stringify({ p: state.pathway.id, s: state.step })); } catch {}
}

// ---------- layout ----------
function layoutPathway(p) {
  const W = 640;
  const pos = {};
  if (p.layout === "linear") {
    const gap = 66;
    p.order.forEach((id, i) => {
      pos[id] = { x: 250, y: 40 + i * gap };
    });
    return { pos, width: 560, height: 40 + (p.order.length - 1) * gap + 40 };
  }
  const entry = p.entry || [];
  const top = 40 + entry.length * 78;
  const R = p.ring.length <= 4 ? 150 : 190;
  const cx = W / 2;
  const cy = top + R;
  entry.forEach((id, i) => {
    pos[id] = { x: cx, y: 40 + i * 78 };
  });
  p.ring.forEach((id, k) => {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / p.ring.length;
    pos[id] = { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a), angle: a, ring: true };
  });
  return { pos, width: W, height: cy + R + 60, cx, cy, R };
}

function renderMap() {
  const p = state.pathway;
  const L = layoutPathway(p);
  const host = $("#map");
  host.innerHTML = "";
  const root = svg("svg", { viewBox: `0 0 ${L.width} ${L.height}`, role: "img", "aria-label": `${p.name} map` });
  const defs = svg("defs");
  for (const [id, cls] of [["arrow", "arrow"], ["arrow-on", "arrow-on"], ["arrow-done", "arrow-done"]]) {
    const m = svg("marker", { id, viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "9", markerHeight: "9", markerUnits: "userSpaceOnUse", orient: "auto-start-reverse" });
    m.append(svg("path", { d: "M0,0 L10,5 L0,10 z", class: cls }));
    defs.append(m);
  }
  root.append(defs);

  const edgesLayer = svg("g");
  const nodesLayer = svg("g");
  root.append(edgesLayer, nodesLayer);

  const nodeBox = (id) => {
    const label = p.nodes[id];
    const w = Math.min(230, Math.max(96, label.length * 7.4 + 22));
    return { w, h: 30 };
  };

  // Edges
  p.steps.forEach((s, i) => {
    const a = L.pos[s.from];
    const b = L.pos[s.to];
    const status = i === state.step ? "on" : i < state.step ? "done" : "todo";
    const g = svg("g", { class: `edge ${status}`, tabindex: "0", role: "button", "aria-label": `Step ${i + 1}: ${s.enzyme}` });
    let d;
    let mid;
    let labelPos;
    if (a.ring && b.ring) {
      // Arc along the ring, trimmed so it starts and ends just outside the node boxes.
      let a1 = a.angle;
      let a2 = b.angle;
      if (a2 <= a1) a2 += Math.PI * 2;
      const leave = (node, start, dir) => {
        const box = nodeBox(node.id);
        let t = start;
        for (let k = 0; k < 200; k++) {
          const x = L.cx + L.R * Math.cos(t);
          const y = L.cy + L.R * Math.sin(t);
          if (Math.abs(x - node.x) > box.w / 2 + 5 || Math.abs(y - node.y) > box.h / 2 + 5) break;
          t += dir * 0.01;
        }
        return t;
      };
      const s1 = leave({ ...a, id: s.from }, a1, 1);
      const s2 = leave({ ...b, id: s.to }, a2, -1);
      const p1 = { x: L.cx + L.R * Math.cos(s1), y: L.cy + L.R * Math.sin(s1) };
      const p2 = { x: L.cx + L.R * Math.cos(s2), y: L.cy + L.R * Math.sin(s2) };
      d = `M${p1.x},${p1.y} A${L.R},${L.R} 0 0 1 ${p2.x},${p2.y}`;
      const am = (s1 + s2) / 2;
      mid = { x: L.cx + L.R * Math.cos(am), y: L.cy + L.R * Math.sin(am) };
      labelPos = null;
    } else {
      const y1 = a.y + 16;
      const y2 = b.y - 18;
      d = `M${a.x},${y1} L${b.x},${y2}`;
      mid = { x: (a.x + b.x) / 2, y: (y1 + y2) / 2 };
      labelPos = { x: a.x + 18, y: mid.y + 4, anchor: "start" };
    }
    g.append(svg("path", { d, class: "edge-hit" }));
    g.append(svg("path", { d, class: "edge-line", "marker-end": `url(#${status === "on" ? "arrow-on" : status === "done" ? "arrow-done" : "arrow"})` }));

    if (s.joins) {
      const j = L.pos[s.joins];
      g.append(svg("path", { d: `M${j.x + 40},${j.y + 12} Q${mid.x},${j.y + 10} ${mid.x},${mid.y - 4}`, class: "edge-join" }));
    }
    if (s.releases) {
      const ox = a.ring ? (mid.x - L.cx) / L.R : 1;
      const oy = a.ring ? (mid.y - L.cy) / L.R : 0;
      const ex = mid.x + ox * 58;
      const ey = mid.y + oy * 58;
      g.append(svg("path", { d: `M${mid.x},${mid.y} L${ex},${ey}`, class: "edge-release", "marker-end": "url(#arrow)" }));
      const t = svg("text", { x: ex + ox * 8, y: ey + oy * 14 + 4, class: "release-label", "text-anchor": ox > 0.3 ? "start" : ox < -0.3 ? "end" : "middle" });
      t.textContent = s.releases;
      g.append(t);
    }

    const num = svg("g", { class: "step-num" });
    num.append(svg("circle", { cx: mid.x, cy: mid.y, r: 11 }));
    const nt = svg("text", { x: mid.x, y: mid.y + 4, "text-anchor": "middle" });
    nt.textContent = String(i + 1);
    num.append(nt);
    g.append(num);

    if (labelPos) {
      const short = s.label || s.enzyme.split(" (")[0];
      const lt = svg("text", { x: labelPos.x, y: labelPos.y, class: "enzyme-label", "text-anchor": labelPos.anchor });
      lt.textContent = short.length > 34 ? short.slice(0, 32) + "…" : short;
      g.append(lt);
    }

    const go = () => goTo(i);
    g.addEventListener("click", go);
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    edgesLayer.append(g);
  });

  // Nodes
  const cur = p.steps[state.step];
  for (const id of Object.keys(p.nodes)) {
    const at = L.pos[id];
    if (!at) continue;
    const { w, h } = nodeBox(id);
    const active = id === cur.from || id === cur.to || id === cur.joins;
    const g = svg("g", { class: `node${active ? " active" : ""}` });
    g.append(svg("rect", { x: at.x - w / 2, y: at.y - h / 2, width: w, height: h, rx: 15 }));
    const t = svg("text", { x: at.x, y: at.y + 4.5, "text-anchor": "middle" });
    t.textContent = p.nodes[id];
    g.append(t);
    nodesLayer.append(g);
  }

  if (p.layout === "cycle") {
    const center = svg("g", { class: "cycle-center" });
    const curStep = p.steps[state.step];
    const onRing = L.pos[curStep.from].ring && L.pos[curStep.to].ring;
    const words = (onRing ? curStep.enzyme.split(" (")[0] : p.name).split(" ");
    const lines = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last && (last + " " + word).length <= 20) lines[lines.length - 1] = last + " " + word;
      else lines.push(word);
    }
    const t0 = svg("text", { x: L.cx, y: L.cy - 10 - (lines.length - 1) * 9, "text-anchor": "middle", class: "center-eyebrow" });
    t0.textContent = onRing ? `Step ${state.step + 1}` : "↻";
    center.append(t0);
    lines.slice(0, 3).forEach((line, k) => {
      const t = svg("text", { x: L.cx, y: L.cy + 10 + k * 18 - (lines.length - 1) * 9, "text-anchor": "middle", class: onRing ? "center-enzyme" : "center-name" });
      t.textContent = line;
      center.append(t);
    });
    if (p.id === "betaox") {
      const r = svg("text", { x: L.cx, y: L.cy + 52, "text-anchor": "middle", class: "center-note" });
      r.textContent = "repeats 7× for palmitate";
      center.append(r);
    }
    root.insertBefore(center, edgesLayer);
  }

  host.append(root);
  keepActiveStepInView(host, root);
}

// The map scrolls inside its card when the window is small, so bring the current step into view.
function keepActiveStepInView(host, root) {
  const on = root.querySelector(".edge.on .step-num circle");
  if (!on || host.scrollHeight <= host.clientHeight && host.scrollWidth <= host.clientWidth) return;
  const box = on.getBoundingClientRect();
  const view = host.getBoundingClientRect();
  host.scrollTop += box.top + box.height / 2 - (view.top + view.height / 2);
  host.scrollLeft += box.left + box.width / 2 - (view.left + view.width / 2);
}

// ---------- step card ----------
function energyChips(energy) {
  return Object.entries(energy || {}).map(([k, v]) =>
    el("span", { class: `chip energy ${v < 0 ? "cost" : "gain"}`, text: `${v > 0 ? "+" : "−"}${Math.abs(v)} ${ENERGY_LABELS[k] || k}` })
  );
}

function renderStep() {
  const p = state.pathway;
  const s = p.steps[state.step];
  const card = $("#step-card");
  card.innerHTML = "";
  card.append(
    el("p", { class: "eyebrow", text: `Step ${state.step + 1}${s.label ? ` · ${s.label}` : ""}` }),
    el("h3", { class: "transform", text: `${p.nodes[s.from]} → ${p.nodes[s.to]}` }),
    el("p", { class: "equation", text: s.equation }),
    el("div", { class: "chips static" }, [
      ...s.tags.map((t) => el("span", { class: `chip${/Irreversible|Rate-limiting|Committed/.test(t) ? " warn" : ""}`, text: t })),
      ...energyChips(s.energy),
    ]),
    el("dl", { class: "facts" }, [
      el("dt", { text: "Enzyme" }), el("dd", { text: `${s.enzyme} · ${s.enzymeClass}` }),
      el("dt", { text: "What happens" }), el("dd", { text: s.plain }),
      el("dt", { text: "Why it matters" }), el("dd", { text: s.why }),
      el("dt", { text: "Regulation" }), el("dd", { text: s.regulation }),
      ...(s.clinical ? [el("dt", { text: "Clinical link" }), el("dd", { text: s.clinical })] : []),
    ])
  );
  $("#step-count").textContent = `${state.step + 1} / ${p.steps.length}`;
  $("#prev").disabled = state.step === 0;
  $("#next").textContent = state.step === p.steps.length - 1 ? "Start the quiz →" : "Next step →";
}

function renderTally() {
  const p = state.pathway;
  const totals = {};
  p.steps.slice(0, state.step + 1).forEach((s) => {
    for (const [k, v] of Object.entries(s.energy || {})) totals[k] = (totals[k] || 0) + v;
  });
  const host = $("#tally");
  host.innerHTML = "";
  host.append(el("span", { class: "tally-title", text: `Running total ${p.perUnit}, through step ${state.step + 1}:` }));
  const keys = ENERGY_KEYS.filter((k) => p.steps.some((s) => s.energy && s.energy[k] !== undefined));
  if (!keys.length) {
    host.append(el("span", { class: "muted", text: "no energy change in this pathway yet" }));
  }
  for (const k of keys) {
    const v = totals[k] || 0;
    host.append(el("span", { class: `tally-item ${v < 0 ? "cost" : v > 0 ? "gain" : ""}` }, [
      el("strong", { text: `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}` }),
      ` ${ENERGY_LABELS[k] || k}`,
    ]));
  }
}

function renderOverview() {
  const p = state.pathway;
  $("#pw-name").textContent = p.name;
  $("#pw-tagline").textContent = p.tagline;
  $("#pw-overview").textContent = p.overview;
  $("#pw-net").textContent = p.net;
  $("#pw-location").textContent = p.location;
  $("#pw-mnemonic").textContent = p.mnemonic;
}

function renderTabs() {
  const nav = $("#pathway-tabs");
  nav.innerHTML = "";
  for (const p of PATHWAYS) {
    nav.append(el("button", {
      class: p.id === state.pathway.id ? "tab on" : "tab",
      "aria-pressed": String(p.id === state.pathway.id),
      onclick: () => selectPathway(p.id),
    }, [el("strong", { text: p.name }), el("span", { text: `${p.steps.length} steps` })]));
  }
}

// ---------- tutor ----------
function renderChat() {
  const host = $("#chat");
  host.innerHTML = "";
  const turns = state.chats[chatKey()] || [];
  if (state.aiOnline === false) {
    host.append(el("div", { class: "offline-note" }, [
      el("p", { text: "The AI tutor is offline for now. The quick questions above still work: they answer from this step's checked notes. Typed questions come back once the tutor is connected." }),
      el("button", { class: "ghost small-btn", type: "button", onclick: checkAi, text: state.checking ? "Checking…" : "Check again" }),
    ]));
  } else if (!turns.length) {
    host.append(el("p", { class: "muted small", text: "Pick a question above or type your own. The tutor knows exactly which step you're on." }));
  }
  for (const t of turns) {
    const bubble = el("div", { class: `bubble ${t.role}` });
    if (t.role === "assistant") {
      bubble.innerHTML = formatAnswer(t.content);
      if (t.telemetry) {
        const tm = t.telemetry;
        bubble.append(el("div", { class: "badge", title: "Live runtime proof from Nebius Token Factory" }, [
          el("span", { class: "dot" }),
          `${tm.model} · ${tm.latency_ms} ms${tm.tokens_per_sec ? ` · ${tm.tokens_per_sec} tok/s` : ""} · Nebius`,
        ]));
      }
    } else if (t.role === "local") {
      bubble.className = "bubble assistant local";
      bubble.innerHTML = formatAnswer(t.content);
      bubble.append(el("div", { class: "badge", text: "From the step card · AI tutor offline" }));
    } else if (t.role === "error") {
      bubble.textContent = t.content;
    } else {
      bubble.textContent = t.display || t.content;
    }
    host.append(bubble);
  }
  if (state.busy) host.append(el("div", { class: "bubble assistant thinking", text: "Thinking…" }));
  host.scrollTop = host.scrollHeight;
  document.querySelectorAll("#quick-asks button").forEach((b) => (b.disabled = state.busy));
  $("#ask-form button").disabled = state.busy || state.aiOnline === false;
  const input = $("#ask-input");
  input.disabled = state.aiOnline === false;
  input.placeholder = state.aiOnline === false ? "Typed questions return when the AI tutor is connected" : "Ask anything about this step…";
}

// Answer a quick question from the step's checked notes when the AI tutor is offline.
function localAnswer(mode) {
  const p = state.pathway;
  const s = p.steps[state.step];
  const from = p.nodes[s.from];
  const to = p.nodes[s.to];
  switch (mode) {
    case "explain": return `${s.enzyme} turns ${from} into ${to}.\n\n${s.plain}`;
    case "why": return s.why;
    case "regulation": return s.regulation;
    case "clinical": return s.clinical || "There's no major clinical link noted for this step.";
    case "quiz": return `Which enzyme turns ${from} into ${to}?\n\nAnswer: ${s.enzyme}. For a full round, open Quiz me at the top of the map.`;
    default: return s.plain;
  }
}

async function checkAi() {
  state.checking = true;
  renderChat();
  try {
    const h = await fetch("/api/health", { cache: "no-store" }).then((r) => r.json());
    state.aiOnline = !!h.ai;
  } catch {}
  state.checking = false;
  updateAiStatus();
  renderChat();
}

const MODE_TEXT = {
  explain: "Explain this step to me.",
  why: "Why does this step happen this way?",
  regulation: "How is this step regulated?",
  clinical: "What's the clinical link?",
  quiz: "Quiz me on this step.",
};

async function askTutor(mode, question = "", context = null) {
  if (state.busy) return;
  const key = chatKey();
  const turns = (state.chats[key] = state.chats[key] || []);
  const shown = question || MODE_TEXT[mode];
  if (state.aiOnline === false && !question && MODE_TEXT[mode]) {
    turns.push({ role: "user", content: shown, display: shown });
    turns.push({ role: "local", content: localAnswer(mode) });
    renderChat();
    return;
  }
  const history = turns.filter((t) => t.role === "user" || t.role === "assistant").map((t) => ({ role: t.role, content: t.content }));
  turns.push({ role: "user", content: shown, display: shown });
  state.busy = true;
  renderChat();
  try {
    const res = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pathwayId: state.pathway.id,
        stepIndex: context ? context.step : state.step,
        mode,
        question: context ? `${context.prefix}\n\n${question}` : question,
        level: $("#level").value,
        lang: $("#lang").value,
        history,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 503 && data.offline) {
      state.aiOnline = false;
      updateAiStatus();
      turns.push({ role: "error", content: "The AI tutor isn't switched on yet. The step card above has the full explanation." });
    } else if (!res.ok) {
      turns.push({ role: "error", content: data.error || "Something went wrong. Please try again." });
    } else {
      state.aiOnline = true;
      updateAiStatus();
      turns.push({ role: "assistant", content: data.text, telemetry: data.telemetry });
    }
  } catch {
    turns.push({ role: "error", content: "Couldn't reach the tutor. Check your connection and try again." });
  } finally {
    state.busy = false;
    if (chatKey() === key) renderChat();
  }
}

function updateAiStatus() {
  const pill = $("#ai-status");
  if (state.aiOnline === false) {
    pill.textContent = "AI offline";
    pill.className = "pill off";
  } else if (state.aiOnline === true) {
    pill.textContent = "AI on · open model";
    pill.className = "pill on";
  } else {
    pill.textContent = "";
    pill.className = "pill";
  }
}

// ---------- quiz ----------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function shortEnzyme(s) {
  return s.enzyme.split(" (")[0];
}

function buildQuestions(p) {
  const qs = [];
  const enzymes = [...new Set(p.steps.map(shortEnzyme))];
  p.steps.forEach((s, i) => {
    const right = shortEnzyme(s);
    const wrong = shuffle(enzymes.filter((e) => e !== right)).slice(0, 3);
    qs.push({
      step: i,
      prompt: `Which enzyme converts ${p.nodes[s.from]} to ${p.nodes[s.to]}?`,
      options: shuffle([right, ...wrong]),
      answer: right,
      explain: `${s.enzyme}. ${s.plain}`,
    });
  });
  const irreversible = p.steps.map((s, i) => ({ s, i })).filter(({ s }) => !s.reversible);
  const reversible = p.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.reversible);
  if (irreversible.length && reversible.length >= 3) {
    const pick = irreversible[Math.floor(Math.random() * irreversible.length)];
    const fmt = ({ s }) => `${p.nodes[s.from]} → ${p.nodes[s.to]}`;
    qs.push({
      step: pick.i,
      prompt: "Which of these steps is irreversible in the cell?",
      options: shuffle([fmt(pick), ...shuffle(reversible).slice(0, 3).map(fmt)]),
      answer: fmt(pick),
      explain: `${shortEnzyme(pick.s)} is irreversible. ${pick.s.regulation}`,
    });
  }
  const carriers = ["NADH", "FADH2", "ATP", "GTP"];
  for (const c of carriers) {
    const makers = p.steps.map((s, i) => ({ s, i })).filter(({ s }) => (s.energy?.[c] || 0) > 0);
    const others = p.steps.map((s, i) => ({ s, i })).filter(({ s }) => !(s.energy?.[c] > 0));
    if (makers.length && others.length >= 3) {
      const pick = makers[Math.floor(Math.random() * makers.length)];
      const fmt = ({ s }) => shortEnzyme(s);
      qs.push({
        step: pick.i,
        prompt: `Which enzyme's step produces ${ENERGY_LABELS[c]}?`,
        options: shuffle([fmt(pick), ...shuffle(others).slice(0, 3).map(fmt)]),
        answer: fmt(pick),
        explain: `${pick.s.equation}`,
      });
    }
  }
  return shuffle(qs).slice(0, 8);
}

function startQuiz() {
  state.quiz = { questions: buildQuestions(state.pathway), index: 0, score: 0, answered: null, misses: [] };
  state.quizzes[state.pathway.id] = state.quiz;
  renderQuiz();
}

// Pick up this pathway's quiz where it was left, or start a new one.
function resumeOrStartQuiz() {
  const saved = state.quizzes[state.pathway.id];
  if (saved && saved.index < saved.questions.length) {
    state.quiz = saved;
    renderQuiz();
  } else {
    startQuiz();
  }
}

function notify(text) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { t.hidden = true; }, 4200);
}

function renderQuiz() {
  const q = state.quiz;
  const card = $("#quiz-card");
  card.innerHTML = "";
  const p = state.pathway;
  if (q.index >= q.questions.length) {
    card.append(
      el("p", { class: "eyebrow", text: `${p.name} quiz` }),
      el("h3", { text: `You got ${q.score} of ${q.questions.length}.` }),
      el("p", { class: "muted", text: q.misses.length ? "Worth another look:" : "Every one right. Try another pathway or a harder level." }),
      el("div", { class: "review" }, q.misses.map((m) =>
        el("button", { class: "ghost", onclick: () => { setMode("learn"); goTo(m.step); }, text: `Step ${m.step + 1}: ${p.nodes[p.steps[m.step].from]} → ${p.nodes[p.steps[m.step].to]}` })
      )),
      el("div", { class: "stepper" }, [
        el("button", { class: "ghost", onclick: () => setMode("learn"), text: "Back to learning" }),
        el("button", { class: "primary", onclick: startQuiz, text: "New quiz" }),
      ])
    );
    return;
  }
  const cur = q.questions[q.index];
  const opts = el("div", { class: "options" });
  cur.options.forEach((o) => {
    let cls = "option";
    if (q.answered) {
      if (o === cur.answer) cls += " right";
      else if (o === q.answered) cls += " wrong";
    }
    opts.append(el("button", { class: cls, disabled: q.answered ? "true" : null, onclick: () => answer(o), text: o }));
  });
  card.append(
    el("p", { class: "eyebrow", text: `${p.name} quiz · question ${q.index + 1} of ${q.questions.length} · score ${q.score}` }),
    el("h3", { text: cur.prompt }),
    opts
  );
  if (q.answered) {
    const right = q.answered === cur.answer;
    card.append(el("div", { class: `verdict ${right ? "good" : "bad"}` }, [
      el("strong", { text: right ? "Correct. " : `Not quite: it's ${cur.answer}. ` }),
      cur.explain,
    ]));
    const row = el("div", { class: "stepper" });
    if (!right && state.aiOnline !== false) {
      row.append(el("button", { class: "ghost", text: "Ask the tutor why", onclick: () => {
        const qq = cur;
        const picked = q.answered;
        setMode("learn");
        goTo(qq.step);
        askTutor("ask", `In a quiz I was asked: "${qq.prompt}" I answered "${picked}" but the answer is "${qq.answer}". Help me see why, and why my answer was tempting.`);
      } }));
    } else {
      row.append(el("span"));
    }
    row.append(el("button", { class: "primary", text: q.index + 1 >= q.questions.length ? "See score" : "Next question →", onclick: () => { q.index += 1; q.answered = null; renderQuiz(); } }));
    card.append(row);
  }
}

function answer(option) {
  const q = state.quiz;
  if (q.answered) return;
  q.answered = option;
  const cur = q.questions[q.index];
  if (option === cur.answer) q.score += 1;
  else q.misses.push({ step: cur.step });
  renderQuiz();
}

// ---------- navigation ----------
function renderAll() {
  renderTabs();
  renderOverview();
  renderMap();
  renderStep();
  renderTally();
  renderChat();
  saveLocation();
}

function goTo(i) {
  const n = state.pathway.steps.length;
  state.step = Math.max(0, Math.min(n - 1, i));
  renderMap();
  renderStep();
  renderTally();
  renderChat();
  saveLocation();
}

function selectPathway(id) {
  const p = getPathway(id);
  if (!p) return;
  const from = state.pathway;
  const leftQuiz = state.mode === "quiz";
  state.pathway = p;
  state.step = 0;
  renderAll();
  if (leftQuiz) {
    setMode("learn");
    const q = state.quizzes[from.id];
    if (q && q.index > 0 && q.index < q.questions.length) {
      notify(`Back to Learn for ${p.name}. Your ${from.name} quiz is saved at question ${q.index + 1} (score ${q.score}).`);
    } else {
      notify(`Back to Learn for ${p.name}.`);
    }
  }
}

function setMode(mode) {
  state.mode = mode;
  $("#mode-learn").setAttribute("aria-selected", String(mode === "learn"));
  $("#mode-quiz").setAttribute("aria-selected", String(mode === "quiz"));
  $("#learn-view").hidden = mode !== "learn";
  $("#quiz-view").hidden = mode !== "quiz";
  if (mode === "quiz") resumeOrStartQuiz();
}

function init() {
  const params = new URLSearchParams(location.search);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("stepwise:last") || "null"); } catch {}
  const pid = params.get("p") || saved?.p;
  const p = getPathway(pid);
  if (p) {
    state.pathway = p;
    const s = params.has("s") ? Number(params.get("s")) - 1 : saved?.p === pid ? saved.s : 0;
    state.step = Number.isInteger(s) && s >= 0 && s < p.steps.length ? s : 0;
  }
  try {
    const prefs = JSON.parse(localStorage.getItem("stepwise:prefs") || "{}");
    if (prefs.level) $("#level").value = prefs.level;
    if (prefs.lang) $("#lang").value = prefs.lang;
  } catch {}
  for (const id of ["#level", "#lang"]) {
    $(id).addEventListener("change", () => {
      try { localStorage.setItem("stepwise:prefs", JSON.stringify({ level: $("#level").value, lang: $("#lang").value })); } catch {}
    });
  }

  $("#prev").addEventListener("click", () => goTo(state.step - 1));
  $("#next").addEventListener("click", () => {
    if (state.step === state.pathway.steps.length - 1) setMode("quiz");
    else goTo(state.step + 1);
  });
  $("#mode-learn").addEventListener("click", () => setMode("learn"));
  $("#mode-quiz").addEventListener("click", () => setMode("quiz"));
  document.querySelectorAll("#quick-asks button").forEach((b) => b.addEventListener("click", () => askTutor(b.dataset.mode)));
  $("#ask-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#ask-input").value.trim();
    if (!q) return;
    $("#ask-input").value = "";
    askTutor("ask", q);
  });
  document.addEventListener("keydown", (e) => {
    if (state.mode !== "learn" || e.target.closest("input, textarea, select")) return;
    if (e.key === "ArrowRight") goTo(state.step + 1);
    if (e.key === "ArrowLeft") goTo(state.step - 1);
  });

  renderAll();
  updateAiStatus();
  fetch("/api/health").then((r) => r.json()).then((h) => {
    state.aiOnline = !!h.ai;
    updateAiStatus();
    renderChat();
  }).catch(() => {});
}

init();
