import { collectDom } from "./pageData";
import type { PendingCapture } from "./types";

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  return tab;
}

export async function openCaptureWindow(): Promise<void> {
  const tab = await activeTab();
  if (!tab?.id) {
    return;
  }

  const dom = await collectDom(tab.id);
  const pending: PendingCapture = { tabId: tab.id, dom };
  await chrome.storage.session.set({ pendingCapture: pending });
  await chrome.windows.create({
    url: chrome.runtime.getURL("capture.html"),
    type: "popup",
    width: 480,
    height: 680,
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "save-to-ebrain",
    title: "Save page to e_brain",
    contexts: ["page", "selection"],
  });
});

chrome.action.onClicked.addListener(() => {
  void openCaptureWindow();
});

chrome.contextMenus.onClicked.addListener(() => {
  void openCaptureWindow();
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-capture") {
    void openCaptureWindow();
  }
});
