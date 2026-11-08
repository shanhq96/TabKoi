#!/usr/bin/env python3
"""Import Toby JSON exports into Karakeep: each Toby collection -> a Karakeep list.

Usage:
  python3 -I import-toby.py [--parent "Space name"] export1.json [export2.json ...]

API key is read from .api_key next to this script (create in Karakeep: Settings -> API Keys).
Idempotent: reuses lists with the same name/parent; Karakeep dedupes bookmarks by URL.
"""
import json, sys, urllib.request, urllib.error
from pathlib import Path

BASE = "http://127.0.0.1:38917/api/v1"
KEY = (Path(__file__).resolve().parent / ".api_key").read_text().strip()


def api(method, path, body=None):
    req = urllib.request.Request(
        BASE + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path} -> HTTP {e.code}: {e.read()[:300].decode(errors='replace')}")


def get_or_create_list(name, parent_id=None):
    for l in api("GET", "/lists")["lists"]:
        if l["name"] == name and l.get("parentId") == parent_id:
            return l["id"], False
    body = {"name": name[:40], "icon": "📁"}
    if parent_id:
        body["parentId"] = parent_id
    return api("POST", "/lists", body)["id"], True


def main(argv):
    parent_name = None
    if argv[:1] == ["--parent"]:
        parent_name, argv = argv[1], argv[2:]
    if not argv:
        raise SystemExit(__doc__)
    parent_id = get_or_create_list(parent_name)[0] if parent_name else None

    total = new = 0
    for f in argv:
        data = json.loads(Path(f).read_text())
        for coll in data.get("lists", []):
            list_id, created = get_or_create_list(coll["title"] or "Untitled", parent_id)
            print(f"[{'new' if created else 'existing'}] list '{coll['title']}' ({len(coll['cards'])} cards)")
            for c in coll["cards"]:
                url = c.get("url")
                if not url:
                    continue
                title = (c.get("customTitle") or c.get("title") or "").strip() or None
                bm = api("POST", "/bookmarks", {"type": "link", "url": url, **({"title": title} if title else {})})
                api("PUT", f"/lists/{list_id}/bookmarks/{bm['id']}")
                total += 1
                new += 0 if bm.get("alreadyExists") else 1
    print(f"done: {total} cards processed, {new} new bookmarks")


if __name__ == "__main__":
    main(sys.argv[1:])
