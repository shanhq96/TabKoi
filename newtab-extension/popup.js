// TabKoi toolbar popup: quick actions without opening the board.
"use strict";

const $ = (s) => document.querySelector(s);
const CONFIG_TAG = "tabkoi-config";   // must match newtab.js
const ARCHIVE_ID = "sp_archive";
const ZW = "​";
let cfg = migrateCfg(null);
const isChrome = () => cfg.backend === "chrome";
const ready = () => isChrome() || !!cfg.key;
let win, tab, lists = [];
let labelOf = {}, pathOf = (l) => l.name, userPicked = false;

// ---------- helpers ----------
const api = (method, path, body) => (isChrome() ? chromeApi(method, path, body) : karakeepApi(method, path, body));
async function karakeepApi(method, path, body) {
  const r = await fetch(cfg.url.replace(/\/$/, "") + "/api/v1" + path, {
    method, headers: { Authorization: "Bearer " + cfg.key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : {};
}
const web = (t) => /^https?:/.test(t.url || "");
// Same page = same URL ignoring a trailing slash and an in-page #anchor ("#section", "#heading-2").
// A hash ROUTE ("#/…", "#!/…", as in single-page apps) selects a different view, so it is kept.
const normUrl = (u) => { try { const x = new URL(u); if (!/^#!?\//.test(x.hash)) x.hash = ""; return x.href.replace(/\/$/, ""); } catch { return u; } };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
function say(msg, err = false) { const s = $("#p-status"); s.textContent = msg; s.hidden = false; s.classList.toggle("err", err); }
const busy = (btn, on) => { btn.disabled = on; };
const run = (btn, fn) => async () => { busy(btn, true); try { await fn(); } catch (e) { say(e.message, true); } finally { busy(btn, false); refreshCounts(); } };

async function saveTabs(listId, tabs) {
  for (const t of tabs) {
    const bm = await api("POST", "/bookmarks", { type: "link", url: t.url, ...(t.title ? { title: t.title.slice(0, 200) } : {}) });
    await api("PUT", `/lists/${listId}/bookmarks/${bm.id}`);
  }
}

// Spaces live in Karakeep (see newtab.js). Add a list to the Archive space, creating it if needed.
async function addToArchiveSpace(listId) {
  if (isChrome()) { // Chrome mode: spaces sync by folder path (store-chrome.js)
    const spaces = await cbLoadSpaces();
    let a = spaces.find((s) => s.id === ARCHIVE_ID);
    if (!a) { a = { id: ARCHIVE_ID, name: "Archive", icon: "🗄️", listIds: [], _pending: [] }; spaces.push(a); }
    if (!a.listIds.includes(listId)) a.listIds.push(listId);
    return cbSaveSpaces(spaces);
  }
  const tag = ((await api("GET", "/tags")).tags || []).find((t) => t.name === CONFIG_TAG);
  const note = tag && ((await api("GET", `/tags/${tag.id}/bookmarks?limit=10`)).bookmarks || []).find((b) => b.content?.type === "text");
  let spaces = [];
  if (note) { try { spaces = JSON.parse(note.content.text || "{}").spaces || []; } catch { spaces = []; } }
  else spaces = (await chrome.storage.sync.get("spaces")).spaces || [];
  let arch = spaces.find((s) => s.id === ARCHIVE_ID);
  if (!arch) { arch = { id: ARCHIVE_ID, name: "Archive", icon: "🗄️", listIds: [] }; spaces.push(arch); }
  if (!arch.listIds.includes(listId)) arch.listIds.push(listId);
  const text = JSON.stringify({ app: "TabKoi", v: 1, spaces }, null, 1);
  if (note) await api("PATCH", `/bookmarks/${note.id}`, { text });
  else {
    const n = await api("POST", "/bookmarks", { type: "text", text, title: "TabKoi settings — do not edit", archived: true });
    await api("POST", `/bookmarks/${n.id}/tags`, { tags: [{ tagName: CONFIG_TAG }] });
  }
  await chrome.storage.sync.set({ spaces }); // open boards re-render from this
}

// Same rule as the board: keep the copy in THIS window, then pinned, active, most recent. Never close pinned.
async function findDuplicates() {
  const all = (await chrome.tabs.query({})).filter(web);
  const groups = new Map();
  for (const t of all) { const k = normUrl(t.url); (groups.get(k) || groups.set(k, []).get(k)).push(t); }
  const rank = (t) => [t.windowId === win.id ? 1 : 0, t.pinned ? 1 : 0, t.active ? 1 : 0, t.lastAccessed || 0];
  const better = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  const close = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = g.reduce((best, t) => (better(t, best) ? t : best));
    for (const t of g) if (t.id !== keep.id && !t.pinned) close.push(t);
  }
  return close;
}
// ---------- list suggestion ----------
// 1. Already saved somewhere?  2. AI pick (if AI is on in Settings)  3. Same-domain fallback.
// The last-used list is preselected immediately; a suggestion replaces it unless you've already picked.
async function suggestList() {
  const hint = $("#p-suggest");
  const host = new URL(tab.url).hostname, key = normUrl(tab.url);
  hint.textContent = "Finding the best list…";
  const per = await Promise.all(lists.map(async (l) => {
    const bms = ((await api("GET", `/lists/${l.id}/bookmarks?limit=40`)).bookmarks || []).filter((b) => b.content?.type === "link");
    return { l, bms };
  }));
  const already = per.filter(({ bms }) => bms.some((b) => normUrl(b.content.url) === key)).map(({ l }) => l);
  const pick = (id, html) => {
    if (!userPicked && id) $("#p-list").value = id;
    hint.replaceChildren(); hint.insertAdjacentHTML("beforeend", html); // html built only from escaped strings below
  };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  if (already.length) {
    return pick(already[0].id, `<span class="already">Already saved in ${esc(already.map(pathOf).join(", "))}</span>`);
  }
  const domainHits = per.map(({ l, bms }) => ({ l, n: bms.filter((b) => { try { return new URL(b.content.url).hostname === host; } catch { return false; } }).length }))
    .filter((x) => x.n).sort((a, b) => b.n - a.n);
  if (aiOn(cfg)) {
    try {
      const catalog = per.map(({ l, bms }) => ({ id: l.id, list: pathOf(l),
        samples: bms.slice(0, 6).map((b) => `${(b.title || b.content.title || "").slice(0, 60)} (${(() => { try { return new URL(b.content.url).hostname; } catch { return ""; } })()})`) }));
      const txt = await llmChat(cfg, { max_tokens: 80, temperature: 0, messages: [
          { role: "system", content: "You file a browser tab into the best existing bookmark list. Reply with JSON only: " +
            '{"id":"<list id>","reason":"<max 8 words>"}. Choose from the given ids only.' },
          { role: "user", content: `Tab: ${tab.title}\nURL: ${tab.url}\n\nLists:\n${JSON.stringify(catalog)}` },
        ] });
      const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      if (labelOf[j.id]) return pick(j.id, `✨ AI suggests <b>${esc(labelOf[j.id])}</b>${j.reason ? " — " + esc(String(j.reason)) : ""}`);
    } catch { /* fall through to domain match */ }
  }
  if (domainHits.length) {
    const top = domainHits[0];
    return pick(top.l.id, `Suggested <b>${esc(labelOf[top.l.id])}</b> — ${top.n} other ${esc(host)} link${top.n === 1 ? "" : "s"} there`);
  }
  hint.textContent = "";
}

const stamp = () => new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// ---------- UI ----------
async function refreshCounts() {
  const wt = (await chrome.tabs.query({ windowId: win.id })).filter(web);
  $("#p-win-n").textContent = plural(wt.length, "tab") + " in this window";
  $("#p-save-win").disabled = $("#p-archive").disabled = !wt.length;
  const d = (await findDuplicates()).length;
  $("#p-dup-n").textContent = d ? `${plural(d, "duplicate")} across all windows` : "No duplicates";
  $("#p-dedupe").disabled = !d;
}

function promptInline(anchor, value, okText) { // tiny inline name editor instead of window.prompt
  return new Promise((resolve) => {
    document.querySelector(".pop-inline")?.remove();
    const row = document.createElement("div"); row.className = "pop-inline";
    const inp = document.createElement("input"); inp.className = "input input-bordered input-sm grow"; inp.value = value;
    const ok = document.createElement("button"); ok.className = "btn btn-primary btn-sm"; ok.textContent = okText;
    const no = document.createElement("button"); no.className = "btn btn-ghost btn-sm"; no.textContent = "Cancel";
    row.append(inp, ok, no); anchor.after(row); inp.focus(); inp.select();
    const done = (v) => { row.remove(); resolve(v); };
    ok.onclick = () => inp.value.trim() && done(inp.value.trim());
    no.onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim()) done(inp.value.trim()); if (e.key === "Escape") done(null); };
  });
}

// ---------- quick search (bookmarks + open tabs) ----------
// Opened via the TabKoi shortcut (default ⌘⇧K, configurable/global at chrome://extensions/shortcuts).
// Bookmarks come from a local cache for an instant first paint, refreshed from Karakeep in the background.
let index = [], openTabsAll = [], results = [], sel = 0;
const fav = (u) => `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(u)}&size=32`;
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return u; } };

async function loadIndex() {
  index = (await chrome.storage.local.get("popupIndex")).popupIndex || [];
  if (!ready()) return;
  const out = []; let cursor = null;
  do {
    const page = await api("GET", "/bookmarks?limit=100" + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
    for (const b of page.bookmarks || []) if (b.content?.type === "link")
      out.push({ id: b.id, title: b.title || b.content.title || hostOf(b.content.url), desc: (b.content.description || "").replace(ZW, ""), url: b.content.url });
    cursor = page.nextCursor;
  } while (cursor && out.length < 5000);
  index = out;
  chrome.storage.local.set({ popupIndex: out });
  if ($("#p-q").value.trim()) search(); // re-run with fresh data
}

function search() {
  const q = $("#p-q").value.trim();
  $("#p-main").hidden = !!q;
  $("#p-results").hidden = !q;
  if (!q) return;
  const tabs = openTabsAll.filter((t) => fuzzy(q, `${t.title || ""} ${t.url}`)).slice(0, 8)
    .map((t) => ({ kind: "tab", title: t.title || hostOf(t.url), sub: hostOf(t.url), url: t.url, tab: t }));
  const openKeys = new Set(openTabsAll.map((t) => normUrl(t.url)));
  const bms = index.filter((b) => !openKeys.has(normUrl(b.url)) && fuzzy(q, `${b.title} ${b.desc} ${b.url}`)).slice(0, 30)
    .map((b) => ({ kind: "bm", title: b.title, sub: b.desc || hostOf(b.url), url: b.url }));
  results = [...tabs, ...bms];
  sel = 0;
  drawResults();
}

function drawResults() {
  const ul = $("#p-results");
  ul.replaceChildren();
  if (!results.length) { const li = document.createElement("li"); li.className = "empty"; li.textContent = "No matches"; ul.append(li); return; }
  results.forEach((r, i) => {
    const li = document.createElement("li");
    if (i === sel) li.className = "sel";
    const img = document.createElement("img"); img.src = fav(r.url); img.alt = "";
    const t = document.createElement("div"); t.className = "rt";
    const b = document.createElement("b"); b.textContent = r.title;
    const s = document.createElement("small"); s.textContent = r.sub;
    t.append(b, s);
    const k = document.createElement("span"); k.className = "kind " + r.kind; k.textContent = r.kind === "tab" ? "Open tab" : "Bookmark";
    li.append(img, t, k);
    li.onmouseenter = () => { sel = i; [...ul.children].forEach((c, j) => c.classList.toggle("sel", j === i)); };
    li.onclick = (e) => activate(r, e.metaKey || e.ctrlKey);
    ul.append(li);
  });
  ul.children[sel]?.scrollIntoView({ block: "nearest" });
}

async function activate(r, background = false) {
  if (r.kind === "tab") {
    await chrome.tabs.update(r.tab.id, { active: true });
    await chrome.windows.update(r.tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: r.url, active: !background });
  }
  if (!background) window.close();
}

function initSearch() {
  const q = $("#p-q");
  q.addEventListener("input", search);
  q.addEventListener("keydown", (e) => {
    if (!results.length || $("#p-results").hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % results.length; drawResults(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + results.length) % results.length; drawResults(); }
    else if (e.key === "Enter") { e.preventDefault(); activate(results[sel], e.metaKey || e.ctrlKey); }
  });
  chrome.commands.getAll().then((cmds) => {
    const c = cmds.find((x) => x.name === "_execute_action");
    $("#p-kbd").textContent = c?.shortcut || "";
    $("#p-kbd").hidden = !c?.shortcut;
  });
  setTimeout(() => q.focus(), 0);
}

(async () => {
  cfg = migrateCfg((await chrome.storage.local.get("cfg")).cfg);
  initSearch();
  chrome.tabs.query({}).then((ts) => { openTabsAll = ts.filter(web); if ($("#p-q").value.trim()) search(); });
  loadIndex().catch(() => {});
  win = await chrome.windows.getCurrent();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  $("#p-open").onclick = async () => {
    const url = chrome.runtime.getURL("newtab.html");
    const [hit] = await chrome.tabs.query({ url });
    if (hit) { await chrome.tabs.update(hit.id, { active: true }); await chrome.windows.update(hit.windowId, { focused: true }); }
    else await chrome.tabs.create({ url });
    window.close();
  };

  $("#p-tab").textContent = tab?.title || tab?.url || "";
  if (tab && web(tab)) { const s = document.createElement("small"); s.textContent = new URL(tab.url).hostname; $("#p-tab").append(s); }

  if (!ready()) {
    $("#p-warn").hidden = false;
    $("#p-warn").textContent = "Set your Karakeep API key in the TabKoi board (⚙ Settings) first.";
    document.querySelectorAll("button:not(#p-open), select").forEach((b) => (b.disabled = true));
    return;
  }

  // list picker with parent paths
  try {
    lists = ((await api("GET", "/lists")).lists || []).filter((l) => l.type !== "smart");
    const byId = Object.fromEntries(lists.map((l) => [l.id, l]));
    const path = (l) => { const p = []; for (let x = byId[l.parentId]; x; x = byId[x.parentId]) p.unshift(x.name); return p; };
    const opts = lists.map((l) => ({ id: l.id, label: `${l.icon || "📁"}  ${[...path(l), l.name].join(" › ")}` }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const last = (await chrome.storage.local.get("popupLastList")).popupLastList;
    for (const o of opts) { const op = document.createElement("option"); op.value = o.id; op.textContent = o.label; if (o.id === last) op.selected = true; $("#p-list").append(op); }
    labelOf = Object.fromEntries(opts.map((o) => [o.id, o.label]));
    pathOf = (l) => [...path(l), l.name].join(" › ");
  } catch (e) {
    say(`Can't reach Karakeep (${e.message})`, true);
  }
  if (!tab || !web(tab)) $("#p-save-tab").disabled = true;
  // remember the choice as soon as it's made, not only on Save
  $("#p-list").addEventListener("change", () => { userPicked = true; chrome.storage.local.set({ popupLastList: $("#p-list").value }); });
  if (tab && web(tab) && lists.length) suggestList().catch(() => {});

  $("#p-save-tab").onclick = run($("#p-save-tab"), async () => {
    const id = $("#p-list").value;
    if (!id) return;
    await saveTabs(id, [tab]);
    await chrome.storage.local.set({ popupLastList: id });
    say(`Saved to ${$("#p-list").selectedOptions[0].textContent.trim()}`);
  });

  $("#p-save-win").onclick = run($("#p-save-win"), async () => {
    const tabs = (await chrome.tabs.query({ windowId: win.id })).filter(web);
    const name = await promptInline($("#p-save-win"), `Session ${stamp()}`, "Save");
    if (!name) return;
    const l = await api("POST", "/lists", { name: name.slice(0, 40), icon: "📁" });
    await saveTabs(l.id, tabs);
    say(`Saved ${plural(tabs.length, "tab")} to “${name}”`);
  });

  $("#p-archive").onclick = run($("#p-archive"), async () => {
    // One click: auto, unique name (no prompt); tabs close only after everything is saved.
    const tabs = (await chrome.tabs.query({ windowId: win.id })).filter(web);
    const name = sessionName(((await api("GET", "/lists")).lists || []).map((l) => l.name));
    say(`Archiving ${plural(tabs.length, "tab")}…`);
    const l = await api("POST", "/lists", { name, icon: "🗃️" });
    await saveTabs(l.id, tabs);
    await addToArchiveSpace(l.id);
    await chrome.tabs.remove(tabs.map((t) => t.id)); // only after everything is saved
  });

  $("#p-dedupe").onclick = run($("#p-dedupe"), async () => {
    const d = await findDuplicates();
    if (!d.length) return say("No duplicate tabs");
    await chrome.tabs.remove(d.map((t) => t.id));
    say(`Closed ${plural(d.length, "duplicate tab")}`);
  });

  refreshCounts();
})();
