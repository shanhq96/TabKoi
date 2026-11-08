// Optional AI features (emoji, short descriptions, list suggestions) via any OpenAI-compatible endpoint.
// Off by default. Enabled in Settings with: endpoint base URL (…/v1), model name, optional API key.
// Loaded before newtab.js / popup.js.
"use strict";

const aiOn = (c) => !!(c && c.aiEnabled && c.llmUrl && c.llmModel);

/** Settings with defaults for a fresh install (Chrome bookmarks, AI off), upgrading older saved settings. */
function migrateCfg(stored) {
  const c = { backend: "chrome", url: "", key: "", openMode: "newtab", reuseTabs: true,
    aiEnabled: false, llmUrl: "", llmModel: "", llmKey: "", ...(stored || {}) };
  if (stored) {
    if (!stored.backend) c.backend = stored.key ? "karakeep" : "chrome"; // saved before backends existed
    if (stored.aiEnabled === undefined && stored.llmKey) { // saved when AI meant "a key + fixed local proxy"
      c.aiEnabled = true;
      c.llmUrl = c.llmUrl || "http://127.0.0.1:4000/v1";
      c.llmModel = c.llmModel || "claude-haiku";
    }
  }
  return c;
}

async function llmChat(c, { messages, max_tokens = 60, temperature = 0.3 }) {
  if (!aiOn(c)) throw new Error("AI features are off (Settings → AI)");
  const headers = { "Content-Type": "application/json" };
  if (c.llmKey) headers.Authorization = "Bearer " + c.llmKey;
  const r = await fetch(c.llmUrl.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST", headers,
    body: JSON.stringify({ model: c.llmModel, max_tokens, temperature, messages }),
  });
  if (!r.ok) throw new Error(`AI endpoint → HTTP ${r.status}`);
  return ((await r.json()).choices?.[0]?.message?.content || "").trim();
}

/** Ask for host access to an origin the user typed (Karakeep server or AI endpoint). Must run in a click. */
async function ensureOrigin(url) {
  let origin;
  try { const u = new URL(url); origin = `${u.protocol}//${u.host}/*`; } catch { return false; }
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}
