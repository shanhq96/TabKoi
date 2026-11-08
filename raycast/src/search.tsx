import { Action, ActionPanel, Icon, Image, List, Toast, closeMainWindow, showToast } from "@raycast/api";
import { getFavicon, useCachedPromise } from "@raycast/utils";
import { useMemo, useState } from "react";
import { Tab, closeTab, listTabs, openInBrowser, switchToTab } from "./lib/browser";
import { fuzzy, hostOf, normUrl } from "./lib/fuzzy";
import { Bookmark, fetchBookmarks, karakeepPreviewUrl } from "./lib/karakeep";
import { iconKey, localFavicons } from "./lib/favicons";
import { chromeBookmarks } from "./lib/chrome-bookmarks";
import { isChromeSource } from "./lib/karakeep";

export default function Command() {
  const [q, setQ] = useState("");
  const tabs = useCachedPromise(listTabs, [], { keepPreviousData: true });
  const bms = useCachedPromise(() => (isChromeSource() ? chromeBookmarks() : fetchBookmarks()), [], { keepPreviousData: true }); // cached → instant on reopen
  const hosts = useMemo(
    () => [...new Set([...(tabs.data || []), ...(bms.data || [])].map((x) => iconKey(x.url)))].sort().join(" "),
    [tabs.data, bms.data],
  );
  const favs = useCachedPromise((h: string) => localFavicons(h.split(" ")), [hosts], { keepPreviousData: true });
  const iconFor = (url: string, fallback: Icon) => favs.data?.[iconKey(url)] ?? getFavicon(url, { fallback });

  const { tabHits, bmHits } = useMemo(() => {
    const allTabs = tabs.data || [];
    const openByUrl = new Map(allTabs.map((t) => [normUrl(t.url), t]));
    const tabHits = q ? allTabs.filter((t) => fuzzy(q, `${t.title} ${t.url}`)) : allTabs;
    const bmHits = (bms.data || [])
      .filter((b) => !openByUrl.has(normUrl(b.url))) // already listed under Open Tabs
      .filter((b) => !q || fuzzy(q, `${b.title} ${b.description} ${b.url} ${b.lists.map((l) => l.name).join(" ")}`));
    return { tabHits: tabHits.slice(0, 50), bmHits: bmHits.slice(0, 200) };
  }, [q, tabs.data, bms.data]);

  const go = async (fn: () => Promise<void>) => {
    try {
      await closeMainWindow();
      await fn();
    } catch (e) {
      await showToast({ style: Toast.Style.Failure, title: "Couldn't open", message: String(e) });
    }
  };

  return (
    <List
      isLoading={tabs.isLoading || bms.isLoading}
      filtering={false}
      onSearchTextChange={setQ}
      searchBarPlaceholder="Search open tabs and bookmarks…  (initials work: rgs → ReportGeneratorService)"
    >
      <List.Section title="Open Tabs" subtitle={String(tabHits.length)}>
        {tabHits.map((t) => (
          <TabItem key={`${t.windowId}-${t.tabIndex}`} t={t} go={go} reload={tabs.revalidate} icon={iconFor(t.url, Icon.Globe)} />
        ))}
      </List.Section>
      <List.Section title="Bookmarks" subtitle={String(bmHits.length)}>
        {bmHits.map((b) => (
          <BookmarkItem key={b.id} b={b} go={go} icon={iconFor(b.url, Icon.Bookmark)} />
        ))}
      </List.Section>
      {bms.error && (
        <List.EmptyView icon={Icon.Warning} title={isChromeSource() ? "Couldn't read browser bookmarks" : "Can't reach Karakeep"} description={String(bms.error)} />
      )}
    </List>
  );
}

type Img = Image.ImageLike;

function TabItem({ t, go, reload, icon }: { t: Tab; go: (fn: () => Promise<void>) => Promise<void>; reload: () => void; icon: Img }) {
  return (
    <List.Item
      icon={icon}
      title={t.title || hostOf(t.url)}
      subtitle={hostOf(t.url)}
      accessories={[{ tag: `Window ${t.windowIndex}` }, ...(t.active ? [{ icon: Icon.Eye, tooltip: "Active tab" }] : [])]}
      actions={
        <ActionPanel>
          <Action title="Switch to Tab" icon={Icon.Switch} onAction={() => go(() => switchToTab(t))} />
          <Action.CopyToClipboard title="Copy URL" content={t.url} shortcut={{ modifiers: ["cmd"], key: "c" }} />
          <Action
            title="Close Tab"
            icon={Icon.XMarkCircle}
            style={Action.Style.Destructive}
            shortcut={{ modifiers: ["ctrl"], key: "x" }}
            onAction={async () => {
              await closeTab(t);
              reload();
            }}
          />
        </ActionPanel>
      }
    />
  );
}

function BookmarkItem({ b, go, icon }: { b: Bookmark; go: (fn: () => Promise<void>) => Promise<void>; icon: Img }) {
  const listTags = b.lists.slice(0, 2).map((l) => ({ tag: `${l.icon} ${l.name}` }));
  return (
    <List.Item
      icon={icon}
      title={b.title}
      subtitle={b.description || hostOf(b.url)}
      keywords={[]}
      accessories={listTags}
      actions={
        <ActionPanel>
          <Action title="Open in Browser" icon={Icon.Globe} onAction={() => go(() => openInBrowser(b.url))} />
          <Action.CopyToClipboard title="Copy Link" content={b.url} shortcut={{ modifiers: ["cmd"], key: "c" }} />
          <Action.CopyToClipboard
            title="Copy as Markdown"
            content={`[${b.title}](${b.url})`}
            shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
          />
          {!isChromeSource() && <Action.OpenInBrowser
            title="Open in Karakeep"
            url={karakeepPreviewUrl(b.id)}
            shortcut={{ modifiers: ["cmd"], key: "o" }}
          />}
        </ActionPanel>
      }
    />
  );
}
