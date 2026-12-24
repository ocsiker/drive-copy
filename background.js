import { cancelPreview, copySelected, startCopy, stopCopy } from "./job.js";

const DIALOG_URL = chrome.runtime.getURL("dialog.html");
const READY_TIMEOUT_MS = 2000;
const pending = new Map(); // nonce -> hàm báo hộp thoại đã hiện

chrome.action.onClicked.addListener(toggleDialog);

async function toggleDialog(tab) {
  if (!(await showOnPage(tab.id))) await showInTab(tab);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case "dialog-ready": {
      const ready = pending.get(message.nonce);
      pending.delete(message.nonce);
      ready?.();
      sendResponse(Boolean(ready));
      break;
    }
    case "toggle-dialog":
      toggleDialog(sender.tab);
      break;
    case "dialog-close":
      sendToPanel(sender.tab.id, { type: "close-panel" }).catch(() => {});
      break;
    case "start-copy":
      startCopy(message.request);
      break;
    case "copy-selected":
      copySelected(message.excluded);
      break;
    case "cancel-preview":
      cancelPreview();
      break;
    case "stop-copy":
      stopCopy();
      break;
  }
});

const sendToPanel = (tabId, message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });

async function togglePanel(tabId, url) {
  const message = { type: "toggle-panel", url };
  try {
    return await sendToPanel(tabId, message);
  } catch {
    // Tab mở từ trước khi cài extension thì chưa có panel.js.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["combo.js", "panel.js"] });
    return sendToPanel(tabId, message);
  }
}

/** Hiện hộp thoại trên trang đang mở, hoặc đóng nếu đang hiện. Trả về false nếu trang không cho phép. */
async function showOnPage(tabId) {
  const nonce = crypto.randomUUID();
  const ready = new Promise((resolve) => {
    pending.set(nonce, () => resolve(true));
    setTimeout(() => resolve(false), READY_TIMEOUT_MS);
  });
  try {
    const opened = await togglePanel(tabId, `${DIALOG_URL}#nonce=${nonce}`);
    if (!opened) return true;
    if (await ready) return true;
    await sendToPanel(tabId, { type: "close-panel" });
    return false;
  } catch {
    // Trang nội bộ của trình duyệt và cửa hàng extension không cho chèn nội dung.
    return false;
  } finally {
    pending.delete(nonce);
  }
}

async function showInTab(tab) {
  const [open] = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [DIALOG_URL] });
  if (open && open.tabId !== -1) {
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: DIALOG_URL, active: true, windowId: tab.windowId, index: tab.index + 1 });
}
