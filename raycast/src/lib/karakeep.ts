import { getPreferenceValues } from "@raycast/api";

type Prefs = { source?: "karakeep" | "chrome"; karakeepUrl: string; apiKey: string; browser?: string };
export const isChromeSource = () => prefs().source === "chrome";
export const prefs = () => getPreferenceValues<Prefs>();

const ZW = "​"; // TabKoi's "already tidied" marker at the end of descriptions

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const { karakeepUrl, apiKey } = prefs();
  const r = await fetch(karakeepUrl.replace(/\/$/, "") + "/api/v1" + path, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : {}) as T;
}

type RawList = { id: string; name: string; icon?: string; parentId?: string | null; type?: string };
type RawBookmark = {
  id: string;
  title?: string | null;
  content: { type: string; url?: string; title?: string | null; description?: string | null };
};
type Page = { bookmarks: RawBookmark[]; nextCursor?: string | null };

export type List = { id: string; name: string; icon: string; label: string };
export type Bookmark = { id: string; title: string; description: string; url: string; lists: List[] };

async function allPages(path: string, cap = 5000): Promise<RawBookmark[]> {
  const out: RawBookmark[] = [];
  let cursor: string | null | undefined = null;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page: Page = await api<Page>("GET", `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...(page.bookmarks || []));
    cursor = page.nextCursor;
  } while (cursor && out.length < cap);
  return out;
}

export async function fetchLists(): Promise<List[]> {
  const raw = (await api<{ lists: RawList[] }>("GET", "/lists")).lists || [];
  const byId = Object.fromEntries(raw.map((l) => [l.id, l]));
  const pathOf = (l: RawList) => {
    const p: string[] = [];
    for (let x = l.parentId ? byId[l.parentId] : undefined; x; x = x.parentId ? byId[x.parentId] : undefined) p.unshift(x.name);
    return [...p, l.name].join(" › ");
  };
  return raw
    .filter((l) => l.type !== "smart")
    .map((l) => ({ id: l.id, name: l.name, icon: l.icon || "📁", label: pathOf(l) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** All link bookmarks, each annotated with the lists it belongs to. */
export async function fetchBookmarks(): Promise<Bookmark[]> {
  const lists = await fetchLists();
  const [all, perList] = await Promise.all([
    allPages("/bookmarks"),
    Promise.all(lists.map(async (l) => ({ l, ids: (await allPages(`/lists/${l.id}/bookmarks`)).map((b) => b.id) }))),
  ]);
  const listsOf = new Map<string, List[]>();
  for (const { l, ids } of perList) for (const id of ids) listsOf.set(id, [...(listsOf.get(id) || []), l]);
  return all
    .filter((b) => b.content?.type === "link" && b.content.url)
    .map((b) => ({
      id: b.id,
      title: b.title || b.content.title || b.content.url || "",
      description: (b.content.description || "").replace(ZW, "").trim(),
      url: b.content.url as string,
      lists: listsOf.get(b.id) || [],
    }));
}

export async function saveToList(listId: string, url: string, title?: string): Promise<{ alreadyExists: boolean }> {
  const bm = await api<{ id: string; alreadyExists?: boolean }>("POST", "/bookmarks", {
    type: "link",
    url,
    ...(title ? { title: title.slice(0, 200) } : {}),
  });
  await api("PUT", `/lists/${listId}/bookmarks/${bm.id}`);
  return { alreadyExists: !!bm.alreadyExists };
}

export const karakeepPreviewUrl = (id: string) => `${prefs().karakeepUrl.replace(/\/$/, "")}/dashboard/preview/${id}`;
