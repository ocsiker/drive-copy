import {
  CANNOT_COPY, FatalError, FOLDER, SHORTCUT,
  assertWritableFolder, findCopy, getFile, getFreeSpace, listChildren, listCopies, shortcutTarget,
} from "./drive.js";

/**
 * Đọc hết nguồn trước khi chép. Kết quả là dữ liệu thuần để lưu được vào chrome.storage:
 * - folders: { name, sourceId, parent, path, copy }, thư mục cha luôn đứng trước thư mục con
 * - files: { name, path, source, folder, size, copy }
 * `parent` và `folder` là vị trí trong folders, -1 là nơi lưu. `copy` là bản sao đã có, nếu có.
 */
export async function makePlan({ links, destination, skipCopied }, job, update, signal) {
  const plan = { destination, folders: [], files: [], free: null };
  await assertWritableFolder(destination, signal);

  const fail = (name, reason) => update({ failures: [...job.failures, { name, reason }] });

  /** Trả về { item, source } sau khi đi theo lối tắt. */
  const resolve = async (item, source) => {
    if (item.mimeType !== SHORTCUT) return { item, source };
    const target = shortcutTarget(item);
    return { item: await getFile(target, signal), source: target };
  };

  const addFile = async (item, source, name, path, folder, copy) => {
    if (!item.capabilities?.canCopy) return fail(path, CANNOT_COPY);
    plan.files.push({ name, path, source, folder, size: Number(item.size ?? 0), copy });
  };

  const addFolder = (name, sourceId, parent, path, copy) =>
    plan.folders.push({ name, sourceId, parent, path, copy }) - 1;

  const scanLink = async (link) => {
    const { item, source } = await resolve(await getFile(link, signal), link);
    if (links.length === 1) await update({ name: item.name });
    const copy = skipCopied ? await findCopy(source.id, destination, signal) : undefined;
    if (item.mimeType !== FOLDER) return addFile(item, source, item.name, item.name, -1, copy);

    const prefix = links.length > 1 ? `${item.name}/` : "";
    const seen = new Set([source.id]);
    const queue = [{ source, index: addFolder(item.name, source.id, -1, item.name, copy), prefix, copy }];
    for (let node; (node = queue.shift()); ) {
      let children, copies;
      try {
        [children, copies] = await Promise.all([
          listChildren(node.source, signal),
          node.copy ? listCopies(node.copy.id, signal) : new Map(),
        ]);
      } catch (error) {
        if (signal.aborted || error instanceof FatalError || node.source === source) throw error;
        await fail(node.prefix.slice(0, -1), error.message);
        continue;
      }
      for (const child of children) {
        const path = node.prefix + child.name;
        let found;
        try {
          found = await resolve(child, { id: child.id, resourceKey: child.resourceKey });
        } catch (error) {
          if (signal.aborted || error instanceof FatalError) throw error;
          await fail(path, error.message);
          continue;
        }
        const childCopy = copies.get(found.source.id);
        if (found.item.mimeType !== FOLDER) {
          await addFile(found.item, found.source, child.name, path, node.index, childCopy);
        } else if (seen.has(found.source.id)) {
          // Lối tắt có thể trỏ ngược lên thư mục cha và tạo vòng lặp.
          await fail(path, "Lối tắt tới thư mục đã có trong lượt chép này.");
        } else {
          seen.add(found.source.id);
          const index = addFolder(child.name, found.source.id, node.index, path, childCopy);
          queue.push({ source: found.source, index, prefix: `${path}/`, copy: childCopy });
        }
      }
      await update({ total: plan.files.length });
    }
  };

  for (const link of links) {
    try {
      await scanLink(link);
    } catch (error) {
      if (signal.aborted || error instanceof FatalError || links.length === 1) throw error;
      await fail(`https://drive.google.com/open?id=${link.id}`, error.message);
    }
    await update({ total: plan.files.length });
  }
  if (links.length === 1 && !plan.files.length && !plan.folders.length) throw new Error(job.failures[0].reason);
  plan.free = await getFreeSpace(signal);
  return plan;
}

export const pendingFiles = (plan) => plan.files.filter((file) => !file.copy);
export const totalSize = (files) => files.reduce((sum, file) => sum + file.size, 0);
export const fits = (plan, files) => plan.free === null || totalSize(files) <= plan.free;
