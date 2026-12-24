import { getClientId, redirectUri, setClientId } from "./auth.js";
import { listFolders } from "./drive.js";
import { parseDriveLink, parseDriveLinks } from "./link.js";
import { fits, totalSize } from "./plan.js";

// Trang web có thể tự nhúng dialog.html, nên chỉ chạy trong khung do background.js vừa mở.
const params = new URLSearchParams(location.hash.slice(1));
if (window.top !== window) {
  const allowed = await chrome.runtime.sendMessage({ type: "dialog-ready", nonce: params.get("nonce") });
  if (!allowed) {
    document.body.replaceChildren();
    throw new Error("Hộp thoại không do extension mở.");
  }
}

const $ = (id) => document.getElementById(id);

function show(element, content, isError = false) {
  element.classList.toggle("error", isError);
  element.replaceChildren(...[content].flat());
}

$("redirect").value = redirectUri();
$("redirect").addEventListener("focus", (event) => event.target.select());
$("client-id").value = await getClientId();
$("setup").open = !$("client-id").value;

$("setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const clientId = $("client-id").value.trim();
  if (!clientId.endsWith(".apps.googleusercontent.com")) {
    show($("setup-status"), "Client ID phải kết thúc bằng .apps.googleusercontent.com", true);
    return;
  }
  await setClientId(clientId);
  show($("setup-status"), "Đã lưu.");
});

// --- Nơi lưu ---

const ROOT = { id: "root", name: "Drive của tôi" };
let destination = (await chrome.storage.local.get("destination")).destination ?? [ROOT];
let browsing = destination;

const showDestination = () => { $("destination").textContent = destination.map((f) => f.name).join(" / "); };

function togglePicker(open) {
  $("picker").hidden = !open;
  $("change").setAttribute("aria-expanded", String(open));
}

async function browse(folderPath) {
  browsing = folderPath;
  const folder = folderPath.at(-1);
  $("picker-name").textContent = folder.name;
  $("up").disabled = folderPath.length === 1;
  $("folders").replaceChildren(item("Đang tải..."));
  try {
    const folders = await listFolders(folder.id);
    if (browsing !== folderPath) return;
    $("folders").replaceChildren(...folders.map((child) => {
      const button = document.createElement("button");
      Object.assign(button, { type: "button", className: "plain", textContent: `📁 ${child.name}` });
      button.addEventListener("click", () => browse([...folderPath, child]));
      return item(button);
    }));
    if (!folders.length) $("folders").replaceChildren(item("Không có thư mục con."));
  } catch (error) {
    if (browsing === folderPath) $("folders").replaceChildren(item(error.message));
  }
}

function item(content) {
  const li = document.createElement("li");
  li.append(content);
  return li;
}

async function requireClientId() {
  if (await getClientId()) return true;
  $("setup").open = true;
  show($("status"), "Hãy lưu Client ID ở phần cài đặt bên dưới trước.", true);
  return false;
}

$("change").addEventListener("click", async () => {
  if (!$("picker").hidden) return togglePicker(false);
  if (!(await requireClientId())) return;
  togglePicker(true);
  await browse(destination);
});
$("up").addEventListener("click", () => browse(browsing.slice(0, -1)));
$("choose").addEventListener("click", async () => {
  destination = browsing;
  await chrome.storage.local.set({ destination });
  showDestination();
  togglePicker(false);
});
showDestination();

// --- Tiến trình ---

const TITLES = {
  scanning: "Đang đọc nội dung",
  copying: "Đang chép",
  done: "Đã chép xong",
  stopped: "Đã ngừng",
  error: "Chưa chép xong",
};

function renderJob(job) {
  $("job").hidden = !job || job.status === "ready";
  $("preview").hidden = job?.status !== "ready";
  $("copy").disabled = $("show-preview").disabled = ["scanning", "copying"].includes(job?.status);
  if (!job) return;
  if (job.status === "ready") {
    renderPreview(job);
    return;
  }
  const active = job.status === "scanning" || job.status === "copying";
  // Google không báo phần trăm bên trong từng file, nên chỉ tính được khi có nhiều file.
  const measurable = job.status !== "scanning" && (job.total > 1 || job.status === "done");
  const ratio = job.total ? job.done / job.total : 1;

  $("stop").hidden = !active;
  $("job-title").textContent = job.name ? `${TITLES[job.status]}: ${job.name}` : TITLES[job.status];
  $("percent").textContent = measurable ? `${Math.floor(ratio * 100)}%` : "";
  $("bar").hidden = !active && !measurable;
  if (measurable) $("bar").value = ratio;
  else $("bar").removeAttribute("value");
  $("count").textContent = job.status === "scanning"
    ? `Đã tìm thấy ${job.total} file`
    : `Đã chép ${job.copied}/${job.total} file${job.skipped ? `, bỏ qua ${job.skipped} file đã có` : ""}`;
  $("current").replaceChildren(...job.current.map((name) => {
    const li = item(`📄 ${name}`);
    li.title = name;
    return li;
  }));

  const result = [];
  if (job.error) result.push(job.error, " ");
  if (job.status === "stopped") result.push("File đang chép dở lúc ngừng vẫn có thể xuất hiện trong Drive. ");
  show($("result"), result, Boolean(job.error));

  $("results").replaceChildren(...(active ? [] : job.results).map(({ name, link }) => {
    const open = document.createElement("a");
    Object.assign(open, { href: link, target: "_blank", rel: "noopener", textContent: `Mở ${name}` });
    return item(open);
  }));
  $("failures").hidden = !job.failures.length;
  $("failures").querySelector("summary").textContent = `${job.failures.length} mục không chép được`;
  $("failures").querySelector("ul").replaceChildren(...job.failures.map((f) => item(`${f.name}: ${f.reason}`)));
}

// --- Xem trước ---

function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const power = bytes && Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
  return `${(bytes / 1024 ** power).toLocaleString("vi", { maximumFractionDigits: power > 1 ? 1 : 0 })} ${units[power]}`;
}

async function renderPreview(job) {
  const { plan } = await chrome.storage.session.get("plan");
  if (!plan) return;
  const boxes = new Map(); // vị trí file -> ô chọn
  const folderBoxes = [];

  const row = (text, depth, size) => {
    const box = Object.assign(document.createElement("input"), { type: "checkbox" });
    const label = document.createElement("label");
    label.className = "check";
    label.style.paddingLeft = `${depth * 16}px`;
    label.append(box, text);
    const li = item(label);
    const info = Object.assign(document.createElement("span"), { className: "size", textContent: size });
    li.append(info);
    return { li, box };
  };

  // Trả về vị trí các file chọn được bên trong, kể cả trong thư mục con.
  const filesIn = Map.groupBy(plan.files.keys(), (index) => plan.files[index].folder);
  const foldersIn = Map.groupBy(plan.folders.keys(), (index) => plan.folders[index].parent);
  const rows = [];
  const addLevel = (parent, depth) => {
    const inside = [];
    for (const index of foldersIn.get(parent) ?? []) {
      const { li, box } = row(`📁 ${plan.folders[index].name}`, depth, "");
      rows.push(li);
      const members = addLevel(index, depth + 1);
      folderBoxes.push({ box, members });
      for (const member of members) inside.push(member);
    }
    for (const index of filesIn.get(parent) ?? []) {
      const file = plan.files[index];
      const { li, box } = row(`📄 ${file.name}`, depth, file.copy ? "đã chép" : formatSize(file.size));
      rows.push(li);
      box.disabled = Boolean(file.copy);
      if (file.copy) continue;
      box.checked = true;
      box.addEventListener("change", refresh);
      boxes.set(index, box);
      inside.push(index);
    }
    return inside;
  };

  const refresh = () => {
    for (const { box, members } of folderBoxes) {
      const count = members.filter((index) => boxes.get(index).checked).length;
      box.disabled = !members.length;
      box.checked = members.length > 0 && count === members.length;
      box.indeterminate = count > 0 && count < members.length;
    }
    const chosen = [...boxes].filter(([, box]) => box.checked).map(([index]) => plan.files[index]);
    const enough = fits(plan, chosen);
    const free = plan.free === null ? "Drive không giới hạn" : `Drive còn trống ${formatSize(plan.free)}`;
    show($("preview-size"),
      `Đã chọn ${chosen.length} file, ${formatSize(totalSize(chosen))}. ${free}.${enough ? "" : " Không đủ chỗ, hãy bỏ bớt file."}`,
      !enough);
    $("copy-selected").textContent = `Chép ${chosen.length} file`;
    $("copy-selected").disabled = !enough || (!chosen.length && boxes.size > 0);
  };

  const all = addLevel(-1, 0);
  folderBoxes.push({ box: $("select-all"), members: all });
  for (const { box, members } of folderBoxes) {
    box.onchange = () => {
      for (const index of members) boxes.get(index).checked = box.checked;
      refresh();
    };
  }
  const copied = plan.files.length - boxes.size;
  $("preview-title").textContent = `${job.name}: ${plan.files.length} file`
    + (copied ? `, ${copied} file đã chép trước đó` : "")
    + (job.failures.length ? `, ${job.failures.length} mục không chép được` : "");
  $("tree").replaceChildren(...rows);
  $("copy-selected").onclick = () => {
    const excluded = [...boxes].filter(([, box]) => !box.checked).map(([index]) => index);
    chrome.runtime.sendMessage({ type: "copy-selected", excluded });
  };
  refresh();
}
$("cancel-preview").addEventListener("click", () => chrome.runtime.sendMessage({ type: "cancel-preview" }));

chrome.storage.session.onChanged.addListener(({ job }) => { if (job) renderJob(job.newValue); });
renderJob((await chrome.storage.session.get("job")).job);

// --- Bắt đầu chép ---

async function start(preview) {
  if ($("copy").disabled) return;
  const { links, invalid } = parseDriveLinks($("link").value);
  if (!links.length || invalid.length) {
    show($("status"), `Không nhận ra link${invalid.length ? `: ${invalid.join(", ")}` : ""}. Hãy dán link chia sẻ của Google Drive.`, true);
    return;
  }
  if (!(await requireClientId())) return;
  show($("status"), "");
  togglePicker(false);
  chrome.runtime.sendMessage({
    type: "start-copy",
    request: { links, preview, destination: destination.at(-1).id, skipCopied: $("skip-copied").checked },
  });
}

$("copy-form").addEventListener("submit", (event) => {
  event.preventDefault();
  start(false);
});
$("show-preview").addEventListener("click", () => start(true));
$("link").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  $("copy-form").requestSubmit();
});
const openPage = params.get("page");
if (openPage && parseDriveLink(openPage)) $("link").value = openPage;
$("stop").addEventListener("click", () => chrome.runtime.sendMessage({ type: "stop-copy" }));

// --- Phím tắt ---

const KEY_NAMES = {
  Period: ".", Comma: ",", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`",
  BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=",
};
const displayCombo = (combo = "") =>
  combo.split("+").map((key) => KEY_NAMES[key] ?? key.replace(/^(Key|Digit)/, "")).join("+");

let shortcuts = (await chrome.storage.local.get("shortcuts")).shortcuts ?? {};
const shortcutInputs = [...document.querySelectorAll("[data-command]")];
const showShortcuts = () => {
  for (const input of shortcutInputs) input.value = displayCombo(shortcuts[input.dataset.command]);
};

async function saveShortcut(command, combo) {
  const { [command]: _old, ...others } = shortcuts;
  shortcuts = combo ? { ...others, [command]: combo } : others;
  await chrome.storage.local.set({ shortcuts });
  showShortcuts();
  show($("shortcuts-status"), combo ? "Đã lưu." : "Đã xóa phím tắt.");
}

for (const input of shortcutInputs) {
  input.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return input.blur();
    const { command } = input.dataset;
    const combo = comboOf(event);
    if (!combo) {
      if (event.key === "Backspace" || event.key === "Delete") saveShortcut(command, "");
      else if (!["Control", "Alt", "Shift", "Meta"].includes(event.key)) {
        show($("shortcuts-status"), "Phím tắt cần có Ctrl hoặc Alt, hoặc là một phím F.", true);
      }
      return;
    }
    if (Object.entries(shortcuts).some(([name, used]) => name !== command && used === combo)) {
      show($("shortcuts-status"), "Phím này đã dùng cho ô còn lại.", true);
      return;
    }
    saveShortcut(command, combo);
  });
}
showShortcuts();

document.addEventListener("keydown", (event) => {
  const combo = comboOf(event);
  const inPage = window.top !== window;
  if (combo && combo === shortcuts["stop-copy"]) {
    event.preventDefault();
    chrome.runtime.sendMessage({ type: "stop-copy" });
  } else if (inPage && (event.key === "Escape" || (combo && combo === shortcuts["toggle-dialog"]))) {
    event.preventDefault();
    chrome.runtime.sendMessage({ type: "dialog-close" });
  }
});
$("link").focus();
