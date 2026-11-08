import { environment } from "@raycast/api";
import { execFile } from "node:child_process";
import { copyFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { prefs } from "./karakeep";

// Raycast's getFavicon() asks a public favicon service, which knows nothing about private hosts (intranet, localhost).
// Chrome already has every site you've visited cached locally, so read favicons from its Favicons DB instead.

const run = promisify(execFile);
const PROFILE_DIRS: Record<string, string> = {
  "Google Chrome": "Google/Chrome",
  "Microsoft Edge": "Microsoft Edge",
  "Brave Browser": "BraveSoftware/Brave-Browser",
};
// Key by host INCLUDING port: localhost:5476 and localhost:3128 are different apps with different icons.
export const iconKey = (u: string) => { try { return new URL(u).host; } catch { return ""; } };
const fileFor = (dir: string, key: string) => join(dir, `${key.replace(/[^a-zA-Z0-9.-]/g, "_")}.png`);

/** host[:port] -> local PNG path, for the given keys (only those Chrome has an icon for). */
export async function localFavicons(keys: string[]): Promise<Record<string, string>> {
  const want = [...new Set(keys.filter(Boolean))];
  if (!want.length) return {};
  const dir = join(environment.supportPath, "favicons-v2");
  const db = join(environment.supportPath, "Favicons.db");
  const src = join(homedir(), "Library/Application Support", PROFILE_DIRS[prefs().browser || "Google Chrome"] || "Google/Chrome", "Default/Favicons");

  // The live DB is locked while the browser runs: query a copy, refreshed at most every 30 minutes.
  // Each refresh also drops the extracted PNGs so changed site icons are picked up.
  const fresh = await stat(db).then((s) => Date.now() - s.mtimeMs < 30 * 60e3, () => false);
  if (!fresh) {
    await copyFile(src, db);
    await rm(dir, { recursive: true, force: true });
  }
  await mkdir(dir, { recursive: true });

  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const k of want) {
    const p = fileFor(dir, k);
    const ok = await stat(p).then(() => true, () => false);
    if (ok) out[k] = p; else missing.push(k);
  }
  if (!missing.length) return out;

  // Per wanted host[:port], let SQLite return only the single most recently updated icon id.
  // Filtering MUST happen in SQL: icon_mapping holds tens of thousands of (often token-laden) URLs,
  // and pulling them all into the command's JS heap blew Raycast's 100 MB limit.
  const safe = missing.filter((k) => /^[A-Za-z0-9.:-]+$/.test(k)); // hostnames only → no SQL injection
  const iconOf = new Map<string, string>();
  for (let i = 0; i < safe.length; i += 40) { // small batches keep each statement short
    const sql = safe.slice(i, i + 40).map((k) =>
      `select * from (select '${k}', m.icon_id from icon_mapping m join favicon_bitmaps b on b.icon_id = m.icon_id ` +
      `where m.page_url like 'https://${k}/%' or m.page_url like 'http://${k}/%' ` +
      `order by b.last_updated desc limit 1)`).join(" union all ") + ";";
    const { stdout } = await run("/usr/bin/sqlite3", ["-readonly", "-separator", "\t", db, sql], { maxBuffer: 1024 * 1024 });
    for (const line of stdout.split("\n")) {
      const [k, id] = line.split("\t");
      if (k && id) iconOf.set(k, id);
    }
  }
  const ids = [...new Set(iconOf.values())].filter((x) => /^\d+$/.test(x));
  if (!ids.length) return out;

  // largest bitmap <= 32px for each icon id, as hex
  const { stdout: bits } = await run("/usr/bin/sqlite3", ["-readonly", "-separator", "\t", db,
    `select icon_id, hex(image_data) from favicon_bitmaps b where icon_id in (${ids.join(",")}) ` +
    `and width = (select max(width) from favicon_bitmaps c where c.icon_id = b.icon_id and c.width <= 32);`],
    { maxBuffer: 64 * 1024 * 1024 });
  const png = new Map<string, Buffer>();
  for (const line of bits.split("\n")) {
    const [id, hex] = line.split("\t");
    if (id && hex) png.set(id, Buffer.from(hex, "hex"));
  }
  for (const [h, id] of iconOf) {
    const data = png.get(id);
    if (!data) continue;
    const p = fileFor(dir, h);
    await writeFile(p, data);
    out[h] = p;
  }
  return out;
}
