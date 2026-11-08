import { runAppleScript } from "@raycast/utils";
import { prefs } from "./karakeep";

export type Tab = { windowId: number; windowIndex: number; tabIndex: number; title: string; url: string; active: boolean };

const browser = () => (prefs().browser || "Google Chrome").replace(/"/g, "");
const US = "ASCII character 31"; // field separator (never appears in titles/URLs)
const RS = "ASCII character 30"; // row separator

/** Every tab in every window of the configured Chromium browser (needs macOS Automation permission once). */
export async function listTabs(): Promise<Tab[]> {
  const script = `
    if application "${browser()}" is not running then return ""
    set out to ""
    tell application "${browser()}"
      set wi to 0
      repeat with w in windows
        set wi to wi + 1
        set act to active tab index of w
        set ti to 0
        repeat with t in tabs of w
          set ti to ti + 1
          set out to out & (id of w) & (${US}) & wi & (${US}) & ti & (${US}) & (ti = act) & (${US}) & (title of t) & (${US}) & (URL of t) & (${RS})
        end repeat
      end repeat
    end tell
    return out`;
  const raw = await runAppleScript(script, { timeout: 8000 });
  return raw
    .split(String.fromCharCode(30))
    .filter(Boolean)
    .map((row) => {
      const [wid, wi, ti, act, title, url] = row.split(String.fromCharCode(31));
      return { windowId: Number(wid), windowIndex: Number(wi), tabIndex: Number(ti), active: act === "true", title, url };
    })
    .filter((t) => /^https?:/i.test(t.url));
}

export async function switchToTab(t: Tab): Promise<void> {
  await runAppleScript(`
    tell application "${browser()}"
      set w to (first window whose id is ${t.windowId})
      set active tab index of w to ${t.tabIndex}
      set index of w to 1
      activate
    end tell`);
}

export async function closeTab(t: Tab): Promise<void> {
  await runAppleScript(`
    tell application "${browser()}"
      close tab ${t.tabIndex} of (first window whose id is ${t.windowId})
    end tell`);
}

export async function openInBrowser(url: string): Promise<void> {
  const safe = url.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  await runAppleScript(`
    tell application "${browser()}"
      if (count of windows) is 0 then make new window
      tell front window to make new tab with properties {URL:"${safe}"}
      activate
    end tell`);
}

export async function activeTab(): Promise<{ title: string; url: string } | null> {
  const raw = await runAppleScript(`
    if application "${browser()}" is not running then return ""
    tell application "${browser()}"
      if (count of windows) is 0 then return ""
      set t to active tab of front window
      return (title of t) & (${US}) & (URL of t)
    end tell`);
  if (!raw) return null;
  const [title, url] = raw.split(String.fromCharCode(31));
  return /^https?:/i.test(url) ? { title, url } : null;
}
