import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Bookmark, List } from "./karakeep";
import { prefs } from "./karakeep";

// Server-less mode: read the TabKoi extension's lists straight from the browser's Bookmarks file
// (Other bookmarks → TabKoi; each folder is a list, "🦢 Name" carries the list emoji).

const PROFILE_DIRS: Record<string, string> = {
  "Google Chrome": "Google/Chrome",
  "Microsoft Edge": "Microsoft Edge",
  "Brave Browser": "BraveSoftware/Brave-Browser",
};
const EMOJI_RE = /^(\p{Extended_Pictographic}(?:\u{FE0F}|\u{200D}\p{Extended_Pictographic})*)\s+(.+)$/u;

type Node = { id: string; type: "url" | "folder"; name: string; url?: string; children?: Node[] };

export async function chromeBookmarks(): Promise<Bookmark[]> {
  // Signed-in Chrome keeps account-synced bookmarks in "AccountBookmarks", on-device ones in "Bookmarks".
  // Same preference as the extension: account → on-device, Other bookmarks → Bookmarks bar.
  const dir = join(homedir(), "Library/Application Support", PROFILE_DIRS[prefs().browser || "Google Chrome"] || "Google/Chrome", "Default");
  let root: Node | undefined;
  for (const f of ["AccountBookmarks", "Bookmarks"]) {
    let data: { roots: Record<string, Node> };
    try { data = JSON.parse(await readFile(join(dir, f), "utf8")); } catch { continue; }
    for (const top of [data.roots.other, data.roots.bookmark_bar].filter(Boolean)) {
      root = (top.children || []).find((n) => n.type === "folder" && n.name === "TabKoi");
      if (root) break;
    }
    if (root) break;
  }
  if (!root) return [];

  const byUrl = new Map<string, Bookmark>();
  const walk = (folder: Node, path: string[]) => {
    for (const c of folder.children || []) {
      if (c.type === "folder") {
        const m = c.name.match(EMOJI_RE);
        const name = m ? m[2] : c.name;
        const list: List = { id: c.id, name, icon: m ? m[1] : "📁", label: [...path, name].join(" › ") };
        for (const b of c.children || []) {
          if (b.type !== "url" || !b.url) continue;
          const hit = byUrl.get(b.url) || { id: b.id, title: b.name || b.url, description: "", url: b.url, lists: [] };
          hit.lists.push(list);
          byUrl.set(b.url, hit);
        }
        walk(c, [...path, name]);
      }
    }
  };
  walk(root, []);
  return [...byUrl.values()];
}
