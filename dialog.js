import { getClientId, redirectUri, setClientId } from "./auth.js";
import { listFolders } from "./drive.js";
import { parseDriveLink } from "./link.js";

// Trang web có thể tự nhúng dialog.html, nên chỉ chạy trong khung do background.js vừa mở.
if (window.top !== window) {
  const allowed = await chrome.runtime.sendMessage({ type: "dialog-ready", nonce: location.hash.slice(1) });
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
  $("job").hidden = !job;
  if (!job) return;
  const active = job.status === "scanning" || job.status === "copying";
  // Google không báo phần trăm bên trong từng file, nên chỉ tính được khi có nhiều file.
  const measurable = job.status !== "scanning" && (job.total > 1 || job.status === "done");
  const ratio = job.total ? job.done / job.total : 1;

  $("copy").disabled = active;
  $("stop").hidden = !active;
  $("job-title").textContent = job.name ? `${TITLES[job.status]}: ${job.name}` : TITLES[job.status];
  $("percent").textContent = measurable ? `${Math.floor(ratio * 100)}%` : "";
  $("bar").hidden = !active && !measurable;
  if (measurable) $("bar").value = ratio;
  else $("bar").removeAttribute("value");
  $("count").textContent = job.status === "scanning"
    ? `Đã tìm thấy ${job.total} file`
    : `Đã chép ${job.copied}/${job.total} file`;
  $("current").replaceChildren(...job.current.map((name) => {
    const li = item(`📄 ${name}`);
    li.title = name;
    return li;
  }));

  const result = [];
  if (job.error) result.push(job.error, " ");
  if (job.status === "stopped") result.push("File đang chép dở lúc ngừng vẫn có thể xuất hiện trong Drive. ");
  if (!active && job.resultLink) {
    const open = document.createElement("a");
    Object.assign(open, { href: job.resultLink, target: "_blank", rel: "noopener", textContent: "Mở trong Drive" });
    result.push(open);
  }
  show($("result"), result, Boolean(job.error));

  $("failures").hidden = !job.failures.length;
  $("failures").querySelector("summary").textContent = `${job.failures.length} mục không chép được`;
  $("failures").querySelector("ul").replaceChildren(...job.failures.map((f) => item(`${f.name}: ${f.reason}`)));
}

chrome.storage.session.onChanged.addListener(({ job }) => { if (job) renderJob(job.newValue); });
renderJob((await chrome.storage.session.get("job")).job);

$("copy-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if ($("copy").disabled) return;
  const link = parseDriveLink($("link").value);
  if (!link) {
    show($("status"), "Không nhận ra link này. Hãy dán link chia sẻ của Google Drive.", true);
    return;
  }
  if (!(await requireClientId())) return;
  show($("status"), "");
  togglePicker(false);
  chrome.runtime.sendMessage({ type: "start-copy", link, destination: destination.at(-1).id });
});
$("stop").addEventListener("click", () => chrome.runtime.sendMessage({ type: "stop-copy" }));

// --- Phím tắt ---

$("shortcuts").textContent =
  "Phím tắt: mở hoặc đóng Ctrl+Alt+., ngừng chép Ctrl+Alt+S, đóng hộp thoại Esc.";
document.addEventListener("keydown", (event) => {
  const ctrlAlt = event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey;
  if (ctrlAlt && event.code === "KeyS") {
    event.preventDefault();
    chrome.runtime.sendMessage({ type: "stop-copy" });
  } else if (window.top !== window && (event.key === "Escape" || (ctrlAlt && event.code === "Period"))) {
    event.preventDefault();
    chrome.runtime.sendMessage({ type: "dialog-close" });
  }
});
$("link").focus();
