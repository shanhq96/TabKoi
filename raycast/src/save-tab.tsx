import { Action, ActionPanel, Form, Icon, LocalStorage, Toast, popToRoot, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useEffect, useState } from "react";
import { activeTab } from "./lib/browser";
import { fetchLists, isChromeSource, saveToList } from "./lib/karakeep";

export default function Command() {
  if (isChromeSource()) return <ChromeModeNotice />;
  return <SaveForm />;
}

function ChromeModeNotice() {
  return (
    <Form>
      <Form.Description text="In Chrome-bookmarks mode, save tabs from the TabKoi toolbar popup (⌘⇧K) or by dragging tabs on the TabKoi board." />
    </Form>
  );
}

function SaveForm() {
  const tab = usePromise(activeTab);
  const lists = usePromise(fetchLists);
  const [listId, setListId] = useState<string>();

  useEffect(() => { // preselect the list used last time
    LocalStorage.getItem<string>("lastList").then((v) => v && setListId(v));
  }, []);

  async function submit(v: { title: string; listId: string }) {
    if (!tab.data) return;
    const toast = await showToast({ style: Toast.Style.Animated, title: "Saving…" });
    try {
      const r = await saveToList(v.listId, tab.data.url, v.title);
      await LocalStorage.setItem("lastList", v.listId);
      const name = lists.data?.find((l) => l.id === v.listId)?.label;
      toast.style = Toast.Style.Success;
      toast.title = r.alreadyExists ? `Already bookmarked — added to ${name}` : `Saved to ${name}`;
      await popToRoot();
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = "Couldn't save";
      toast.message = String(e);
    }
  }

  const noTab = !tab.isLoading && !tab.data;
  return (
    <Form
      isLoading={tab.isLoading || lists.isLoading}
      actions={
        <ActionPanel>
          {!noTab && <Action.SubmitForm title="Save to List" icon={Icon.Bookmark} onSubmit={submit} />}
        </ActionPanel>
      }
    >
      {noTab ? (
        <Form.Description text="No web page is active in the browser." />
      ) : (
        <>
          <Form.Description title="URL" text={tab.data?.url || "…"} />
          <Form.TextField id="title" title="Title" defaultValue={tab.data?.title} key={tab.data?.title} />
          <Form.Dropdown id="listId" title="List" value={listId} onChange={setListId}>
            {(lists.data || []).map((l) => (
              <Form.Dropdown.Item key={l.id} value={l.id} title={l.label} icon={l.icon} />
            ))}
          </Form.Dropdown>
        </>
      )}
    </Form>
  );
}
