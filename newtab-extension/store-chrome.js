// "Chrome bookmarks" backend: answers the subset of the Karakeep REST API that TabKoi uses,
// backed by chrome.bookmarks — no server needed. Loaded before newtab.js / popup.js; their api()
// delegates here when cfg.backend === "chrome".
//
// Mapping
//   list      = a folder under "Other bookmarks/TabKoi" (nested folders = parent lists);
//               the list emoji is the folder title's first token ("🚀 Projects")
//   bookmark  = a bookmark node inside a list folder; the same URL in two lists = two nodes
//   description = chrome.storage.local, keyed by URL (Chrome bookmarks have no description field)
// Deleting a list never destroys links: its bookmarks move to "Other bookmarks/TabKoi (removed lists)".
"use strict";

const CB_ROOT_TITLE = "TabKoi";
const CB_TRASH_TITLE = "TabKoi (removed lists)";
// Same page = same URL ignoring a trailing slash and an in-page #anchor ("#section", "#heading-2").
// A hash ROUTE ("#/…", "#!/…", as in single-page apps) selects a different view, so it is kept.
const cbNorm = (u) => { try { const x = new URL(u); if (!/^#!?\//.test(x.hash)) x.hash = ""; return x.href.replace(/\/$/, ""); } catch { return u; } };
const EMOJI_RE = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s+(.+)$/u;
const splitTitle = (t) => { const m = (t || "").match(EMOJI_RE); return m ? { icon: m[1], name: m[2] } : { icon: "📁", name: t || "Untitled" }; };
const joinTitle = (icon, name) => `${icon || "📁"} ${name}`;

let cbPending = new Map(); // fake ids from POST /bookmarks until the link is put into a list

// With account-synced bookmarks Chrome exposes TWO "Bookmarks bar" and TWO "Other bookmarks" top-level folders
// (on-device + account), and their ids are not fixed. Rank them instead of guessing by id:
// prefer the "other" folder (folderType, Chrome 134+; title as fallback) that syncs to your account.
const cbTopScore = (t) =>
  (t.folderType === "other" || /^other bookmarks$/i.test(t.title || "") ? 4 : 0) + (t.syncing ? 2 : 0) + (t.id === "2" ? 1 : 0);
async function cbTops() {
  const [tree] = await chrome.bookmarks.getTree();
  return (tree.children || []).filter((t) => !t.url && t.folderType !== "managed");
}
async function cbOtherBookmarks() {
  return (await cbTops()).sort((a, b) => cbTopScore(b) - cbTopScore(a))[0];
}
/** Every top-level "TabKoi" folder, best location first (normally exactly one). */
async function cbRootCandidates() {
  const out = [];
  for (const t of await cbTops())
    for (const c of await chrome.bookmarks.getChildren(t.id))
      if (!c.url && c.title === CB_ROOT_TITLE) out.push({ node: c, score: cbTopScore(t) });
  return out.sort((a, b) => b.score - a.score || Number(a.node.dateAdded || 0) - Number(b.node.dateAdded || 0));
}
async function cbFolder(title) {
  if (title === CB_ROOT_TITLE) { const c = await cbRootCandidates(); if (c.length) return c[0].node; }
  const other = await cbOtherBookmarks();
  const kids = await chrome.bookmarks.getChildren(other.id);
  return kids.find((n) => !n.url && n.title === title) || chrome.bookmarks.create({ parentId: other.id, title });
}
const cbRoot = () => cbFolder(CB_ROOT_TITLE);

/** Fold any extra TabKoi folders into the primary one (folders by title, links by URL), then remove the extras. */
async function cbMergeDuplicateRoots() {
  const cands = await cbRootCandidates();
  if (cands.length < 2) return { merged: 0, links: 0 };
  const primary = cands[0].node;
  let links = 0;
  const mergeInto = async (srcId, dstId) => {
    const dstKids = await chrome.bookmarks.getChildren(dstId);
    for (const s of await chrome.bookmarks.getChildren(srcId)) {
      if (s.url) {
        if (!dstKids.some((d) => d.url && cbNorm(d.url) === cbNorm(s.url))) {
          await chrome.bookmarks.create({ parentId: dstId, title: s.title, url: s.url }); links++;
        }
      } else {
        const d = dstKids.find((x) => !x.url && x.title === s.title) || (await chrome.bookmarks.create({ parentId: dstId, title: s.title }));
        await mergeInto(s.id, d.id);
      }
    }
  };
  for (const { node } of cands.slice(1)) { await mergeInto(node.id, primary.id); await chrome.bookmarks.removeTree(node.id); }
  return { merged: cands.length - 1, links };
}

async function cbAllFolders() { // every folder under the root, depth-first, with parentId relative to the root
  const root = await cbRoot();
  const [sub] = await chrome.bookmarks.getSubTree(root.id);
  const out = [];
  const walk = (node, parentId) => {
    for (const c of node.children || []) {
      if (c.url) continue;
      out.push({ node: c, parentId });
      walk(c, c.id);
    }
  };
  walk(sub, null);
  return { root, folders: out, sub };
}
// ---- Spaces in Chrome mode, synced through Chrome Sync ----
// Bookmark folder ids differ on every computer, so spaces are stored by folder PATH under the TabKoi root
// (e.g. "💼 BAS/📊 Docs") in chrome.storage.sync and resolved to local ids on load. Paths that don't exist
// here yet (bookmarks still syncing) are kept and retried, never dropped.
const CB_SPACES_KEY = "cbSpaces";
async function cbPathIndex() {
  const { folders } = await cbAllFolders();
  const byId = Object.fromEntries(folders.map((f) => [f.node.id, f]));
  const pathOf = (id) => { const p = []; for (let f = byId[id]; f; f = byId[f.parentId]) p.unshift(f.node.title); return p.join("/"); };
  // Several folders can share a path (e.g. same-named sessions archived within one minute): keep them ALL.
  const idToPath = {}, pathToIds = {};
  for (const f of folders) { const p = pathOf(f.node.id); idToPath[f.node.id] = p; (pathToIds[p] = pathToIds[p] || []).push(f.node.id); }
  return { idToPath, pathToIds };
}
/** Spaces with listIds resolved for this computer; unresolved paths ride along in `_pending`. */
async function cbLoadSpaces() {
  let stored = (await chrome.storage.sync.get(CB_SPACES_KEY))[CB_SPACES_KEY];
  const { idToPath, pathToIds } = await cbPathIndex();
  if (!stored) { // first run of this version: migrate the old per-computer spaces (folder ids) once
    const old = (await chrome.storage.local.get("spaces")).spaces || [];
    stored = old.map((s) => ({ id: s.id, name: s.name, icon: s.icon, paths: (s.listIds || []).map((i) => idToPath[i]).filter(Boolean) }));
    if (stored.length) await chrome.storage.sync.set({ [CB_SPACES_KEY]: stored });
  }
  return stored.map((s) => {
    const listIds = [], pending = [];
    for (const p of s.paths || []) { if (pathToIds[p]) listIds.push(...pathToIds[p]); else pending.push(p); }
    return { id: s.id, name: s.name, icon: s.icon, listIds: [...new Set(listIds)], _pending: pending };
  });
}
async function cbSaveSpaces(list) {
  const { idToPath } = await cbPathIndex();
  const stored = list.map((s) => ({ id: s.id, name: s.name, icon: s.icon,
    paths: [...new Set([...(s.listIds || []).map((i) => idToPath[i]).filter(Boolean), ...(s._pending || [])])] }));
  await chrome.storage.sync.set({ [CB_SPACES_KEY]: stored });
}

// ---- Descriptions through Chrome Sync (manual push/pull) ----
// chrome.storage.sync allows ~8 KB per item and ~100 KB total, so the URL→description map is split into chunks.
const CB_DESC_CHUNK = 7000;
async function cbPushDescs() {
  const json = JSON.stringify(await cbDescs());
  const chunks = [];
  for (let i = 0; i < json.length; i += CB_DESC_CHUNK) chunks.push(json.slice(i, i + CB_DESC_CHUNK));
  if (json.length > 90000) throw new Error("Too many descriptions for Chrome Sync — use Export to file instead");
  const old = (await chrome.storage.sync.get("cbDescN")).cbDescN || 0;
  const data = { cbDescN: chunks.length };
  chunks.forEach((c, i) => (data["cbDesc_" + i] = c));
  await chrome.storage.sync.set(data);
  const stale = []; for (let i = chunks.length; i < old; i++) stale.push("cbDesc_" + i);
  if (stale.length) await chrome.storage.sync.remove(stale);
  return Object.keys(JSON.parse(json)).length;
}
/** Merge synced descriptions into this browser (synced wins for the same URL). */
async function cbPullDescs() {
  const n = (await chrome.storage.sync.get("cbDescN")).cbDescN || 0;
  if (!n) return 0;
  const keys = Array.from({ length: n }, (_, i) => "cbDesc_" + i);
  const got = await chrome.storage.sync.get(keys);
  const remote = JSON.parse(keys.map((k) => got[k] || "").join("") || "{}");
  await chrome.storage.local.set({ cbDesc: { ...(await cbDescs()), ...remote } });
  return Object.keys(remote).length;
}

function cbLinks(sub) { // every bookmark node under the root
  const out = [];
  const walk = (n) => { for (const c of n.children || []) { if (c.url) out.push(c); else walk(c); } };
  walk(sub);
  return out;
}
async function cbDescs() { return (await chrome.storage.local.get("cbDesc")).cbDesc || {}; }
async function cbBookmarkJson(n, descs) {
  descs = descs || (await cbDescs());
  return { id: n.id, title: n.title, content: { type: "link", url: n.url, title: n.title, description: descs[cbNorm(n.url)] || "" } };
}

// Safety fence: every id we read or change must live inside Other bookmarks → TabKoi.
// Bookmarks anywhere else are never touched, whatever id a caller passes.
async function cbAssertInside(id) {
  const root = await cbRoot();
  for (let cur = id, hops = 0; cur && hops < 64; hops++) {
    if (cur === root.id) return;
    const [n] = await chrome.bookmarks.get(cur);
    cur = n.parentId;
  }
  throw new Error("Refusing to touch a bookmark outside the TabKoi folder");
}

async function chromeApi(method, rawPath, body) {
  const path = rawPath.split("?")[0];
  const seg = path.split("/").filter(Boolean); // e.g. ["lists", "<id>", "bookmarks", "<bid>"]
  const descs = await cbDescs();
  // fence: ids in the path (and a target parent) must be inside the TabKoi folder; fake "pending:" ids are local
  for (const id of [seg[1], seg[3], body && body.parentId]) if (id && !String(id).startsWith("pending:")) await cbAssertInside(id);

  // ---- lists ----
  if (seg[0] === "lists" && seg.length === 1 && method === "GET") {
    const { folders } = await cbAllFolders();
    return { lists: folders.map(({ node, parentId }) => ({ id: node.id, ...splitTitle(node.title), parentId, type: "manual" })) };
  }
  if (seg[0] === "lists" && seg.length === 1 && method === "POST") {
    const root = await cbRoot();
    const n = await chrome.bookmarks.create({ parentId: body.parentId || root.id, title: joinTitle(body.icon, body.name) });
    return { id: n.id, name: body.name, icon: body.icon || "📁" };
  }
  if (seg[0] === "lists" && seg.length === 2 && method === "PATCH") {
    const [n] = await chrome.bookmarks.get(seg[1]);
    const cur = splitTitle(n.title);
    const oldPath = (await cbPathIndex()).idToPath[n.id];
    if (body.name !== undefined || body.icon !== undefined)
      await chrome.bookmarks.update(n.id, { title: joinTitle(body.icon ?? cur.icon, body.name ?? cur.name) });
    if (body.parentId !== undefined) await chrome.bookmarks.move(n.id, { parentId: body.parentId || (await cbRoot()).id });
    // spaces are stored by path: rewrite this folder's path (and its sub-lists') so they stay in their spaces
    const newPath = (await cbPathIndex()).idToPath[n.id];
    if (oldPath && newPath && oldPath !== newPath) {
      const stored = (await chrome.storage.sync.get(CB_SPACES_KEY))[CB_SPACES_KEY] || [];
      const moved = (p) => (p === oldPath ? newPath : p.startsWith(oldPath + "/") ? newPath + p.slice(oldPath.length) : p);
      for (const s of stored) s.paths = [...new Set((s.paths || []).map(moved))];
      await chrome.storage.sync.set({ [CB_SPACES_KEY]: stored });
    }
    return {};
  }
  if (seg[0] === "lists" && seg.length === 2 && method === "DELETE") {
    const trash = await cbFolder(CB_TRASH_TITLE);
    const [sub] = await chrome.bookmarks.getSubTree(seg[1]);
    for (const l of cbLinks(sub)) await chrome.bookmarks.move(l.id, { parentId: trash.id }); // keep the links
    await chrome.bookmarks.removeTree(seg[1]);
    return {};
  }
  if (seg[0] === "lists" && seg[2] === "bookmarks" && seg.length === 3 && method === "GET") {
    const kids = await chrome.bookmarks.getChildren(seg[1]);
    return { bookmarks: await Promise.all(kids.filter((n) => n.url).map((n) => cbBookmarkJson(n, descs))), nextCursor: null };
  }
  if (seg[0] === "lists" && seg[2] === "bookmarks" && seg.length === 4 && method === "PUT") {
    const listId = seg[1], bid = seg[3];
    let src = cbPending.get(bid);
    if (!src) { const [n] = await chrome.bookmarks.get(bid); src = { url: n.url, title: n.title }; }
    const kids = await chrome.bookmarks.getChildren(listId);
    const have = kids.find((k) => k.url && cbNorm(k.url) === cbNorm(src.url));
    const node = have || (await chrome.bookmarks.create({ parentId: listId, url: src.url, title: src.title || src.url }));
    if (cbPending.has(bid)) cbPending.set(bid, { ...src, nodeId: node.id });
    return {};
  }
  if (seg[0] === "lists" && seg[2] === "bookmarks" && seg.length === 4 && method === "DELETE") {
    await chrome.bookmarks.remove(seg[3]); // the node IS the list membership
    return {};
  }

  // ---- bookmarks ----
  if (seg[0] === "bookmarks" && seg.length === 1 && method === "GET") {
    const { sub } = await cbAllFolders();
    const seen = new Set(), out = [];
    for (const n of cbLinks(sub)) { const k = cbNorm(n.url); if (!seen.has(k)) { seen.add(k); out.push(await cbBookmarkJson(n, descs)); } }
    return { bookmarks: out, nextCursor: null };
  }
  if (seg[0] === "bookmarks" && seg.length === 1 && method === "POST") {
    if (body.type !== "link") throw new Error("Only links are supported in Chrome bookmarks mode");
    const { sub } = await cbAllFolders();
    const exists = cbLinks(sub).some((n) => cbNorm(n.url) === cbNorm(body.url));
    const id = "pending:" + Math.random().toString(36).slice(2);
    cbPending.set(id, { url: body.url, title: body.title || "" });
    return { id, alreadyExists: exists };
  }
  if (seg[0] === "bookmarks" && seg.length === 2 && method === "PATCH") {
    const pend = cbPending.get(seg[1]);
    const url = pend ? pend.url : (await chrome.bookmarks.get(seg[1]))[0].url;
    if (body.title !== undefined) {
      const { sub } = await cbAllFolders();
      for (const n of cbLinks(sub)) if (cbNorm(n.url) === cbNorm(url)) await chrome.bookmarks.update(n.id, { title: body.title });
    }
    if (body.description !== undefined) {
      const d = await cbDescs();
      if (body.description) d[cbNorm(url)] = body.description; else delete d[cbNorm(url)];
      await chrome.storage.local.set({ cbDesc: d });
    }
    return {};
  }
  if (seg[0] === "bookmarks" && seg.length === 2 && method === "DELETE") { // everywhere
    const [n] = await chrome.bookmarks.get(seg[1]);
    const { sub } = await cbAllFolders();
    for (const x of cbLinks(sub)) if (cbNorm(x.url) === cbNorm(n.url)) await chrome.bookmarks.remove(x.id);
    return {};
  }

  // ---- no server-side config note in this mode (spaces live in chrome.storage) ----
  if (seg[0] === "tags" && method === "GET") return { tags: [] };

  throw new Error(`Not available in Chrome bookmarks mode: ${method} ${path}`);
}

// One-shot migration: copy every Karakeep list (with parents) and its links into the Chrome TabKoi folder.
async function exportToChromeBookmarks(karakeepApi, onProgress = () => {}) {
  const root = await cbRoot();
  const lists = ((await karakeepApi("GET", "/lists")).lists || []).filter((l) => l.type !== "smart");
  const byId = Object.fromEntries(lists.map((l) => [l.id, l]));
  const depth = (l) => { let d = 0; for (let p = byId[l.parentId]; p; p = byId[p.parentId]) d++; return d; };
  lists.sort((a, b) => depth(a) - depth(b)); // parents first
  const folderOf = {};
  let links = 0;
  for (const [i, l] of lists.entries()) {
    onProgress(`Copying list ${i + 1}/${lists.length}: ${l.name}`);
    const parentId = (l.parentId && folderOf[l.parentId]) || root.id;
    const kids = await chrome.bookmarks.getChildren(parentId);
    const title = joinTitle(l.icon, l.name);
    const f = kids.find((k) => !k.url && k.title === title) || (await chrome.bookmarks.create({ parentId, title }));
    folderOf[l.id] = f.id;
    let cursor = null; const have = new Set((await chrome.bookmarks.getChildren(f.id)).filter((k) => k.url).map((k) => cbNorm(k.url)));
    const d = await cbDescs();
    do {
      const page = await karakeepApi("GET", `/lists/${l.id}/bookmarks?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
      for (const b of page.bookmarks || []) {
        if (b.content?.type !== "link" || have.has(cbNorm(b.content.url))) continue;
        await chrome.bookmarks.create({ parentId: f.id, url: b.content.url, title: b.title || b.content.title || b.content.url });
        const desc = (b.content.description || "").replace("​", "").trim();
        if (desc) d[cbNorm(b.content.url)] = desc;
        have.add(cbNorm(b.content.url)); links++;
      }
      cursor = page.nextCursor;
    } while (cursor);
    await chrome.storage.local.set({ cbDesc: d });
  }

  // Spaces: read them from Karakeep's config note, translate Karakeep list ids → bookmark folder ids,
  // and merge into Chrome mode's local spaces (same space ids, so re-running just refreshes membership).
  onProgress("Copying spaces…");
  let kSpaces = [];
  try {
    const tag = ((await karakeepApi("GET", "/tags")).tags || []).find((t) => t.name === "tabkoi-config");
    const note = tag && ((await karakeepApi("GET", `/tags/${tag.id}/bookmarks?limit=10`)).bookmarks || [])
      .find((b) => b.content && b.content.type === "text");
    if (note) kSpaces = JSON.parse(note.content.text || "{}").spaces || [];
  } catch { /* no config note: nothing to copy */ }
  const local = await cbLoadSpaces();
  for (const ks of kSpaces) {
    const ids = (ks.listIds || []).map((id) => folderOf[id]).filter(Boolean);
    const cur = local.find((s) => s.id === ks.id);
    if (cur) cur.listIds = [...new Set([...cur.listIds, ...ids])];
    else local.push({ id: ks.id, name: ks.name, icon: ks.icon, listIds: ids, _pending: [] });
  }
  await cbSaveSpaces(local);
  return { lists: lists.length, links, spaces: kSpaces.length };
}

// Reverse, MERGE only: bring the Chrome TabKoi folder into Karakeep. Never deletes, renames or overwrites:
//   folder  → Karakeep list with the same name under the same parent (created if missing)
//   link    → added to that list if it isn't there (Karakeep de-duplicates the bookmark itself)
//   description → copied only where the Karakeep bookmark has none
//   spaces  → Chrome-mode spaces merged into Karakeep's spaces (membership unioned, new spaces added)
async function importFromChromeBookmarks(karakeepApi, onProgress = () => {}) {
  const { folders } = await cbAllFolders(); // depth-first: parents before children
  const descs = await cbDescs();
  const kLists = ((await karakeepApi("GET", "/lists")).lists || []).filter((l) => l.type !== "smart");
  const listOf = {}; // chrome folder id -> karakeep list id
  let newLists = 0, newLinks = 0;
  for (const [i, { node, parentId }] of folders.entries()) {
    const { icon, name } = splitTitle(node.title);
    onProgress(`Merging list ${i + 1}/${folders.length}: ${name}`);
    const kParent = parentId ? listOf[parentId] || null : null;
    let kl = kLists.find((l) => l.name === name && (l.parentId || null) === kParent);
    if (!kl) {
      kl = await karakeepApi("POST", "/lists", { name: name.slice(0, 40), icon, ...(kParent ? { parentId: kParent } : {}) });
      kl = { ...kl, name, parentId: kParent };
      kLists.push(kl); newLists++;
    }
    listOf[node.id] = kl.id;
    const have = new Set();
    let cursor = null;
    do {
      const page = await karakeepApi("GET", `/lists/${kl.id}/bookmarks?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
      for (const b of page.bookmarks || []) if (b.content?.url) have.add(cbNorm(b.content.url));
      cursor = page.nextCursor;
    } while (cursor);
    for (const n of (await chrome.bookmarks.getChildren(node.id)).filter((x) => x.url)) {
      if (have.has(cbNorm(n.url))) continue;
      const bm = await karakeepApi("POST", "/bookmarks", { type: "link", url: n.url, ...(n.title ? { title: n.title.slice(0, 200) } : {}) });
      await karakeepApi("PUT", `/lists/${kl.id}/bookmarks/${bm.id}`);
      const d = descs[cbNorm(n.url)];
      if (d && (!bm.alreadyExists || !(bm.content?.description))) await karakeepApi("PATCH", `/bookmarks/${bm.id}`, { description: d + "​" });
      have.add(cbNorm(n.url)); newLinks++;
    }
  }

  onProgress("Merging spaces…");
  const local = await cbLoadSpaces();
  const tag = ((await karakeepApi("GET", "/tags")).tags || []).find((t) => t.name === "tabkoi-config");
  const note = tag && ((await karakeepApi("GET", `/tags/${tag.id}/bookmarks?limit=10`)).bookmarks || [])
    .find((b) => b.content && b.content.type === "text");
  let kSpaces = [];
  if (note) { try { kSpaces = JSON.parse(note.content.text || "{}").spaces || []; } catch { kSpaces = []; } }
  for (const ls of local) {
    const ids = (ls.listIds || []).map((id) => listOf[id]).filter(Boolean);
    const cur = kSpaces.find((s) => s.id === ls.id);
    if (cur) cur.listIds = [...new Set([...(cur.listIds || []), ...ids])];
    else kSpaces.push({ ...ls, listIds: ids });
  }
  const text = JSON.stringify({ app: "TabKoi", v: 1, spaces: kSpaces }, null, 1);
  if (note) await karakeepApi("PATCH", `/bookmarks/${note.id}`, { text });
  else if (kSpaces.length) {
    const n = await karakeepApi("POST", "/bookmarks", { type: "text", text, title: "TabKoi settings — do not edit", archived: true });
    await karakeepApi("POST", `/bookmarks/${n.id}/tags`, { tags: [{ tagName: "tabkoi-config" }] });
  }
  return { lists: folders.length, newLists, newLinks, spaces: local.length };
}

// Auto name for an archived window: "Session Dec 7, 5:03:12 PM", made unique among existing list names.
function sessionName(existingNames, suffix = "") {
  const stamp = new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
  const base = `Session ${stamp}${suffix}`.slice(0, 36);
  const taken = new Set(existingNames);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} (${n})`;
  return name;
}
