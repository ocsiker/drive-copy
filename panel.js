// Chạy trong mọi trang web: bắt phím tắt và hiện hộp thoại.
// Chrome không cho đăng ký tổ hợp Ctrl+Alt qua chrome.commands, nên phải bắt phím ngay trong trang.
(() => {
  const PANEL_ID = "chep-vao-drive-panel";
  const SHORTCUTS = { Period: "toggle-dialog", KeyS: "stop-copy" };

  window.addEventListener("keydown", (event) => {
    // isTrusted: trang web không tự giả phím được. runtime.id mất khi extension vừa được tải lại.
    if (!event.isTrusted || !chrome.runtime?.id) return;
    if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return;
    const type = SHORTCUTS[event.code];
    if (!type) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) chrome.runtime.sendMessage({ type });
  }, true);

  if (window.top !== window) return;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const existing = document.getElementById(PANEL_ID);
    existing?.remove();
    const open = message.type === "toggle-panel" && !existing;
    if (open) showPanel(message.url);
    sendResponse(open);
  });

  function showPanel(url) {
    const host = document.createElement("div");
    host.id = PANEL_ID;
    host.popover = "manual"; // Nằm trên mọi nội dung của trang mà không khóa trang.
    host.style.cssText =
      "all: initial; position: fixed; inset: 16px 16px auto auto; width: min(460px, calc(100vw - 32px));" +
      "height: min(560px, calc(100vh - 32px)); border-radius: 12px; overflow: hidden;" +
      "box-shadow: 0 12px 40px rgb(0 0 0 / .4); z-index: 2147483647;";

    const frame = document.createElement("iframe");
    frame.src = url;
    frame.title = "Chép vào Drive của tôi";
    frame.style.cssText = "width: 100%; height: 100%; border: 0; display: block;";

    const close = document.createElement("button");
    close.textContent = "✕";
    close.setAttribute("aria-label", "Đóng");
    close.style.cssText =
      "position: absolute; top: 14px; right: 14px; width: 32px; height: 32px; border: 0; border-radius: 50%;" +
      "background: #5f6368; color: #fff; font: 16px/1 system-ui, sans-serif; cursor: pointer;";
    close.addEventListener("click", () => host.remove());

    host.attachShadow({ mode: "closed" }).append(frame, close);
    document.documentElement.append(host);
    host.showPopover();
  }
})();
