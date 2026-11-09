// TabKoi — new-tab board on top of a local Karakeep instance.
"use strict";

const ZW = "​"; // marker tidy.py appends to descriptions
const $ = (s) => document.querySelector(s);
// openMode: where a clicked bookmark opens — "newtab" | "window" | "current". Cmd/middle-click keep browser defaults.
// backend: "karakeep" (REST server) | "chrome" (Chrome bookmarks, no server — see store-chrome.js)
let cfg = migrateCfg(null); // fresh install: Chrome bookmarks, AI off (see llm.js)
const isChrome = () => cfg.backend === "chrome";
const ready = () => isChrome() || !!cfg.key;
// spaces: synced via Karakeep in server mode; Chrome-mode list ids are per-device, so keep them local there
const spacesArea = () => (isChrome() ? chrome.storage.local : chrome.storage.sync);
let lists = [];            // [{id,name,icon,parentId,path,bookmarks:[]}]
let allLists = [];         // raw lists from API (for parent pickers)
let collapsed = {};        // listId -> bool
// Spaces are a TabKoi concept (Karakeep has none): [{id,name,icon,listIds:[]}].
// A list may belong to several spaces. Stored in chrome.storage.sync so it follows your Chrome profile.
let spaces = [];
let currentSpace = "all";
const DRAG_TAB = "application/x-tabkoi-tab";
const DRAG_BM = "application/x-tabkoi-bookmark";

// ---------- icons (Lucide-style strokes) ----------
const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  fold: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  external: '<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  open: '<path d="M7 17 17 7M7 7h10v10"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M16 10l-2 2 2 2"/>',
  window: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/>',
  tab: '<path d="M3 20V8a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9"/><path d="M3 20h18"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  move: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7Z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
};
function icon(name) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; // static strings only
  return t.content.firstChild;
}
document.querySelectorAll("[data-icon]").forEach((e) => e.replaceChildren(icon(e.dataset.icon)));

// ---------- theme ----------
const THEMES = ["auto", "light", "dark"];
const THEME_ICON = { auto: "monitor", light: "sun", dark: "moon" };
const THEME_LABEL = { auto: "System", light: "Light", dark: "Dark" };
function applyTheme(t) {
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  localStorage.setItem("kb-theme", t);
  $("#theme-icon").replaceChildren(icon(THEME_ICON[t]));
  $("#btn-theme").dataset.tip = `Theme: ${THEME_LABEL[t]}`;
  document.querySelectorAll("#cfg-theme input").forEach((r) => (r.checked = r.value === t));
}
const currentTheme = () => localStorage.getItem("kb-theme") || "auto";
applyTheme(currentTheme());

// ---------- storage ----------
async function loadCfg() {
  const s = await chrome.storage.local.get(["cfg", "collapsed"]);
  cfg = migrateCfg(s.cfg);
  collapsed = s.collapsed || {};
  const sp = await spacesArea().get(["spaces", "currentSpace"]);
  spaces = isChrome() ? await cbLoadSpaces() : sp.spaces || []; // Chrome mode: synced by folder path
  currentSpace = sp.currentSpace || "all";
  if (!["all", "default"].includes(currentSpace) && !spaces.some((x) => x.id === currentSpace)) currentSpace = "all";
}
const saveCollapsed = () => chrome.storage.local.set({ collapsed });
// Spaces are persisted in Karakeep itself (an archived text note tagged CONFIG_TAG) so they survive
// reinstalling the extension, moving its folder, or another browser. chrome.storage is just a fast cache.
const CONFIG_TAG = "tabkoi-config";
// Local edits are "dirty" until uploaded; a pull never overwrites dirty local state (it uploads instead).
let configNoteId = null, remoteTimer = null, lastPushed = "", dirty = false, pushing = null;
const configText = () => JSON.stringify({ app: "TabKoi", v: 1, spaces }, null, 1);
let cbSaving = null; // Chrome mode: in-flight spaces save; a reload waits for it
const saveSpaces = () => {
  if (isChrome()) {
    chrome.storage.local.set({ currentSpace });
    cbSaving = cbSaveSpaces(spaces).catch((e) => status("Couldn't save spaces: " + e.message, 5000));
    return;
  }
  spacesArea().set({ spaces, currentSpace });
  if (configText() === lastPushed) return; // e.g. only currentSpace changed
  dirty = true;
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(flushRemote, 400);
};
async function findConfigNote() {
  const tag = ((await api("GET", "/tags")).tags || []).find((t) => t.name === CONFIG_TAG);
  const note = tag && ((await api("GET", `/tags/${tag.id}/bookmarks?limit=10`)).bookmarks || [])
    .find((b) => b.content && b.content.type === "text");
  if (note) configNoteId = note.id;
  return note || null;
}
// Upload local spaces now (serialized; safe to call repeatedly).
function flushRemote() {
  clearTimeout(remoteTimer);
  if (pushing) return pushing.then(() => (dirty ? flushRemote() : undefined));
  if (isChrome()) { dirty = false; return Promise.resolve(); }
  if (!dirty || !cfg.key) return Promise.resolve();
  dirty = false;
  const text = configText();
  pushing = (async () => {
    if (!configNoteId) await findConfigNote(); // never create a second note
    if (configNoteId) await api("PATCH", `/bookmarks/${configNoteId}`, { text });
    else {
      const note = await api("POST", "/bookmarks", { type: "text", text, title: "TabKoi settings — do not edit", archived: true });
      await api("POST", `/bookmarks/${note.id}/tags`, { tags: [{ tagName: CONFIG_TAG }] });
      configNoteId = note.id;
    }
    lastPushed = text;
  })().catch((e) => { dirty = true; status("Couldn't save spaces to Karakeep: " + e.message, 5000); })
    .finally(() => { pushing = null; });
  return pushing;
}
// Load spaces from Karakeep (source of truth) — unless there are unsaved local edits, which win and get uploaded.
async function pullRemoteConfig() {
  if (isChrome()) return; // spaces already loaded from chrome.storage.local
  if (dirty || pushing) return flushRemote();
  const note = await findConfigNote();
  if (dirty || pushing) return flushRemote(); // an edit happened while we were fetching
  if (!note) { if (spaces.length) { dirty = true; await flushRemote(); } return; }
  try {
    const data = JSON.parse(note.content.text || "{}");
    if (Array.isArray(data.spaces)) {
      spaces = data.spaces;
      lastPushed = configText();
      if (!["all", "default"].includes(currentSpace) && !spaceById(currentSpace)) currentSpace = "all";
      spacesArea().set({ spaces, currentSpace });
    }
  } catch { /* unreadable note: keep the local copy; the next save overwrites it */ }
}
addEventListener("pagehide", () => { if (dirty) flushRemote(); }); // best effort before the tab closes
const spaceById = (id) => spaces.find((s) => s.id === id);
const spacesOfList = (listId) => spaces.filter((s) => s.listIds.includes(listId));
function setListSpaces(listId, spaceIds) {
  for (const s of spaces) {
    const has = s.listIds.includes(listId), want = spaceIds.includes(s.id);
    if (want && !has) s.listIds.push(listId);
    if (!want && has) s.listIds = s.listIds.filter((x) => x !== listId);
  }
}
function pruneSpaces() { // drop ids of lists deleted elsewhere
  if (isChrome()) return; // Chrome mode keeps unresolved folder paths (they may still be syncing in)
  const live = new Set(allLists.map((l) => l.id));
  let changed = false;
  for (const s of spaces) {
    const before = s.listIds.length;
    s.listIds = s.listIds.filter((id) => live.has(id));
    changed ||= s.listIds.length !== before;
  }
  if (changed) saveSpaces();
}

// ---------- api ----------
const api = (method, path, body) => (isChrome() ? chromeApi(method, path, body) : karakeepApi(method, path, body));
async function karakeepApi(method, path, body) {
  const r = await fetch(cfg.url.replace(/\/$/, "") + "/api/v1" + path, {
    method,
    headers: { Authorization: "Bearer " + cfg.key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : {};
}

async function listBookmarks(listId) {
  let out = [], cursor = null;
  do {
    const q = `/lists/${listId}/bookmarks?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const page = await api("GET", q);
    out = out.concat(page.bookmarks || []);
    cursor = page.nextCursor;
  } while (cursor);
  return out.filter((b) => b.content && b.content.type === "link");
}

function pathOf(l, byId) {
  const parts = [];
  for (let p = byId[l.parentId]; p; p = byId[p.parentId]) parts.unshift(p.name);
  return parts.join(" / ");
}

async function loadAll() {
  allLists = (await api("GET", "/lists")).lists || [];
  const byId = Object.fromEntries(allLists.map((l) => [l.id, l]));
  const withBms = await Promise.all(allLists.map(async (l) => ({
    ...l, path: pathOf(l, byId), bookmarks: await listBookmarks(l.id),
  })));
  const key = (l) => (l.path ? l.path + " / " : "") + l.name;
  withBms.sort((a, b) => key(a).localeCompare(key(b)));
  // Hide pure container lists (have children, no bookmarks of their own).
  lists = withBms.filter((l) => l.bookmarks.length || !allLists.some((c) => c.parentId === l.id));
  try { await pullRemoteConfig(); } catch (e) { status("Couldn't load spaces from Karakeep: " + e.message, 5000); }
  if (isChrome()) { await cbSaving; spaces = await cbLoadSpaces(); } // re-resolve paths that synced in since
  pruneSpaces();
}

// ---------- helpers ----------
const favicon = (pageUrl) =>
  `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
const host = (u) => { try { return new URL(u).hostname; } catch { return u; } };
const titleOf = (b) => b.title || b.content.title || host(b.content.url);
const descOf = (b) => (b.content.description || "").replace(ZW, "").trim();
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
let statusTimer;
// kind: "success" | "error" | "info". Default keeps the old convention (long-lived = error, sticky progress = info)
// so existing callers don't change; long-lived *good* news must pass kind explicitly.
function status(msg, ms = 2500, kind) {
  const s = $("#status");
  s.textContent = msg; s.hidden = false;
  kind = kind || (ms === 0 ? "info" : ms > 2500 ? "error" : "success");
  s.className = "alert alert-" + kind;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (s.hidden = true), ms);
}
const guard = (fn) => (...a) => Promise.resolve(fn(...a)).catch((e) => status(e.message, 5000));

// ---------- modal (replaces prompt/confirm) ----------
// fields: [{name, label, value, placeholder, type: "text"|"select", options: [{value,label}]}]
function modal({ title, message, fields = [], okText = "OK", danger = false }) {
  return new Promise((resolve) => {
    const d = el("dialog", "modal");
    const box = el("div", "modal-box");
    const f = el("form", "form-stack");
    box.append(el("h3", "modal-title", title));
    if (message) box.append(el("p", "modal-msg", message));
    const inputs = {};
    for (const fd of fields) {
      const lab = el("label", "form-control");
      const lw = el("div", "label");
      lw.append(el("span", "label-text font-semibold", fd.label));
      lab.append(lw);
      let inp;
      if (fd.type === "checks") {
        inp = el("div", "checks");
        if (!fd.options.length) inp.append(el("div", "empty", fd.emptyText || "Nothing to choose"));
        for (const o of fd.options) {
          const row = el("label");
          const cb = el("input", "checkbox checkbox-primary checkbox-sm");
          cb.type = "checkbox"; cb.value = o.value; cb.checked = !!o.checked;
          row.append(cb, el("span", null, o.label));
          inp.append(row);
        }
        inp.getValue = () => [...inp.querySelectorAll("input:checked")].map((c) => c.value);
        inputs[fd.name] = inp;
        lab.append(inp);
        f.append(lab);
        continue;
      }
      if (fd.type === "select") {
        inp = el("select", "select select-bordered");
        for (const o of fd.options) {
          const opt = el("option", null, o.label);
          opt.value = o.value;
          if (o.value === (fd.value ?? "")) opt.selected = true;
          inp.append(opt);
        }
      } else {
        inp = el("input", "input input-bordered");
        inp.type = "text";
        inp.value = fd.value ?? "";
        inp.placeholder = fd.placeholder ?? "";
        inp.autocomplete = "off";
      }
      inputs[fd.name] = inp;
      lab.append(inp);
      f.append(lab);
    }
    const row = el("div", "modal-action");
    const cancel = el("button", "btn btn-ghost", "Cancel");
    cancel.type = "button";
    cancel.onclick = () => d.close("cancel");
    const ok = el("button", "btn " + (danger ? "btn-error" : "btn-primary"), okText);
    ok.type = "submit";
    row.append(cancel, ok);
    f.append(row);
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const first = fields[0] && inputs[fields[0].name];
      if (first && first.tagName === "INPUT" && fields[0].required !== false && !first.value.trim()) { first.classList.add("input-error"); first.focus(); return; }
      d.close("ok");
    });
    box.append(f);
    const backdrop = el("form", "modal-backdrop");
    backdrop.method = "dialog";
    backdrop.append(el("button", null, "close"));
    d.append(box, backdrop);
    d.addEventListener("close", () => {
      const vals = d.returnValue === "ok"
        ? Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.getValue ? v.getValue() : v.value.trim()])) : null;
      d.remove();
      resolve(vals);
    });
    document.body.append(d);
    d.showModal();
    const first = Object.values(inputs).find((i) => i.tagName === "INPUT");
    (first || ok).focus();
    if (first && first.select) first.select();
  });
}

function parentOptions(excludeId) {
  const byId = Object.fromEntries(allLists.map((l) => [l.id, l]));
  const opts = allLists
    .filter((l) => l.id !== excludeId && l.type !== "smart")
    .map((l) => ({ value: l.id, label: listLabel({ ...l, path: pathOf(l, byId) }) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: "", label: "— Top level —" }, ...opts];
}

// ---------- AI emoji (optional; see llm.js) ----------
const AVOID = ["📁", "📂", "🔖", "🏷️", "📌", "📋", "📝"];
async function aiEmoji(name, sampleTitles = [], avoid = []) {
  if (!aiOn(cfg)) return null;
  const text = await llmChat(cfg, {
      max_tokens: 10, temperature: 1,
      messages: [
        { role: "system", content: "Pick ONE emoji for a bookmark group. Base it on the MEANING of the name first " +
          "(e.g. codename 'Phoenix' -> 🐦‍🔥, 'Budget Tracker' -> 💰), then on the items. " +
          `Never use any of: ${[...AVOID, ...avoid].join(" ")}. Reply with the emoji only.` },
        { role: "user", content: `Name: ${name}\nSample items: ${sampleTitles.slice(0, 8).join("; ")}` },
      ],
  });
  const e = text.split(/\s+/)[0];
  return e && e.length <= 8 ? e : null;
}

// Short one-line description from the title + URL only (pages behind a login would only yield the login screen).
async function aiDescription(title, url) {
  const text = await llmChat(cfg, {
      max_tokens: 60, temperature: 0.3,
      messages: [
        { role: "system", content: "Describe what a bookmarked link is in ONE short English phrase, max 60 characters, " +
          "no trailing period. Infer from the URL path/host and title only; never mention login pages. " +
          "Numbers in parentheses like (13) are unread counts, ignore them. Do NOT guess what an unfamiliar " +
          "name means; if unsure, describe the site and resource generically (e.g. 'GitHub repo for karakeep-app/karakeep'). " +
          "Reply with the phrase only." },
        { role: "user", content: `Title: ${title || "(none)"}\nURL: ${url}` },
      ],
  });
  return text.replace(/^["']|["'.]$/g, "").slice(0, 90);
}

async function regenDescription(b) {
  if (!aiOn(cfg) && isChrome()) return editBookmark(b); // no AI and no tidy job here: edit it by hand
  if (!aiOn(cfg)) { // let the background tidy job redo it (it rewrites title + description)
    await api("PATCH", `/bookmarks/${b.id}`, { description: "" });
    await refresh();
    return status("Queued — a new description appears within 5 min (turn on AI in Settings for instant)", 5000, "info");
  }
  status("Writing a description…", 0);
  const d = await aiDescription(titleOf(b), b.content.url);
  if (!d) return status("No description returned — try again", 4000);
  await api("PATCH", `/bookmarks/${b.id}`, { description: d + ZW }); // ZW marker: tidy job won't overwrite it
  b.content.description = d + ZW;
  render();
  status(`✨ ${d}`);
}

async function regenListEmoji(l) {
  if (!aiOn(cfg) && isChrome()) return editList(l); // no AI and no tidy job here: pick the emoji by hand
  if (!aiOn(cfg)) { // fall back to the background tidy job
    await api("PATCH", `/lists/${l.id}`, { icon: "📁" });
    await refresh();
    return status("Queued — a new emoji appears within 5 min (turn on AI in Settings for instant)", 5000, "info");
  }
  status("Picking an emoji…", 0);
  const e = await aiEmoji(l.name, l.bookmarks.map(titleOf), l.icon ? [l.icon] : []);
  if (!e) return status("No emoji returned — try again", 4000);
  await api("PATCH", `/lists/${l.id}`, { icon: e });
  l.icon = e; render();
  status(`${e}  ${l.name}`);
}

async function regenSpaceEmoji(s) {
  if (!aiOn(cfg)) return status("Turn on AI in Settings to generate emojis — or set one in Edit space", 4000);
  status("Picking an emoji…", 0);
  const names = lists.filter((l) => s.listIds.includes(l.id)).map((l) => l.name);
  const e = await aiEmoji(s.name, names, [s.icon]);
  if (!e) return status("No emoji returned — try again", 4000);
  s.icon = e; saveSpaces(); render();
  status(`${e}  ${s.name}`);
}

// ---------- hover card (replaces the plain native tooltip) ----------
// Shows title (bold, wrapped), description, URL and context after a short delay; one shared element.
let hcEl = null, hcTimer = null;
function hideHover() { clearTimeout(hcTimer); if (hcEl) hcEl.hidden = true; }
function hoverCard(target, data, side = "below") {
  target.addEventListener("mouseenter", () => {
    clearTimeout(hcTimer);
    hcTimer = setTimeout(() => {
      if (ctxEl || document.querySelector("dialog[open]") || document.documentElement.classList.contains("resizing")) return;
      const d = data();
      if (!hcEl) { hcEl = el("div", "hovercard"); hcEl.setAttribute("role", "tooltip"); document.body.append(hcEl); }
      hcEl.replaceChildren();
      hcEl.append(el("div", "hc-title", d.title || ""));
      if (d.desc) hcEl.append(el("div", "hc-desc", d.desc));
      hcEl.append(el("div", "hc-url", d.url || ""));
      if (d.meta) hcEl.append(el("div", "hc-meta", d.meta));
      hcEl.hidden = false;
      const r = target.getBoundingClientRect(), c = hcEl.getBoundingClientRect(), gap = 8;
      let x, y;
      if (side === "left") { x = r.left - c.width - gap; y = r.top; if (x < 8) x = r.right + gap; }
      else { x = r.left; y = r.bottom + gap; if (y + c.height > innerHeight - 8) y = r.top - c.height - gap; }
      hcEl.style.left = Math.max(8, Math.min(x, innerWidth - c.width - 8)) + "px";
      hcEl.style.top = Math.max(8, Math.min(y, innerHeight - c.height - 8)) + "px";
    }, 450);
  });
  for (const ev of ["mouseleave", "mousedown", "dragstart", "contextmenu"]) target.addEventListener(ev, hideHover);
}
document.addEventListener("scroll", hideHover, true);
addEventListener("blur", hideHover);

// ---------- context menu ----------
// items: [{label, icon, action, danger}] | {sep:true} | {header:"text"}
let ctxEl = null;
function closeCtx() { if (ctxEl) { ctxEl.remove(); ctxEl = null; } }
function ctxMenu(e, items) {
  e.preventDefault(); e.stopPropagation();
  closeCtx();
  const m = el("div", "ctx");
  m.setAttribute("role", "menu");
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { m.append(el("div", "sep")); continue; }
    if (it.header) { m.append(el("div", "hdr", it.header)); continue; }
    const b = el("button", it.danger ? "danger" : "");
    b.setAttribute("role", "menuitem");
    if (it.icon) b.append(icon(it.icon));
    b.append(it.label);
    b.onclick = () => { closeCtx(); guard(it.action)(); };
    m.append(b);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + "px";
  m.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + "px";
  ctxEl = m;
  m.querySelector("button")?.focus();
}
document.addEventListener("click", (e) => { if (ctxEl && !ctxEl.contains(e.target)) closeCtx(); });
document.addEventListener("contextmenu", (e) => { if (ctxEl && !ctxEl.contains(e.target)) closeCtx(); });
addEventListener("blur", closeCtx);
addEventListener("resize", closeCtx);
document.addEventListener("scroll", closeCtx, true);
document.addEventListener("keydown", (e) => {
  if (!ctxEl) return;
  const btns = [...ctxEl.querySelectorAll("button")];
  const i = btns.indexOf(document.activeElement);
  if (e.key === "Escape") { closeCtx(); e.stopPropagation(); }
  else if (e.key === "ArrowDown") { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
}, true);

// Same page = same URL ignoring #fragment and a trailing slash (doc/wiki anchors shouldn't spawn duplicates).
// Same page = same URL ignoring a trailing slash and an in-page #anchor ("#section", "#heading-2").
// A hash ROUTE ("#/…", "#!/…", as in single-page apps) selects a different view, so it is kept.
const normUrl = (u) => { try { const x = new URL(u); if (!/^#!?\//.test(x.hash)) x.hash = ""; return x.href.replace(/\/$/, ""); } catch { return u; } };
const sameUrl = (a, b) => normUrl(a) === normUrl(b);

// ---------- duplicate tabs ----------
// Groups open web tabs by page (URL without #fragment / trailing slash). Keeper per group:
// in THIS window > pinned > active > most recently used. Pinned tabs are never closed.
async function findDuplicates() {
  const [tabs, me] = await Promise.all([chrome.tabs.query({}), chrome.windows.getCurrent()]);
  const groups = new Map();
  for (const t of tabs) {
    if (!/^https?:/.test(t.url || "")) continue;
    const k = normUrl(t.url);
    (groups.get(k) || groups.set(k, []).get(k)).push(t);
  }
  const rank = (t) => [t.windowId === me.id ? 1 : 0, t.pinned ? 1 : 0, t.active ? 1 : 0, t.lastAccessed || 0];
  const better = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  const close = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = g.reduce((best, t) => (better(t, best) ? t : best));
    for (const t of g) if (t.id !== keep.id && !t.pinned) close.push(t);
  }
  return close;
}

async function closeDuplicates() {
  const dups = await findDuplicates();
  if (!dups.length) return status("No duplicate tabs");
  await chrome.tabs.remove(dups.map((t) => t.id));
  status(`Closed ${dups.length} duplicate tab${dups.length === 1 ? "" : "s"}`);
}

async function updateDedupeButton() {
  const n = (await findDuplicates()).length;
  const b = $("#btn-dedupe");
  b.disabled = !n;
  $("#dedupe-count").textContent = n ? String(n) : "";
  b.dataset.tip = n ? `Close ${n} duplicate tab${n === 1 ? "" : "s"} (keeps the copy in this window)` : "No duplicate tabs";
}
async function focusExistingTab(url) {
  const me = await chrome.tabs.getCurrent();
  const hit = (await chrome.tabs.query({})).find((t) => t.url && sameUrl(t.url, url) && (!me || t.id !== me.id));
  if (!hit) return false;
  await chrome.tabs.update(hit.id, { active: true });
  await chrome.windows.update(hit.windowId, { focused: true });
  return true;
}

function openUrl(url, mode = cfg.openMode) {
  if (mode === "window") return chrome.windows.create({ url, focused: true });
  if (mode === "current") return chrome.tabs.update({ url });
  return chrome.tabs.create({ url, active: true });
}
// "📁  Parent › Child" so same-named lists under different parents are distinguishable.
const listLabel = (x) => `${x.icon || "📁"}  ${x.path ? x.path.replaceAll(" / ", " › ") + " › " : ""}${x.name}`;
const listOptions = (excludeId) => lists.filter((x) => x.id !== excludeId && x.type !== "smart")
  .map((x) => ({ value: x.id, label: listLabel(x) }));

// Opening is done by clicking (⌘-click = background tab, ⇧-click = new window, plain click = your setting),
// so the right-click menu is only about managing the card: organize, share, remove — destructive last.
function tileMenu(e, b, l) {
  const url = b.content.url;
  ctxMenu(e, [
    { header: titleOf(b) },
    { label: "Rename / edit description…", icon: "pencil", action: () => editBookmark(b) },
    { label: "✨ Regenerate description", action: () => regenDescription(b) },
    { label: "Copy link", icon: "link", action: async () => { await navigator.clipboard.writeText(url); status("Link copied"); } },
    { sep: true },
    // moving is normally done by drag & drop (⌥-drag copies); these are fallbacks, e.g. for far-away lists
    { label: "Move to list…", icon: "move", action: () => pickListFor(b, l, false) },
    { label: "Also add to list…", icon: "copy", action: () => pickListFor(b, l, true) },
    { sep: true },
    { label: `Remove from “${l.name}”`, icon: "x", action: () => removeFromList(b, l) },
    { label: "Delete bookmark everywhere…", icon: "trash", danger: true, action: () => deleteBookmark(b) },
  ]);
}

function boardMenu(e) {
  const s = spaceById(currentSpace);
  ctxMenu(e, [
    { label: s ? `New list in ${s.icon} ${s.name}` : "New list", icon: "plus", action: newList },
    s ? { label: "Add existing lists…", icon: "layers", action: () => addListsToSpace(s) } : null,
    { label: "New space", icon: "layers", action: newSpace },
    { sep: true },
    { label: "Refresh", icon: "refresh", action: refresh },
  ]);
}

function listMenu(e, l, items) {
  ctxMenu(e, [
    { header: `${l.icon || "📁"} ${l.name}` },
    { label: "Add link…", icon: "link", action: () => addLink(l) },
    { label: "New list", icon: "plus", action: newList },
    { sep: true },
    { label: `Open all (${items.length})`, icon: "open", action: () => openGroup(l, items) },
    { label: "Open all in new window", icon: "window", action: () => openGroupInWindow(l, items) },
    { label: "Save open tabs into this list", icon: "save", action: () => saveWindowInto(l) },
    { sep: true },
    { label: collapsed[l.id] ? "Expand" : "Collapse", icon: "chevron", action: () => { collapsed[l.id] = !collapsed[l.id]; saveCollapsed(); render(); } },
    { label: "Edit list…", icon: "pencil", action: () => editList(l) },
    { label: "Regenerate emoji", icon: "refresh", action: () => regenListEmoji(l) },
    spaces.length ? { label: "Spaces…", icon: "layers", action: () => editList(l) } : null,
    { sep: true },
    { label: "Delete list", icon: "trash", danger: true, action: () => deleteList(l) },
  ]);
}

function spaceMenu(e, s) {
  ctxMenu(e, [
    { header: `${s.icon} ${s.name}` },
    { label: "Open", icon: "open", action: () => { currentSpace = s.id; saveSpaces(); render(); } },
    { label: "Add lists…", icon: "plus", action: () => addListsToSpace(s) },
    { label: "New list in this space", icon: "plus", action: () => { currentSpace = s.id; saveSpaces(); render(); return newList(); } },
    { label: "Edit space…", icon: "pencil", action: () => editSpace(s) },
    { label: "Regenerate emoji", icon: "refresh", action: () => regenSpaceEmoji(s) },
    { sep: true },
    { label: "Delete space", icon: "trash", danger: true, action: () => deleteSpace(s) },
  ]);
}

function tabMenu(e, t) {
  ctxMenu(e, [
    { header: t.title || t.url },
    { label: "Go to tab", icon: "tab", action: () => chrome.tabs.update(t.id, { active: true }) },
    { label: "Save to list…", icon: "save", action: async () => {
      const v = await modal({ title: "Save tab to list", message: t.title || t.url,
        fields: [{ name: "list", label: "List", type: "select", options: listOptions() }], okText: "Save" });
      if (v && v.list) await saveTabs(v.list, [{ url: t.url, title: t.title }]);
    } },
    { label: "Copy link", icon: "link", action: async () => { await navigator.clipboard.writeText(t.url); status("Link copied"); } },
    { sep: true },
    { label: "Close tab", icon: "x", danger: true, action: () => chrome.tabs.remove(t.id) },
  ]);
}

// ---------- bookmark actions ----------
// Add a link by hand (for pages that redirect away before you can drag them, e.g. sign-in or launcher pages).
async function addLink(l) {
  const v = await modal({
    title: `Add link to ${l.icon || "📁"} ${l.name}`,
    message: "Paste the exact URL — it's saved as-is, without visiting the page.",
    fields: [
      { name: "url", label: "URL", placeholder: "https://…" },
      { name: "title", label: "Title (optional — filled in automatically if empty)", required: false, placeholder: "e.g. Team wiki home" },
      { name: "description", label: "Description (optional)", required: false },
    ],
    okText: "Add",
  });
  if (!v) return;
  let url = v.url.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = "https://" + url;
  try { new URL(url); } catch { return status("That doesn't look like a URL", 4000); }
  const bm = await api("POST", "/bookmarks", { type: "link", url, ...(v.title ? { title: v.title.slice(0, 200) } : {}) });
  await api("PUT", `/lists/${l.id}/bookmarks/${bm.id}`);
  if (v.description) await api("PATCH", `/bookmarks/${bm.id}`, { description: v.description + ZW });
  await refresh();
  status(bm.alreadyExists ? "Already bookmarked — added to this list" : "Link added");
  // with a title, describe it now; without one, the tidy job writes title + description together within 5 min
  if (!v.description && v.title && aiOn(cfg)) describeInBackground([{ id: bm.id, title: v.title, url }]);
}
async function editBookmark(b) {
  const v = await modal({
    title: "Edit bookmark",
    fields: [
      { name: "title", label: "Title", value: titleOf(b) },
      { name: "description", label: "Description", value: descOf(b), required: false },
    ],
    okText: "Save",
  });
  if (!v) return;
  // keep the tidy marker so the auto-labeller never overwrites a manual edit
  await api("PATCH", `/bookmarks/${b.id}`, { title: v.title, description: v.description + ZW });
  await refresh();
  status("Saved");
}

async function pickListFor(b, l, copy) {
  const v = await modal({
    title: copy ? "Copy to list" : "Move to list", message: titleOf(b),
    fields: [{ name: "list", label: "List", type: "select", options: listOptions(l.id) }],
    okText: copy ? "Copy" : "Move",
  });
  if (v && v.list) await moveBookmark({ bookmarkId: b.id, fromListId: l.id }, v.list, copy);
}

async function removeFromList(b, l) {
  await api("DELETE", `/lists/${l.id}/bookmarks/${b.id}`);
  l.bookmarks = l.bookmarks.filter((y) => y.id !== b.id);
  render(); status("Removed from list");
}

async function deleteBookmark(b) {
  const ok = await modal({ title: "Delete bookmark?", message: `“${titleOf(b)}” will be removed from Karakeep and from every list.`,
    okText: "Delete", danger: true });
  if (!ok) return;
  await api("DELETE", `/bookmarks/${b.id}`);
  await refresh();
  status("Bookmark deleted");
}

async function openGroupInWindow(l, items) {
  if (!items.length) return;
  const w = await chrome.windows.create({ url: items[0].content.url, focused: true });
  for (const b of items.slice(1)) await chrome.tabs.create({ windowId: w.id, url: b.content.url, active: false });
}

async function saveWindowInto(l) {
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter((t) => /^https?:/.test(t.url || ""));
  if (!tabs.length) return status("No web tabs to save");
  const ok = await modal({ title: `Save ${tabs.length} tabs into “${l.name}”?`, okText: "Save" });
  if (ok) await saveTabs(l.id, tabs.map((t) => ({ url: t.url, title: t.title })));
}

// ---------- render board ----------
function render() {
  const q = $("#search").value.trim().toLowerCase();
  const board = $("#board");
  board.replaceChildren();
  if (!ready()) {
    board.append(el("div", "empty", "Open Settings (top right) and enter your Karakeep API key."));
    return;
  }
  renderNav();
  if (q) { // searching ignores the current space: look everywhere, including Archive
    const h = el("div", "space-head");
    const t = el("div");
    t.append(el("h2", null, "Search"), el("div", "sub", "Across all spaces, including Archive · Esc to clear"));
    h.append(el("span", "sp-big", "🔎"), t);
    board.append(h);
  } else board.append(spaceHeader());
  const slot = el("div"); slot.id = "tab-matches";
  board.append(slot);
  renderTabMatches();
  let shown = 0;
  for (const l of (q ? lists : listsInView())) {
    const items = l.bookmarks.filter((b) =>
      !q || fuzzy(q, [titleOf(b), descOf(b), b.content.url, l.name].join(" ")));
    if (q && !items.length) continue;
    shown++;
    const isCollapsed = collapsed[l.id] && !q;

    const sec = el("div", "section" + (isCollapsed ? " collapsed" : ""));
    const head = el("div", "section-head");
    const chev = el("span", "chev"); chev.append(icon("chevron"));
    const emoji = el("button", "emoji regen tip", l.icon || "📁");
    emoji.dataset.tip = "Regenerate emoji";
    emoji.onclick = guard(() => regenListEmoji(l));
    const name = el("span", "list-name");
    if (l.path) name.append(el("span", "list-path", l.path.replaceAll(" / ", " › ") + " › "));
    name.append(l.name);
    const flip = () => { collapsed[l.id] = !collapsed[l.id]; saveCollapsed(); render(); };
    chev.onclick = flip; name.onclick = flip;

    const actions = el("span", "actions");
    const openAll = el("button", "btn btn-primary btn-outline btn-xs");
    openAll.append(icon("open"), "Open all");
    openAll.onclick = guard(() => openGroup(l, items));
    const rename = el("button", "btn btn-ghost btn-xs btn-square tip"); rename.append(icon("pencil"));
    rename.dataset.tip = "Edit list";
    rename.onclick = guard(() => editList(l));
    const del = el("button", "btn btn-ghost btn-xs btn-square tip danger-hover"); del.append(icon("trash"));
    del.dataset.tip = "Delete list";
    del.onclick = guard(() => deleteList(l));
    actions.append(openAll, rename, del);

    head.append(chev, emoji, name, el("span", "badge badge-ghost badge-sm font-semibold", String(l.bookmarks.length)));
    const inSpaces = spacesOfList(l.id);
    if (inSpaces.length > 1 || ((currentSpace === "all" || q) && inSpaces.length)) {
      // while searching, spell out the space names so you know where a hit lives
      const b = el("span", "badge badge-outline badge-sm shared-badge",
        inSpaces.map((s) => (q ? `${s.icon} ${s.name}` : s.icon)).join(q ? " · " : " "));
      b.title = "In spaces: " + inSpaces.map((s) => s.name).join(", ");
      head.append(b);
    }
    head.append(actions);
    sec.append(head);

    const grid = el("div", "grid");
    for (const b of items) grid.append(tile(b, l));
    if (!q) { // dashed "add" tile: type/paste a URL for sites you can't drag (e.g. pages that redirect away instantly)
      const add = el("button", "tile add-tile");
      add.append(icon("plus"), el("span", null, items.length ? "Add link" : "Add link — or drag tabs here"));
      add.onclick = guard(() => addLink(l));
      grid.append(add);
    }
    sec.append(grid);

    sec.addEventListener("contextmenu", (e) => listMenu(e, l, items));
    sec.addEventListener("dragover", (e) => { e.preventDefault(); sec.classList.add("drop"); });
    sec.addEventListener("dragleave", (e) => { if (!sec.contains(e.relatedTarget)) sec.classList.remove("drop"); });
    sec.addEventListener("drop", guard((e) => {
      e.preventDefault(); sec.classList.remove("drop");
      const tab = e.dataTransfer.getData(DRAG_TAB);
      if (tab) return saveTabs(l.id, [JSON.parse(tab)]);
      const bm = e.dataTransfer.getData(DRAG_BM);
      if (bm) return moveBookmark(JSON.parse(bm), l.id, e.altKey);
      // a URL dragged from the address bar, another app, or a link on a page
      const uri = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "")
        .split(/\r?\n/).map((s) => s.trim()).find((s) => /^https?:\/\//i.test(s));
      if (uri) return saveTabs(l.id, [{ url: uri, title: "" }]);
    }));
    board.append(sec);
  }
  if (!shown) board.append(el("div", "empty", q ? "No matching bookmarks"
    : currentSpace === "all" || currentSpace === "default" ? "No lists yet — click “New list”"
    : "No lists in this space — click “Add lists” or “New list”"));
}

// Lists visible in the current space. "default" = lists that belong to no space.
function listsInView() {
  if (currentSpace === "all") return lists.filter((l) => !isArchivedOnly(l.id));
  if (currentSpace === "default") return lists.filter((l) => !spacesOfList(l.id).length);
  const s = spaceById(currentSpace);
  return s ? lists.filter((l) => s.listIds.includes(l.id)) : lists;
}

function spaceHeader() {
  const h = el("div", "space-head");
  const s = spaceById(currentSpace);
  const meta = currentSpace === "all" ? { icon: "🗂️", name: "All lists", sub: "Every list, across all spaces" }
    : currentSpace === "default" ? { icon: "📥", name: "Default", sub: "Lists that aren't in any space" }
    : { icon: s.icon, name: s.name, sub: `${s.listIds.length} list${s.listIds.length === 1 ? "" : "s"}` };
  const title = el("div");
  title.append(el("h2", null, meta.name), el("div", "sub", meta.sub));
  const big = el(s ? "button" : "span", "sp-big" + (s ? " regen tip" : ""), meta.icon);
  if (s) { big.dataset.tip = "Regenerate emoji"; big.onclick = guard(() => regenSpaceEmoji(s)); }
  h.append(big, title);
  // The one "New list" button: creates the list in the space you're looking at.
  // Adding existing lists lives in the right-click menus.
  const right = el("div", "right");
  const add = el("button", "btn btn-sm btn-outline btn-primary"); add.append(icon("plus"), "New list");
  add.onclick = guard(newList);
  right.append(add);
  if (s) {
    const edit = el("button", "btn btn-sm btn-ghost btn-square tip"); edit.append(icon("pencil"));
    edit.dataset.tip = "Edit space"; edit.onclick = guard(() => editSpace(s));
    const del = el("button", "btn btn-sm btn-ghost btn-square tip danger-hover"); del.append(icon("trash"));
    del.dataset.tip = "Delete space"; del.onclick = guard(() => deleteSpace(s));
    right.append(edit, del);
  }
  h.append(right);
  return h;
}

function renderNav() {
  const ul = $("#spaces");
  ul.replaceChildren();
  const unassigned = lists.filter((l) => !spacesOfList(l.id).length).length;
  const entries = [
    { id: "all", icon: "🗂️", name: "All lists", count: lists.length },
    { id: "default", icon: "📥", name: "Default", count: unassigned },
    ...spaces.map((s) => ({ id: s.id, icon: s.icon, name: s.name, count: s.listIds.length, space: s })),
  ];
  for (const e of entries) {
    const li = el("li");
    const a = el("a", e.id === currentSpace ? "active" : "");
    a.append(el("span", "sp-emoji", e.icon), el("span", "sp-name", e.name), el("span", "sp-count", String(e.count)));
    a.title = `${e.name} (${e.count})`;
    if (e.space) {
      const ed = el("span", "sp-edit"); ed.append(icon("pencil"));
      ed.title = "Edit space";
      ed.onclick = guard((ev) => { ev.stopPropagation(); return editSpace(e.space); });
      a.append(ed);
      a.addEventListener("contextmenu", (ev) => spaceMenu(ev, e.space));
    }
    a.onclick = () => { currentSpace = e.id; saveSpaces(); $("#board").scrollTop = 0; render(); };
    li.append(a);
    ul.append(li);
  }
}

async function moveBookmark({ bookmarkId, fromListId }, toListId, copy) {
  if (fromListId === toListId) return;
  await api("PUT", `/lists/${toListId}/bookmarks/${bookmarkId}`);
  if (!copy && fromListId) await api("DELETE", `/lists/${fromListId}/bookmarks/${bookmarkId}`);
  await refresh();
  status(copy ? "Copied to list" : "Moved");
}

function tile(b, l) {
  const a = el("a", "tile");
  a.href = b.content.url;
  a.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    guard(async () => {
      if (cfg.reuseTabs !== false && await focusExistingTab(b.content.url)) return;
      if (cfg.openMode === "current") location.href = b.content.url;
      else if (cfg.openMode === "window") chrome.windows.create({ url: b.content.url, focused: true });
      else chrome.tabs.create({ url: b.content.url, active: true });
    })();
  });
  hoverCard(a, () => ({ title: titleOf(b), desc: descOf(b), url: b.content.url, meta: `${l.icon || "📁"} ${l.name}` }));
  const fav = el("span", "fav");
  const img = el("img"); img.src = favicon(b.content.url); img.alt = "";
  fav.append(img);
  const txt = el("div", "txt");
  txt.append(el("div", "t", titleOf(b)), el("div", "d", descOf(b) || host(b.content.url)));
  const x = el("button", "x btn btn-ghost btn-xs btn-circle"); x.append(icon("x"));
  x.title = "Remove from this list";
  x.onclick = guard(async (e) => {
    e.preventDefault(); e.stopPropagation();
    await api("DELETE", `/lists/${l.id}/bookmarks/${b.id}`);
    l.bookmarks = l.bookmarks.filter((y) => y.id !== b.id);
    render(); status("Removed from list");
  });
  a.append(fav, txt, x);
  a.addEventListener("contextmenu", (e) => tileMenu(e, b, l));
  a.draggable = true;
  a.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData(DRAG_BM, JSON.stringify({ bookmarkId: b.id, fromListId: l.id }));
    e.dataTransfer.effectAllowed = "copyMove";
  });
  return a;
}

async function openGroup(l, items) {
  if (!items.length) return;
  if (items.length > 15) {
    const ok = await modal({ title: `Open ${items.length} tabs?`, message: `Everything in “${l.name}” will open in new tabs.`, okText: "Open all" });
    if (!ok) return;
  }
  for (const b of items) await chrome.tabs.create({ url: b.content.url, active: false });
}

// ---------- tabs panel ----------
const savable = (t) => /^https?:/.test(t.url || "");

// Every normal window, grouped; this window first. Live-updates via tab/window events (debounced).
async function renderTabs() {
  const [wins, me] = await Promise.all([
    chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }),
    chrome.windows.getCurrent(),
  ]);
  wins.sort((a, b) => (b.id === me.id) - (a.id === me.id) || a.id - b.id);
  const box = $("#tabs");
  const scroll = box.parentElement.scrollTop;
  box.replaceChildren();
  const q = $("#search").value.trim().toLowerCase(); // the top search box filters open tabs too
  let total = 0, n = 0, matched = 0;
  openTabs = [];
  for (const w of wins) {
    const all = (w.tabs || []).filter(savable);
    if (!all.length) continue;
    n++; total += all.length;
    for (const t of all) openTabs.push({ ...t, _win: w.id === me.id ? "This window" : `Window ${n}`, _focusedWin: w.focused });
    const tabs = q ? all.filter((t) => fuzzy(q, `${t.title || ""} ${t.url}`)) : all;
    matched += tabs.length;
    if (!tabs.length) continue;
    const grp = el("div", "win-group");
    const head = el("div", "win-head");
    const label = el("span", "win-label", w.id === me.id ? "This window" : `Window ${n}`);
    if (w.incognito) label.append(" · incognito");
    const save = el("button", "btn btn-ghost btn-xs tip"); save.append(icon("save"));
    save.dataset.tip = "Save these tabs as a new list";
    save.onclick = guard(() => saveWindow(w.id));
    const focusBtn = el("button", "btn btn-ghost btn-xs btn-square tip"); focusBtn.append(icon("window"));
    focusBtn.dataset.tip = "Switch to window";
    focusBtn.onclick = () => chrome.windows.update(w.id, { focused: true });
    head.append(label, el("span", "badge badge-ghost badge-xs", String(tabs.length)), el("span", "grow"));
    if (w.id !== me.id) head.append(focusBtn);
    const arch = el("button", "btn btn-outline btn-primary btn-xs tip"); arch.append(icon("archive"), "Close all");
    arch.dataset.tip = "Save this window to 🗄️ Archive, then close its tabs";
    arch.onclick = guard(() => archiveWindows([w.id]));
    head.append(save, arch);
    const ul = el("ul", "tabs-list");
    for (const t of tabs) {
      const idleMs = t.lastAccessed ? Date.now() - t.lastAccessed : 0;
      const stale = idleMs > 24 * 3600e3;
      const li = el("li", (t.active ? "active-tab" : "") + (stale ? " stale-tab" : ""));
      li.draggable = true;
      hoverCard(li, () => ({ title: t.title || host(t.url), url: t.url,
        meta: `${w.id === me.id ? "This window" : `Window ${n}`}` + (t.lastAccessed ? ` · last used ${new Date(t.lastAccessed).toLocaleString()}` : "") }), "left");
      const img = el("img"); img.src = favicon(t.url); img.alt = "";
      const age = el("span", "tab-age", t.active && w.focused ? "now" : ago(idleMs));
      const close = el("button", "tab-x btn btn-ghost btn-xs btn-circle"); close.append(icon("x"));
      close.title = "Close tab";
      close.onclick = (e) => { e.stopPropagation(); chrome.tabs.remove(t.id); };
      li.append(img, el("span", "tab-title", t.title || t.url), age, close);
      li.addEventListener("dragstart", (e) =>
        e.dataTransfer.setData(DRAG_TAB, JSON.stringify({ url: t.url, title: t.title })));
      li.onclick = () => { chrome.tabs.update(t.id, { active: true }); chrome.windows.update(t.windowId, { focused: true }); };
      li.addEventListener("contextmenu", (e) => tabMenu(e, t));
      ul.append(li);
    }
    grp.append(head, ul);
    box.append(grp);
  }
  if (!total) box.append(el("div", "empty", "No web tabs open"));
  else if (q && !matched) box.append(el("div", "empty", "No open tabs match"));
  $("#tabs-count").textContent = !total ? "" : q ? `· ${matched} of ${total}` : `· ${total}`;
  box.parentElement.scrollTop = scroll;
  renderTabMatches();
  updateDedupeButton().catch(() => {});
}

// While searching, matching open tabs also appear as a temporary section at the top of the board.
let openTabs = [];
const switchTo = (t) => { chrome.tabs.update(t.id, { active: true }); chrome.windows.update(t.windowId, { focused: true }); };
function renderTabMatches() {
  const slot = $("#tab-matches");
  if (!slot) return;
  slot.replaceChildren();
  const q = $("#search").value.trim().toLowerCase();
  if (!q) return;
  const hits = openTabs.filter((t) => fuzzy(q, `${t.title || ""} ${t.url}`));
  if (!hits.length) return;
  const sec = el("div", "section tab-matches");
  const head = el("div", "section-head");
  const ic = el("span", "emoji"); ic.append(icon("window"));
  head.append(ic, el("span", "list-name", "Open tabs"), el("span", "badge badge-primary badge-sm font-semibold", String(hits.length)),
    el("span", "hint", "· click to switch, Enter opens the first"));
  const grid = el("div", "grid");
  for (const t of hits) {
    const a = el("a", "tile open-tab");
    a.href = t.url;
    hoverCard(a, () => ({ title: t.title || host(t.url), url: t.url, meta: `Open tab · ${t._win}` }));
    const fav = el("span", "fav");
    const img = el("img"); img.src = favicon(t.url); img.alt = "";
    fav.append(img);
    const txt = el("div", "txt");
    const idle = t.active && t._focusedWin ? "now" : ago(t.lastAccessed ? Date.now() - t.lastAccessed : 0);
    txt.append(el("div", "t", t.title || host(t.url)), el("div", "d", `${t._win} · ${idle} · ${host(t.url)}`));
    const x = el("button", "x btn btn-ghost btn-xs btn-circle"); x.append(icon("x"));
    x.title = "Close tab";
    x.onclick = (e) => { e.preventDefault(); e.stopPropagation(); chrome.tabs.remove(t.id); };
    a.append(fav, txt, x);
    a.onclick = (e) => { if (e.defaultPrevented) return; e.preventDefault(); switchTo(t); };
    a.draggable = true;
    a.addEventListener("dragstart", (e) => e.dataTransfer.setData(DRAG_TAB, JSON.stringify({ url: t.url, title: t.title })));
    a.addEventListener("contextmenu", (e) => tabMenu(e, t));
    grid.append(a);
  }
  sec.append(head, grid);
  slot.append(sec);
}
// ---------- archive: save windows as lists in the Archive space, then close their tabs ----------
const ARCHIVE_ID = "sp_archive";
function ensureArchiveSpace() {
  let s = spaceById(ARCHIVE_ID);
  if (!s) { s = { id: ARCHIVE_ID, name: "Archive", icon: "🗄️", listIds: [] }; spaces.push(s); }
  return s;
}
const isArchivedOnly = (listId) => { const sp = spacesOfList(listId); return sp.length > 0 && sp.every((s) => s.id === ARCHIVE_ID); };

async function archiveWindows(windowIds) {
  const me = await chrome.tabs.getCurrent(); // never close the TabKoi tab itself
  const groups = [];
  for (const id of windowIds) {
    const tabs = (await chrome.tabs.query({ windowId: id })).filter((t) => savable(t) && (!me || t.id !== me.id));
    if (tabs.length) groups.push({ id, tabs });
  }
  const total = groups.reduce((n, g) => n + g.tabs.length, 0);
  if (!total) return status("No web tabs to archive");
  const stamp = new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const v = await modal({
    title: `Close ${total} tab${total === 1 ? "" : "s"} and save to Archive?`,
    message: groups.length > 1
      ? `Each of the ${groups.length} windows becomes its own list in 🗄️ Archive. Archived lists stay out of All lists and Default.`
      : "They become one list in 🗄️ Archive. Archived lists stay out of All lists and Default.",
    fields: [{ name: "name", label: groups.length > 1 ? "List name prefix" : "List name", value: `Session ${stamp}` }],
    okText: "Save & close",
  });
  if (!v) return;
  const arch = ensureArchiveSpace();
  status(`Archiving ${total} tabs…`, 0);
  for (const [i, g] of groups.entries()) {
    const name = (groups.length > 1 ? `${v.name} · W${i + 1}` : v.name).slice(0, 40);
    const l = await api("POST", "/lists", { name, icon: "🗃️" });
    for (const t of g.tabs) {
      const bm = await api("POST", "/bookmarks", { type: "link", url: t.url, ...(t.title ? { title: t.title.slice(0, 200) } : {}) });
      await api("PUT", `/lists/${l.id}/bookmarks/${bm.id}`);
    }
    arch.listIds.push(l.id);
    saveSpaces();
    await chrome.tabs.remove(g.tabs.map((t) => t.id)); // only after this window's tabs are safely saved
  }
  await refresh();
  status(`Archived ${total} tab${total === 1 ? "" : "s"} → 🗄️ Archive`);
}

// "idle for" label from Chrome's tab.lastAccessed
function ago(ms) {
  if (!ms || ms < 60e3) return "now";
  const m = ms / 60e3, h = m / 60, d = h / 24;
  if (m < 60) return `${Math.floor(m)}m`;
  if (h < 24) return `${Math.floor(h)}h`;
  if (d < 30) return `${Math.floor(d)}d`;
  return `${Math.floor(d / 30)}mo`;
}
setInterval(() => { if (!document.hidden) scheduleTabs(); }, 60e3); // keep the idle labels fresh

let tabsTimer;
const scheduleTabs = () => { clearTimeout(tabsTimer); tabsTimer = setTimeout(() => renderTabs().catch(() => {}), 150); };

async function saveTabs(listId, tabs) {
  status(`Saving ${tabs.length}…`, 0);
  const fresh = [];
  for (const t of tabs) {
    const bm = await api("POST", "/bookmarks", { type: "link", url: t.url, ...(t.title ? { title: t.title.slice(0, 200) } : {}) });
    await api("PUT", `/lists/${listId}/bookmarks/${bm.id}`);
    if (!bm.alreadyExists) fresh.push({ id: bm.id, title: t.title, url: t.url });
  }
  await refresh();
  status(`Saved ${tabs.length} tab${tabs.length === 1 ? "" : "s"}`);
  if (aiOn(cfg) && fresh.length) describeInBackground(fresh);
}

// New bookmarks get their short description right away (the tidy job would do it within 5 min otherwise).
async function describeInBackground(items) {
  for (const it of items) {
    try {
      const d = await aiDescription(it.title, it.url);
      if (d) await api("PATCH", `/bookmarks/${it.id}`, { description: d + ZW });
    } catch { return; } // LLM unreachable: leave it to the tidy job
  }
  softRefreshNow();
}
const softRefreshNow = () => { if (!document.hidden) refresh(); };

async function saveWindow(windowId) {
  const tabs = (await chrome.tabs.query(windowId ? { windowId } : { currentWindow: true })).filter(savable);
  if (!tabs.length) return status("No web tabs to save");
  const v = await modal({
    title: "Save tabs as a new list",
    message: `${tabs.length} tab${tabs.length === 1 ? "" : "s"} from that window will be saved.`,
    fields: [
      { name: "name", label: "List name", value: "Session " + new Date().toLocaleDateString("en-US") },
      { name: "parent", label: "Parent list", type: "select", options: parentOptions() },
    ],
    okText: "Save",
  });
  if (!v) return;
  const body = { name: v.name.slice(0, 40), icon: "📁" };
  if (v.parent) body.parentId = v.parent;
  const l = await api("POST", "/lists", body);
  if (spaceById(currentSpace)) { setListSpaces(l.id, [currentSpace]); saveSpaces(); }
  await saveTabs(l.id, tabs.map((t) => ({ url: t.url, title: t.title })));
}

// ---------- list management ----------
// Checkbox options for "which spaces is this list in"; defaults to the space you're viewing.
const spaceChecks = (checkedIds) => spaces.map((s) => ({ value: s.id, label: `${s.icon}  ${s.name}`, checked: checkedIds.includes(s.id) }));

async function newList() {
  const fields = [
    { name: "name", label: "Name", placeholder: "e.g. Reading list" },
    { name: "parent", label: "Parent list", type: "select", options: parentOptions() },
  ];
  if (spaces.length) fields.push({ name: "spaces", label: "Show in spaces (none = Default)", type: "checks",
    options: spaceChecks(spaceById(currentSpace) ? [currentSpace] : []) });
  const v = await modal({ title: "New list", message: "An emoji is picked automatically within a few minutes.", fields, okText: "Create" });
  if (!v) return;
  const body = { name: v.name.slice(0, 40), icon: "📁" };
  if (v.parent) body.parentId = v.parent;
  try { body.icon = (await aiEmoji(body.name)) || "📁"; } catch { /* tidy job will pick one later */ }
  const created = await api("POST", "/lists", body);
  if (v.spaces) { setListSpaces(created.id, v.spaces); saveSpaces(); }
  collapsed[created.id] = false; saveCollapsed();
  await refresh();
  status(`Created “${body.name}”`);
}

async function editList(l) {
  const fields = [
    { name: "name", label: "Name", value: l.name },
    { name: "icon", label: "Emoji (set 📁 to let AI pick one)", value: l.icon || "📁" },
    { name: "parent", label: "Parent list", type: "select", value: l.parentId || "", options: parentOptions(l.id) },
  ];
  if (spaces.length) fields.push({ name: "spaces", label: "Show in spaces (none = Default)", type: "checks",
    options: spaceChecks(spacesOfList(l.id).map((s) => s.id)) });
  const v = await modal({ title: "Edit list", fields, okText: "Save" });
  if (!v) return;
  if (v.spaces) { setListSpaces(l.id, v.spaces); saveSpaces(); }
  const patch = {};
  if (v.name && v.name !== l.name) patch.name = v.name.slice(0, 40);
  if (v.icon && v.icon !== l.icon) patch.icon = v.icon;
  if ((v.parent || null) !== (l.parentId || null)) patch.parentId = v.parent || null;
  if (Object.keys(patch).length) await api("PATCH", `/lists/${l.id}`, patch);
  await refresh();
  status("Saved");
}

// ---------- spaces ----------
async function newSpace() {
  const v = await modal({
    title: "New space",
    message: "A space groups lists in the side bar. One list can be in several spaces.",
    fields: [
      { name: "name", label: "Name", placeholder: "e.g. Work, Personal, Side projects" },
      { name: "icon", label: "Emoji", value: "✨" },
      { name: "lists", label: "Add existing lists (optional — a new empty list is created if you pick none)", type: "checks",
        emptyText: "No lists yet", options: lists.map((l) => ({ value: l.id, label: listLabel(l) })) },
    ],
    okText: "Create space",
  });
  if (!v) return;
  const s = { id: "sp_" + Date.now().toString(36), name: v.name.slice(0, 40), icon: v.icon || "✨", listIds: v.lists };
  if (!s.listIds.length) { // give the new space a first list to drop tabs into
    const l = await api("POST", "/lists", { name: s.name, icon: s.icon });
    s.listIds.push(l.id);
    collapsed[l.id] = false; saveCollapsed();
  }
  spaces.push(s);
  currentSpace = s.id;
  saveSpaces();
  await refresh();
  status(`Created space “${s.name}”`);
}

async function editSpace(s) {
  const v = await modal({
    title: "Edit space",
    fields: [
      { name: "name", label: "Name", value: s.name },
      { name: "icon", label: "Emoji", value: s.icon },
      { name: "lists", label: "Lists in this space", type: "checks", emptyText: "No lists yet",
        options: lists.map((l) => ({ value: l.id, label: listLabel(l), checked: s.listIds.includes(l.id) })) },
    ],
    okText: "Save",
  });
  if (!v) return;
  s.name = v.name.slice(0, 40) || s.name;
  s.icon = v.icon || s.icon;
  s.listIds = v.lists;
  saveSpaces(); render();
  status("Saved");
}

async function addListsToSpace(s) {
  const candidates = lists.filter((l) => !s.listIds.includes(l.id));
  const v = await modal({
    title: `Add lists to ${s.icon} ${s.name}`,
    message: "Lists stay in their other spaces too.",
    fields: [{ name: "lists", label: "Lists", type: "checks", emptyText: "Every list is already in this space",
      options: candidates.map((l) => ({ value: l.id, label: listLabel(l) })) }],
    okText: "Add",
  });
  if (!v || !v.lists.length) return;
  s.listIds.push(...v.lists);
  saveSpaces(); render();
  status(`Added ${v.lists.length} list${v.lists.length === 1 ? "" : "s"}`);
}

async function deleteSpace(s) {
  const ok = await modal({
    title: `Delete space “${s.name}”?`,
    message: "Only the space is removed. Its lists and bookmarks are kept (lists in no other space go to Default).",
    okText: "Delete space", danger: true,
  });
  if (!ok) return;
  spaces = spaces.filter((x) => x.id !== s.id);
  if (currentSpace === s.id) currentSpace = "all";
  saveSpaces(); render();
  status(`Deleted space “${s.name}”`);
}

async function deleteList(l) {
  const ok = await modal({
    title: `Delete “${l.name}”?`,
    message: `The list is removed. Its ${l.bookmarks.length} bookmark${l.bookmarks.length === 1 ? "" : "s"} stay in Karakeep.`,
    okText: "Delete list", danger: true,
  });
  if (!ok) return;
  await api("DELETE", `/lists/${l.id}`);
  await refresh();
  status(`Deleted “${l.name}”`);
}

// ---------- settings / wiring ----------
function openSettings() {
  $("#cfg-url").value = cfg.url;
  document.querySelectorAll("#cfg-backend input").forEach((r) => (r.checked = r.value === (cfg.backend || "chrome")));
  syncBackendFields();
  $("#cfg-key").value = cfg.key;
  $("#cfg-llm").value = cfg.llmKey || "";
  $("#cfg-llm-url").value = cfg.llmUrl || "";
  $("#cfg-llm-model").value = cfg.llmModel || "";
  $("#cfg-ai").checked = !!cfg.aiEnabled;
  $("#ai-fields").hidden = !cfg.aiEnabled;
  $("#cfg-reuse").checked = cfg.reuseTabs !== false;
  document.querySelectorAll("#cfg-open input").forEach((r) => (r.checked = r.value === cfg.openMode));
  applyTheme(currentTheme());
  $("#ext-id").textContent = chrome.runtime.id;
  $("#settings").showModal();
}
function syncBackendFields() {
  const b = document.querySelector("#cfg-backend input:checked")?.value || "karakeep";
  // Karakeep mode: server fields always open. Chrome mode: folded behind "Import…", since they're only
  // needed to copy lists over from a server.
  const chromeMode = b === "chrome";
  $("#kk-fields").classList.toggle("is-import", chromeMode);
  $("#kk-fields").open = !chromeMode;
  $("#backend-hint").textContent = chromeMode
    ? "No server needed. Lists are folders in Other bookmarks → TabKoi; lists and spaces sync wherever this Chrome profile syncs."
    : "Lists and spaces live on your Karakeep server.";
  $("#bk-sync-row").hidden = !(chromeMode && isChrome()); // push/pull act on the saved (active) mode
}

// ---------- backup: export / import a JSON file (either mode; goes through api()) ----------
// Lists are identified by NAME path ("BAS / Docs"), so a file moves between computers and between modes.
const namePath = (l, byId) => { const p = [l.name]; for (let x = byId[l.parentId]; x; x = byId[x.parentId]) p.unshift(x.name); return p.join(" / "); };
const titlePathToNamePath = (p) => p.split("/").map((t) => splitTitle(t).name).join(" / "); // Chrome-mode pending paths

async function exportBackup() {
  await loadAll();
  const byId = Object.fromEntries(allLists.map((l) => [l.id, l]));
  const pathOfId = Object.fromEntries(allLists.map((l) => [l.id, namePath(l, byId)]));
  const bmsOf = Object.fromEntries(lists.map((l) => [l.id, l.bookmarks]));
  const depth = (p) => p.split(" / ").length;
  const data = {
    app: "TabKoi", format: 1, version: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(),
    lists: allLists.filter((l) => l.type !== "smart")
      .map((l) => ({ path: pathOfId[l.id], icon: l.icon || "📁",
        links: (bmsOf[l.id] || []).map((b) => ({ url: b.content.url, title: titleOf(b), description: descOf(b) })) }))
      .sort((a, b) => depth(a.path) - depth(b.path)), // parents first
    spaces: spaces.map((s) => ({ id: s.id, name: s.name, icon: s.icon,
      lists: [...new Set([...s.listIds.map((i) => pathOfId[i]).filter(Boolean), ...(s._pending || []).map(titlePathToNamePath)])] })),
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const a = el("a"); a.href = URL.createObjectURL(blob);
  a.download = `tabkoi-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  const links = data.lists.reduce((n, l) => n + l.links.length, 0);
  status(`Exported ${data.lists.length} lists, ${links} links, ${data.spaces.length} spaces`, 5000, "success");
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return status("That file isn't valid JSON", 5000); }
  if (data.app !== "TabKoi" || !Array.isArray(data.lists)) return status("Not a TabKoi backup file", 5000);
  const links = data.lists.reduce((n, l) => n + (l.links || []).length, 0);
  const ok = await modal({ title: `Import ${data.lists.length} lists, ${links} links, ${(data.spaces || []).length} spaces?`,
    message: `From ${data.exportedAt ? new Date(data.exportedAt).toLocaleString() : "a backup"}. Merges into ${isChrome() ? "Chrome bookmarks" : "Karakeep"}: missing lists and links are added, existing descriptions kept; nothing is deleted.`,
    okText: "Import" });
  if (!ok) return;
  const kl = ((await api("GET", "/lists")).lists || []).filter((l) => l.type !== "smart");
  const byId = Object.fromEntries(kl.map((l) => [l.id, l]));
  const idOfPath = Object.fromEntries(kl.map((l) => [namePath(l, byId), l.id]));
  let newLists = 0, newLinks = 0;
  for (const [i, L] of data.lists.entries()) {
    status(`Importing ${i + 1}/${data.lists.length}: ${L.path}`, 0);
    if (!idOfPath[L.path]) {
      const parts = L.path.split(" / "), name = parts.pop(), parentId = parts.length ? idOfPath[parts.join(" / ")] : null;
      const created = await api("POST", "/lists", { name: name.slice(0, 40), icon: L.icon || "📁", ...(parentId ? { parentId } : {}) });
      idOfPath[L.path] = created.id; newLists++;
    }
    const lid = idOfPath[L.path];
    const have = new Map(); // url -> existing bookmark in this list
    let cursor = null;
    do {
      const page = await api("GET", `/lists/${lid}/bookmarks?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
      for (const b of page.bookmarks || []) if (b.content?.url) have.set(normUrl(b.content.url), b);
      cursor = page.nextCursor;
    } while (cursor);
    for (const k of L.links || []) {
      const ex = have.get(normUrl(k.url));
      if (ex) { if (k.description && !descOf(ex)) await api("PATCH", `/bookmarks/${ex.id}`, { description: k.description + ZW }); continue; }
      const bm = await api("POST", "/bookmarks", { type: "link", url: k.url, ...(k.title ? { title: k.title.slice(0, 200) } : {}) });
      await api("PUT", `/lists/${lid}/bookmarks/${bm.id}`);
      // keep a description the link already has elsewhere; only fill it for brand-new links
      if (k.description && !bm.alreadyExists) await api("PATCH", `/bookmarks/${bm.id}`, { description: k.description + ZW });
      have.set(normUrl(k.url), { id: bm.id, content: { url: k.url, description: k.description || "" } }); newLinks++;
    }
  }
  for (const S of data.spaces || []) {
    const ids = (S.lists || []).map((p) => idOfPath[p]).filter(Boolean);
    const cur = spaces.find((s) => s.id === S.id);
    if (cur) cur.listIds = [...new Set([...cur.listIds, ...ids])];
    else spaces.push({ id: S.id, name: S.name, icon: S.icon, listIds: ids, _pending: [] });
  }
  saveSpaces();
  await cbSaving; await flushRemote();
  await refresh();
  status(`Imported: ${newLists} new lists, ${newLinks} new links, ${(data.spaces || []).length} spaces merged`, 6000, "success");
}

$("#bk-export").onclick = guard(exportBackup);
$("#bk-import").onclick = () => $("#bk-file").click();
$("#bk-file").addEventListener("change", guard(async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = ""; // allow re-importing the same file
  if (f) { $("#settings").close(); await importBackup(f); }
}));
// Chrome mode: force this computer's spaces + descriptions up to Chrome Sync, or pull them down.
$("#bk-push").onclick = guard(async () => {
  await cbSaveSpaces(spaces);
  const n = await cbPushDescs();
  status(`Pushed ${spaces.length} spaces and ${n} descriptions to Chrome Sync`, 5000, "success");
});
$("#bk-pull").onclick = guard(async () => {
  spaces = await cbLoadSpaces();
  const n = await cbPullDescs();
  await refresh();
  status(`Pulled ${spaces.length} spaces and ${n} descriptions from Chrome Sync`, 5000, "success");
});
document.querySelectorAll("#cfg-backend input").forEach((r) => r.addEventListener("change", syncBackendFields));
$("#cfg-ai").addEventListener("change", () => ($("#ai-fields").hidden = !$("#cfg-ai").checked));
// One-time migration from the Karakeep server into Chrome bookmarks (to use TabKoi on a server-less computer).
$("#cfg-export").onclick = guard(async () => {
  const k = { url: $("#cfg-url").value.trim(), key: $("#cfg-key").value.trim() };
  if (!k.key) return status("Enter the Karakeep API key first", 4000);
  if (!(await ensureOrigin(k.url))) return status("TabKoi needs permission to reach your Karakeep server", 5000);
  const ok = await modal({ title: "Merge Karakeep into Chrome bookmarks?",
    message: "Karakeep lists, links and spaces are added to Other bookmarks → TabKoi. Anything already there is kept; nothing is deleted or overwritten. Karakeep itself is not changed.",
    okText: "Merge" });
  if (!ok) return;
  const saved = cfg; cfg = { ...cfg, ...k, backend: "karakeep" };
  let r;
  try { r = await exportToChromeBookmarks(karakeepApi, (m) => status(m, 0)); } finally { cfg = saved; }
  status(`Merged ${r.lists} lists, ${r.links} new links and ${r.spaces} spaces into Chrome bookmarks`, 6000, "success");
  await refresh(); // show merged data if the board is in Chrome mode
});
// Reverse merge: Chrome TabKoi folder → Karakeep (adds what's missing, never deletes or overwrites).
$("#cfg-import").onclick = guard(async () => {
  const k = { url: $("#cfg-url").value.trim(), key: $("#cfg-key").value.trim() };
  if (!k.key) return status("Enter the Karakeep API key first", 4000);
  if (!(await ensureOrigin(k.url))) return status("TabKoi needs permission to reach your Karakeep server", 5000);
  const ok = await modal({ title: "Merge Chrome bookmarks into Karakeep?",
    message: "Folders in Other bookmarks → TabKoi become Karakeep lists (matched by name), missing links are added, and this computer's spaces are merged. Nothing in Karakeep is deleted, renamed or overwritten.",
    okText: "Merge" });
  if (!ok) return;
  const saved = cfg; cfg = { ...cfg, ...k, backend: "karakeep" };
  let r;
  try { r = await importFromChromeBookmarks(karakeepApi, (m) => status(m, 0)); } finally { cfg = saved; }
  status(`Merged ${r.lists} folders into Karakeep: ${r.newLists} new lists, ${r.newLinks} new links, ${r.spaces} spaces`, 6000, "success");
  await refresh();
});
// Theme radios apply instantly (live preview); Cancel doesn't revert — theme is a view preference.
document.querySelectorAll("#cfg-theme input").forEach((r) =>
  r.addEventListener("change", () => applyTheme(r.value)));
$("#cfg-cancel").onclick = () => $("#settings").close();
$("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const open = document.querySelector("#cfg-open input:checked");
  const prevBackend = cfg.backend;
  const backend = document.querySelector("#cfg-backend input:checked")?.value || "chrome";
  const next = { ...cfg, backend, url: $("#cfg-url").value.trim(), key: $("#cfg-key").value.trim(),
    aiEnabled: $("#cfg-ai").checked, llmUrl: $("#cfg-llm-url").value.trim(), llmModel: $("#cfg-llm-model").value.trim(),
    llmKey: $("#cfg-llm").value.trim(), openMode: open ? open.value : cfg.openMode, reuseTabs: $("#cfg-reuse").checked };
  if (next.aiEnabled && (!next.llmUrl || !next.llmModel)) return status("AI needs an endpoint and a model", 4000);
  // Host access is requested only for servers you configure (this click is the required user gesture).
  if (backend === "karakeep" && next.url && !(await ensureOrigin(next.url))) return status("TabKoi needs permission to reach your Karakeep server", 5000);
  if (next.aiEnabled && !(await ensureOrigin(next.llmUrl))) return status("TabKoi needs permission to reach the AI endpoint", 5000);
  cfg = next;
  await chrome.storage.local.set({ cfg });
  $("#settings").close();
  if (backend !== prevBackend) return location.reload(); // spaces/lists come from a different store
  refresh();
});

// Chrome mode: an older build could create a second TabKoi folder (account vs on-device bookmarks).
// Offer once per page load to fold the extras into one — nothing is lost, duplicates are skipped.
let dupChecked = false;
async function checkDuplicateRoots() {
  if (dupChecked || !isChrome()) return;
  dupChecked = true;
  const cands = await cbRootCandidates();
  if (cands.length < 2) return;
  const ok = await modal({
    title: `Found ${cands.length} “TabKoi” bookmark folders`,
    message: "TabKoi should use exactly one. Merge them into the one in Other bookmarks? Every folder and link is kept (duplicates skipped); the emptied extra folders are then removed.",
    okText: "Merge into one",
  });
  if (!ok) return;
  const r = await cbMergeDuplicateRoots();
  status(`Merged ${r.merged} extra folder${r.merged === 1 ? "" : "s"} (${r.links} links moved over)`, 5000, "success");
}

async function refresh() {
  $("#btn-karakeep").href = cfg.url;
  if (!ready()) { render(); return; }
  try { await checkDuplicateRoots(); } catch (e) { status("Couldn't check for duplicate TabKoi folders: " + e.message, 5000); }
  try { await loadAll(); render(); }
  catch (e) {
    $("#board").replaceChildren(el("div", "empty",
      isChrome() ? `Couldn't read Chrome bookmarks (${e.message}).`
        : `Can't reach Karakeep (${e.message}). Check that the Karakeep server is running and the API key is correct.`));
  }
}

$("#search").addEventListener("input", () => { render(); renderTabs(); });
// Enter: jump to the first matching open tab, else open the first matching bookmark.
$("#search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const first = $("#board .tile");
  if (first) first.click();
});
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return;
  if (e.key === "/" && document.activeElement !== $("#search")) { e.preventDefault(); $("#search").focus(); }
  if (e.key === "Escape") { $("#search").value = ""; render(); renderTabs(); }
});
$("#btn-refresh").onclick = refresh;
$("#btn-new-space").onclick = guard(newSpace);
$("#btn-dedupe").onclick = guard(closeDuplicates);$("#board").addEventListener("contextmenu", (e) => boardMenu(e)); // sections/tiles stop propagation with their own menus
$(".sidenav").addEventListener("contextmenu", (e) => ctxMenu(e, [{ label: "New space", icon: "plus", action: newSpace }]));
// ---------- resizable panels ----------
const PANELS = {
  nav:  { handle: "#rs-nav",  panel: ".sidenav",    cssVar: "--nav-open", key: "kb-nav-w",  def: 220, min: 160, max: 420, side: "left" },
  tabs: { handle: "#rs-tabs", panel: ".tabs-panel", cssVar: "--tabs-w",   key: "kb-tabs-w", def: 300, min: 220, max: 620, side: "right" },
};
function placeResizers() {
  for (const p of Object.values(PANELS)) {
    const r = $(p.panel).getBoundingClientRect();
    $(p.handle).style.left = (p.side === "left" ? r.right : r.left) + "px";
  }
}
for (const p of Object.values(PANELS)) {
  const h = $(p.handle);
  h.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    h.classList.add("active");
    document.documentElement.classList.add("resizing");
    const move = (ev) => {
      const w = p.side === "left" ? ev.clientX - $(p.panel).getBoundingClientRect().left : innerWidth - ev.clientX;
      const px = Math.round(Math.min(p.max, Math.max(p.min, w)));
      document.documentElement.style.setProperty(p.cssVar, px + "px");
      localStorage.setItem(p.key, String(px));
      placeResizers();
    };
    const up = () => {
      h.releasePointerCapture(e.pointerId);
      h.classList.remove("active");
      document.documentElement.classList.remove("resizing");
      h.removeEventListener("pointermove", move);
      h.removeEventListener("pointerup", up);
    };
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", up);
  });
  h.addEventListener("dblclick", () => {
    document.documentElement.style.removeProperty(p.cssVar);
    localStorage.removeItem(p.key);
    requestAnimationFrame(placeResizers);
    setTimeout(placeResizers, 220);
  });
}
addEventListener("resize", placeResizers);
$(".layout").addEventListener("transitionend", placeResizers);
requestAnimationFrame(placeResizers);

function setNavCollapsed(on) {
  document.documentElement.classList.toggle("nav-collapsed", on);
  localStorage.setItem("kb-nav-collapsed", on ? "1" : "");
  setTimeout(placeResizers, 220);
  $("#btn-nav").title = on ? "Expand sidebar ( [ )" : "Collapse sidebar ( [ )";
}
setNavCollapsed(!!localStorage.getItem("kb-nav-collapsed"));
$("#btn-nav").onclick = () => setNavCollapsed(!document.documentElement.classList.contains("nav-collapsed"));
document.addEventListener("keydown", (e) => {
  if (e.key === "[" && !document.querySelector("dialog[open]") && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))
    setNavCollapsed(!document.documentElement.classList.contains("nav-collapsed"));
});
$("#btn-settings").onclick = openSettings;
$("#btn-theme").onclick = () => applyTheme(THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length]);
$("#btn-collapse").onclick = () => {
  const view = listsInView(); const anyOpen = view.some((l) => !collapsed[l.id]);
  view.forEach((l) => (collapsed[l.id] = anyOpen));
  saveCollapsed(); render();
};
// Live tab list: every tab/window change across all windows.
for (const ev of ["onCreated", "onRemoved", "onUpdated", "onMoved", "onAttached", "onDetached", "onActivated", "onReplaced"])
  chrome.tabs[ev].addListener(scheduleTabs);
chrome.windows.onCreated.addListener(scheduleTabs);
chrome.windows.onRemoved.addListener(scheduleTabs);

// Live board: re-pull Karakeep when this tab becomes visible, and every 60s while visible
// (picks up bookmarks added from other tabs, the Karakeep site, or the tidy job). Skipped mid-interaction.
const busy = () => !!document.querySelector("dialog[open]") || !!ctxEl || document.activeElement === $("#search");
let lastPull = Date.now();
async function softRefresh() {
  if (document.hidden || busy() || !ready()) return;
  lastPull = Date.now();
  await refresh();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastPull > 5000) softRefresh(); });
setInterval(() => { if (Date.now() - lastPull >= 60000) softRefresh(); }, 15000);
chrome.storage.onChanged.addListener((ch, area) => { // spaces edited in another TabKoi tab
  if (isChrome() && area === "sync" && ch.cbSpaces) { cbLoadSpaces().then((s) => { spaces = s; render(); }); return; } // other computer / tab
  if (!isChrome() && area === "sync" && ch.spaces) { spaces = ch.spaces.newValue || []; render(); }
});

(async () => {
  await loadCfg();
  renderTabs();
  await refresh();
  if (!ready()) openSettings();
})();
