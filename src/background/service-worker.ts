import {
  currentModel,
  OVERRIDES_KEY,
  STRUCT_KEY,
  type ComponentBlueprint,
  type ComponentExplanation,
  type DesignTokens,
  type Enrichment,
  type ExplainComponentResponse,
  type PolishResponse,
  type RuntimeMessage,
  type Settings,
  type StructOp,
  type StyleOverrides,
} from "../shared/types";
import { overridesToCss, textPairs, htmlPairs, attrTriples } from "../shared/overrides";
import { applyEdits, applyStructuralOps } from "../extractor/edit";
import { checkWriteUp, writeRequest } from "../panel/design-ai";

// Open the side panel when the toolbar icon is clicked.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.warn("setPanelBehavior failed:", e));
});

// Re-apply a site's saved edits whenever one of its pages finishes loading, so
// live edits persist across reloads and navigations within the same origin.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete" || !tab.url || !/^https?:/.test(tab.url)) return;
  let origin: string;
  try {
    origin = new URL(tab.url).origin;
  } catch {
    return;
  }
  chrome.storage.local.get([OVERRIDES_KEY, STRUCT_KEY]).then((data) => {
    const overrides = ((data[OVERRIDES_KEY] || {}) as Record<string, StyleOverrides>)[origin];
    const ops = ((data[STRUCT_KEY] || {}) as Record<string, StructOp[]>)[origin];
    const hasOverrides = overrides && Object.keys(overrides).length > 0;
    const hasOps = ops && ops.length > 0;
    if (!hasOverrides && !hasOps) return;

    // structural replay first (so cloned/moved elements exist before styling)
    if (hasOps) {
      chrome.scripting
        .executeScript({ target: { tabId }, func: applyStructuralOps, args: [ops] })
        .catch(() => {});
    }
    if (hasOverrides) {
      const css = overridesToCss(overrides);
      const text = textPairs(overrides);
      const html = htmlPairs(overrides);
      const attrs = attrTriples(overrides);
      chrome.scripting
        .executeScript({ target: { tabId }, func: applyEdits, args: [css, text, html, attrs] })
        .catch(() => {
          /* tab not scriptable */
        });
    }
  });
});

// The DeepSeek API key lives here, in the worker — it never reaches page context.
chrome.runtime.onMessage.addListener(
  (
    msg: RuntimeMessage,
    _sender,
    sendResponse: (r: PolishResponse | ExplainComponentResponse) => void,
  ) => {
    if (msg?.type === "POLISH") {
      polish(msg.tokens)
        .then((enrichment) => sendResponse({ ok: true, enrichment }))
        .catch((err) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true; // keep the message channel open for the async response
    }
    if (msg?.type === "EXPLAIN_COMPONENT") {
      explainComponent(msg.blueprint)
        .then((explanation) => sendResponse({ ok: true, explanation }))
        .catch((err) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }
    if ((msg as { type?: string })?.type === "AI_EDIT") {
      aiEdit(msg as unknown as AiEditRequest)
        .then((patch) => sendResponse({ ok: true, patch } as unknown as PolishResponse))
        .catch((err) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }
    return false;
  },
);

// ── AI chat-to-edit ────────────────────────────────────────────────────────────
interface AiEditRequest {
  instruction: string;
  selector: string;
  label: string;
  tag: string;
  values: Record<string, string>;
  text: string;
}
async function aiEdit(req: AiEditRequest): Promise<{ props?: Record<string, string>; text?: string }> {
  const s = (await chrome.storage.local.get(["deepseekApiKey", "deepseekModel"])) as Partial<Settings>;
  if (!s.deepseekApiKey) throw new Error("No DeepSeek API key set.");
  const model = currentModel(s.deepseekModel);
  const system =
    "You are a CSS/UX assistant inside a visual web editor. Given one element (its tag, its " +
    "current computed styles, and its text) and a plain-English instruction, return ONLY the " +
    "minimal set of changes. Respond with STRICT JSON: " +
    '{"props": {"css-prop": "value"}, "text": "new text or omit"}. Use real CSS property names ' +
    "and values. Omit anything you are not changing. No prose, no markdown.";
  const user =
    `Element: <${req.tag}> (${req.label})\n` +
    `Current styles: ${JSON.stringify(req.values)}\n` +
    (req.text ? `Current text: ${JSON.stringify(req.text)}\n` : "") +
    `Instruction: ${req.instruction}\n` +
    'Return JSON like {"props":{"color":"#1a1a1a","font-weight":"700"},"text":"…"}';
  const content = await chatJSON(system, user, s.deepseekApiKey, model);
  let str = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const a = str.indexOf("{");
  const b = str.lastIndexOf("}");
  if (a !== -1 && b !== -1) str = str.slice(a, b + 1);
  let obj: { props?: Record<string, string>; text?: string };
  try {
    obj = JSON.parse(str);
  } catch {
    throw new Error("DeepSeek returned malformed JSON.");
  }
  const props: Record<string, string> = {};
  if (obj.props && typeof obj.props === "object") {
    for (const [k, v] of Object.entries(obj.props)) {
      if (typeof v === "string" || typeof v === "number") props[k] = String(v);
    }
  }
  return { props, text: typeof obj.text === "string" ? obj.text : undefined };
}

// ── DeepSeek polish ──────────────────────────────────────────────────────────

async function polish(tokens: DesignTokens): Promise<Enrichment> {
  const s = (await chrome.storage.local.get(["deepseekApiKey", "deepseekModel", "aiAccount"])) as Partial<Settings> & {
    aiAccount?: { server?: string; token?: string };
  };
  const { system, user, model } = writeRequest(tokens);
  // your own DeepSeek key, when you've set one in Settings
  if (s.deepseekApiKey) return checkWriteUp(await chatJSON(system, user, s.deepseekApiKey, currentModel(s.deepseekModel)), model);
  // otherwise StyleLift's AI, on the account Studio's AI tab made (1 credit); the server runs the same check
  const server = String(s.aiAccount?.server || "").replace(/\/+$/, "");
  const token = String(s.aiAccount?.token || "");
  if (!token || !(/^https:\/\//.test(server) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(server))) {
    throw new Error("Sign in under Studio's AI tab to write this with StyleLift's AI (1 credit), or add your own DeepSeek key in Settings.");
  }
  let r: Response;
  try {
    r = await fetch(server + "/api/ai/design", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ tokens: { ...tokens, assets: { fonts: [], images: [], videos: [], models: [] }, cssVariables: {} } }),
      signal: AbortSignal.timeout(95000),
    });
  } catch {
    throw new Error("Couldn't reach StyleLift's AI server. Check your connection, then try again.");
  }
  const data = (await r.json().catch(() => ({}))) as { error?: string; enrichment?: Enrichment };
  if (!r.ok || !data.enrichment) throw new Error(data.error || `The AI server answered ${r.status}.`);
  return data.enrichment;
}

// Shared OpenAI-compatible chat call that returns the raw assistant message text.
async function chatJSON(
  system: string,
  user: string,
  apiKey: string,
  model: string,
): Promise<string> {
  // JSON mode can come back blank now and then (DeepSeek's own note: handle it and ask again), so one more try
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        // thinking is on unless it's turned off: slower, more output to pay for, and it ignores the temperature
        thinking: { type: "disabled" },
        temperature: 0.6,
        response_format: { type: "json_object" },
        stream: false,
      }),
    });
    if (!resp.ok) {
      const why: Record<number, string> = {
        401: "DeepSeek didn't accept the API key. Check it in Settings.",
        402: "Your DeepSeek account is out of balance. Top it up, then try again.",
        429: "DeepSeek is getting too many requests. Wait a moment, then try again.",
        500: "DeepSeek had a problem. Wait a moment, then try again.",
        503: "DeepSeek is busy. Wait a moment, then try again.",
      };
      const body = await resp.text().catch(() => "");
      throw new Error(why[resp.status] || `DeepSeek ${resp.status}: ${body.slice(0, 200) || resp.statusText}`);
    }
    const data = await resp.json();
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    if (content.trim()) return content;
  }
  throw new Error("DeepSeek returned an empty response. Try again.");
}

// ── Component explanation ──────────────────────────────────────────────────────

async function explainComponent(bp: ComponentBlueprint): Promise<ComponentExplanation> {
  const s = (await chrome.storage.local.get([
    "deepseekApiKey",
    "deepseekModel",
  ])) as Partial<Settings>;
  if (!s.deepseekApiKey) {
    throw new Error("No DeepSeek API key set. Open settings to add one.");
  }
  const model = currentModel(s.deepseekModel);

  const system =
    "You are a senior front-end engineer explaining how a UI component is built. You are " +
    "given a blueprint that was measured deterministically from a live page: its cleaned HTML, " +
    "detected techniques, animations, transitions, @keyframes, interaction rules, curated " +
    "computed styles, and the tokens it uses. You must NOT invent CSS values, selectors, or " +
    "keyframes — explain ONLY what the blueprint contains, and ground every claim in it. Be " +
    "concrete and practical. Respond with STRICT JSON only — no prose, no markdown fences.";

  const user =
    "Component blueprint (ground truth):\n" +
    JSON.stringify(compactBlueprint(bp)) +
    "\n\nReturn JSON with EXACTLY this shape:\n" +
    `{
  "summary": "one short paragraph: what this component is and the core approach behind it",
  "techniques": [{"title":"a technique actually present in the blueprint","detail":"how/why it is used here, referencing the measured CSS"}],
  "steps": ["ordered, concrete steps to rebuild it from scratch using the measured structure and values"],
  "gotchas": ["pitfalls or non-obvious details a developer should know when replicating it"]
}`;

  const content = await chatJSON(system, user, s.deepseekApiKey, model);
  return sanitizeExplanation(parseExplanation(content));
}

// Trim the blueprint so the prompt stays focused (and within budget).
function compactBlueprint(bp: ComponentBlueprint) {
  return {
    label: bp.label,
    rect: bp.rect,
    nodeCount: bp.nodeCount,
    techniques: bp.techniques,
    animations: bp.animations,
    transitions: bp.transitions.slice(0, 12),
    keyframes: bp.keyframes,
    triggers: bp.triggers.slice(0, 16),
    digests: bp.digests.slice(0, 16),
    tokens: bp.tokens,
    html: bp.html.slice(0, 4000),
  };
}

function parseExplanation(raw: string): ComponentExplanation {
  let str = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const first = str.indexOf("{");
  const last = str.lastIndexOf("}");
  if (first !== -1 && last !== -1 && last > first) str = str.slice(first, last + 1);
  let obj: unknown;
  try {
    obj = JSON.parse(str);
  } catch {
    throw new Error("DeepSeek returned malformed JSON.");
  }
  const o = obj as Partial<ComponentExplanation>;
  return {
    summary: typeof o.summary === "string" ? o.summary : "",
    techniques: Array.isArray(o.techniques) ? o.techniques : [],
    steps: Array.isArray(o.steps) ? o.steps : [],
    gotchas: Array.isArray(o.gotchas) ? o.gotchas : [],
  };
}

function sanitizeExplanation(e: ComponentExplanation): ComponentExplanation {
  return {
    summary: String(e.summary || "").slice(0, 600),
    techniques: e.techniques
      .filter((t) => t && (t.title || t.detail))
      .map((t) => ({
        title: String(t.title ?? "").slice(0, 80),
        detail: String(t.detail ?? "").slice(0, 300),
      }))
      .slice(0, 10),
    steps: e.steps.map((x) => String(x).slice(0, 300)).slice(0, 12),
    gotchas: e.gotchas.map((x) => String(x).slice(0, 240)).slice(0, 8),
  };
}

