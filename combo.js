// Dùng chung cho panel.js (chạy trong trang web) và dialog.js.
// Trả về tổ hợp phím dạng "Ctrl+Alt+KeyS", hoặc "" nếu chưa đủ để làm phím tắt.
function comboOf(event) {
  if (/^(Control|Alt|Shift|Meta|OS)/.test(event.code) || !event.code) return "";
  const isFunctionKey = /^F\d+$/.test(event.code);
  if (!event.ctrlKey && !event.altKey && !event.metaKey && !isFunctionKey) return "";
  return [
    event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", event.code,
  ].filter(Boolean).join("+");
}
