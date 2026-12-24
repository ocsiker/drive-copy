// Lượt chép chạy trong service worker, nên vẫn tiếp tục khi đóng hộp thoại hoặc chuyển trang.
// Trạng thái nằm trong chrome.storage.session để hộp thoại đọc và theo dõi.
import {
  CANNOT_COPY, FatalError, FOLDER, SHORTCUT,
  assertWritableFolder, copyFile, createFolder, getFile, listChildren, shortcutTarget,
} from "./drive.js";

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

export async function startCopy(link, destination) {
  if (controller) return;
  const { signal } = (controller = new AbortController());
  const job = {
    status: "scanning", name: "", total: 0, done: 0, copied: 0,
    current: [], failures: [], resultLink: null, error: null,
  };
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
    // Không chờ run() khi ngừng, vì cửa sổ đăng nhập Google không hủy được từ đây.
    await Promise.race([run(link, destination, job, update, signal), stopped]);
    end = { status: "done" };
  } catch (error) {
    end = signal.aborted ? { status: "stopped" } : { status: "error", error: error.message };
    controller.abort();
  } finally {
    clearInterval(keepAlive);
  }
  await save({ ...job, ...end, current: [] });
  controller = null;
}

async function run(link, destination, job, update, signal) {
  let source = link;
  let root = await getFile(source, signal);
  if (root.mimeType === SHORTCUT) {
    source = shortcutTarget(root);
    root = await getFile(source, signal);
  }
  await update({ name: root.name });
  await assertWritableFolder(destination, signal);

  if (root.mimeType !== FOLDER) {
    if (!root.capabilities?.canCopy) throw new Error(CANNOT_COPY);
    await update({ status: "copying", total: 1, current: [root.name] });
    const copy = await copyFile(source, root.name, destination, signal);
    await update({ done: 1, copied: 1, resultLink: copy.webViewLink });
    return;
  }

  // Quét xong mới tạo thư mục, để không chép lặp khi nơi lưu nằm trong chính thư mục nguồn.
  const tree = await scan(source, root.name, job, update, signal);
  await update({ status: "copying", total: job.failures.length + countFiles(tree), done: job.failures.length });

  const files = [];
  const create = async (node, parent) => {
    const folder = await createFolder(node.name, parent, signal);
    if (node === tree) await update({ resultLink: folder.webViewLink });
    for (const file of node.files) files.push({ ...file, parent: folder.id });
    for (const child of node.folders) await create(child, folder.id);
  };
  await update({ current: ["Đang tạo cây thư mục"] });
  await create(tree, destination);
  await update({ current: [] });

  const worker = async () => {
    for (let file; (file = files.shift()); ) {
      signal.throwIfAborted();
      await update({ current: [...job.current, file.path] });
      let failure = null;
      try {
        await copyFile(file.source, file.name, file.parent, signal);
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

const countFiles = (node) => node.folders.reduce((sum, child) => sum + countFiles(child), node.files.length);

async function scan(rootSource, rootName, job, update, signal) {
  const seen = new Set([rootSource.id]);
  const tree = { name: rootName, source: rootSource, path: "", files: [], folders: [] };
  const queue = [tree];
  let found = 0;

  for (let node; (node = queue.shift()); ) {
    const fail = (name, reason) => update({ failures: [...job.failures, { name, reason }] });
    let children;
    try {
      children = await listChildren(node.source, signal);
    } catch (error) {
      if (signal.aborted || error instanceof FatalError || node === tree) throw error;
      await fail(node.path, error.message);
      continue;
    }
    for (const item of children) {
      const path = node.path ? `${node.path}/${item.name}` : item.name;
      const isShortcut = item.mimeType === SHORTCUT;
      const source = isShortcut ? shortcutTarget(item) : { id: item.id, resourceKey: item.resourceKey };
      const type = isShortcut ? item.shortcutDetails.targetMimeType : item.mimeType;

      if (type === FOLDER) {
        // Lối tắt có thể trỏ ngược lên thư mục cha và tạo vòng lặp.
        if (seen.has(source.id)) {
          await fail(path, "Lối tắt tới thư mục đã có trong lượt chép này.");
          continue;
        }
        seen.add(source.id);
        const child = { name: item.name, source, path, files: [], folders: [] };
        node.folders.push(child);
        queue.push(child);
      } else if (!isShortcut && !item.capabilities?.canCopy) {
        await fail(path, CANNOT_COPY);
      } else {
        node.files.push({ name: item.name, path, source });
        found++;
      }
    }
    await update({ total: found });
  }
  return tree;
}
