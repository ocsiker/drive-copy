// Lượt chép chạy trong service worker, nên vẫn tiếp tục khi đóng hộp thoại hoặc chuyển trang.
// Trạng thái nằm trong chrome.storage.session để hộp thoại đọc và theo dõi.
import { FatalError, copyFile, createFolder } from "./drive.js";
import { fits, makePlan, pendingFiles } from "./plan.js";

const PARALLEL = 3;
const KEEP_ALIVE_MS = 20_000;
const ACTIVE = ["scanning", "copying"];

let controller = null;

// Nếu service worker bị tắt giữa chừng thì lượt chép cũ không thể chạy tiếp.
const recovered = (async () => {
  const { job } = await chrome.storage.session.get("job");
  if (job && ACTIVE.includes(job.status)) {
    await save({ ...job, status: "error", current: [], error: "Lượt chép bị trình duyệt ngắt giữa chừng." });
  }
})();

async function save(job) {
  const active = ACTIVE.includes(job.status);
  const text = !active ? "" : job.status === "copying" && job.total > 1
    ? `${Math.floor((job.done / job.total) * 100)}%` : "...";
  await Promise.all([chrome.storage.session.set({ job }), chrome.action.setBadgeText({ text })]);
}

export function stopCopy() {
  controller?.abort();
}

export function startCopy(request) {
  const job = {
    status: "scanning", name: request.links.length > 1 ? `${request.links.length} link` : "",
    total: 0, done: 0, copied: 0, skipped: 0, current: [], failures: [], results: [], error: null,
  };
  return runJob(job, async (update, signal) => {
    const plan = await makePlan(request, job, update, signal);
    // Thiếu chỗ thì dừng ở bước xem trước, để người dùng bỏ bớt file.
    if (!request.preview && fits(plan, pendingFiles(plan))) {
      await copyPlan(plan, new Set(), job, update, signal);
      return "done";
    }
    signal.throwIfAborted();
    await chrome.storage.session.set({ plan }).catch(() => {
      throw new Error("Có quá nhiều file để xem trước. Hãy chép từng thư mục con.");
    });
    return "ready";
  });
}

/** Chép theo kết quả xem trước, trừ các vị trí file trong `excluded`. */
export async function copySelected(excluded) {
  const { job, plan } = await chrome.storage.session.get(["job", "plan"]);
  if (job?.status !== "ready" || !plan) return;
  await runJob(job, async (update, signal) => {
    await copyPlan(plan, new Set(excluded), job, update, signal);
    return "done";
  });
}

export async function cancelPreview() {
  if (!controller) await chrome.storage.session.remove(["job", "plan"]);
}

/** `task` trả về trạng thái kết thúc của lượt chép. */
async function runJob(job, task) {
  if (controller) return;
  const { signal } = (controller = new AbortController());
  const update = async (changes) => {
    if (signal.aborted) return;
    Object.assign(job, changes);
    await save(job);
  };
  // Một lần gọi Google có thể lâu hơn 30 giây, là lúc Chrome tắt service worker đang rảnh.
  const keepAlive = setInterval(chrome.runtime.getPlatformInfo, KEEP_ALIVE_MS);
  const stopped = new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

  let end;
  try {
    await recovered;
    await save(job);
    // Không chờ task() khi ngừng, vì cửa sổ đăng nhập Google không hủy được từ đây.
    end = { status: await Promise.race([task(update, signal), stopped]) };
  } catch (error) {
    end = signal.aborted ? { status: "stopped" } : { status: "error", error: error.message };
    controller.abort();
  } finally {
    clearInterval(keepAlive);
  }
  const final = { ...job, ...end, current: [] };
  await save(final);
  if (final.status !== "ready") await chrome.storage.session.remove("plan");
  controller = null;
  notify(final);
}

function notify({ status, name, copied, failures, error }) {
  if (status !== "done" && status !== "error") return;
  const failed = failures.length ? `, ${failures.length} mục không chép được` : "";
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icon.png",
    title: status === "done" ? "Đã chép xong" : "Chưa chép xong",
    message: error ?? `${name}: đã chép ${copied} file${failed}.`,
  });
}

/** Bỏ thư mục chỉ gồm file người dùng không chọn, giữ thư mục vốn đã rỗng. */
function neededFolders(plan, excluded) {
  const needed = plan.folders.map(() => false);
  const hasExcluded = plan.folders.map(() => false);
  plan.files.forEach((file, index) => {
    if (file.folder === -1) return;
    (excluded.has(index) ? hasExcluded : needed)[file.folder] = true;
  });
  for (let i = plan.folders.length - 1; i >= 0; i--) {
    const { parent } = plan.folders[i];
    if (!hasExcluded[i]) needed[i] = true;
    if (parent === -1) continue;
    if (needed[i]) needed[parent] = true;
    else hasExcluded[parent] = true;
  }
  return needed;
}

async function copyPlan(plan, excluded, job, update, signal) {
  const queue = plan.files.filter((file, index) => !file.copy && !excluded.has(index));
  const addResult = (name, { webViewLink }) => update({ results: [...job.results, { name, link: webViewLink }] });

  await update({
    status: "copying",
    total: job.failures.length + queue.length,
    done: job.failures.length,
    skipped: plan.files.filter((file) => file.copy).length,
    current: plan.folders.length ? ["Đang tạo cây thư mục"] : [],
  });
  for (const file of plan.files) if (file.folder === -1 && file.copy) await addResult(file.name, file.copy);

  const needed = neededFolders(plan, excluded);
  const folderIds = [];
  const targetId = (index) => (index === -1 ? plan.destination : folderIds[index]);
  for (const [index, { name, sourceId, parent, copy }] of plan.folders.entries()) {
    if (!needed[index]) continue;
    const folder = copy ?? (await createFolder(name, sourceId, targetId(parent), signal));
    folderIds[index] = folder.id;
    if (parent === -1) await addResult(name, folder);
  }
  await update({ current: [] });

  const worker = async () => {
    for (let file; (file = queue.shift()); ) {
      signal.throwIfAborted();
      await update({ current: [...job.current, file.path] });
      let failure = null;
      try {
        const copy = await copyFile(file.source, file.name, targetId(file.folder), signal);
        if (file.folder === -1) await addResult(file.name, copy);
      } catch (error) {
        if (signal.aborted || error instanceof FatalError) throw error;
        failure = { name: file.path, reason: error.message };
      }
      const current = [...job.current];
      current.splice(current.indexOf(file.path), 1);
      await update({
        current,
        done: job.done + 1,
        copied: job.copied + (failure ? 0 : 1),
        failures: failure ? [...job.failures, failure] : job.failures,
      });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
}
