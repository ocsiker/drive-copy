import { clearToken, getToken } from "./auth.js";

const API = "https://www.googleapis.com/drive/v3";
export const FOLDER = "application/vnd.google-apps.folder";
export const SHORTCUT = "application/vnd.google-apps.shortcut";
const FILE_FIELDS = "id,name,mimeType,size,resourceKey,capabilities(canCopy),shortcutDetails";
// Đánh dấu bản sao bằng ID nguồn, để lần chép sau nhận ra dù file đã được đổi tên.
const COPIED_FROM = "copiedFrom";
const COPY_FIELDS = "id,webViewLink,appProperties";
const MAX_RETRIES = 5;

export const CANNOT_COPY = "Chủ sở hữu không cho phép sao chép.";
const RATE_LIMITS = ["userRateLimitExceeded", "rateLimitExceeded"];
const REASONS = {
  cannotCopyFile: CANNOT_COPY,
  notFound: "Không tìm thấy, hoặc tài khoản của bạn chưa được chia sẻ mục này.",
  userRateLimitExceeded: "Google đang giới hạn tốc độ. Hãy thử lại sau ít phút.",
  rateLimitExceeded: "Google đang giới hạn tốc độ. Hãy thử lại sau ít phút.",
};
// Những lỗi này sẽ lặp lại với mọi file, nên dừng cả lượt chép.
const FATAL_REASONS = {
  accessNotConfigured: "Google Drive API chưa được bật trong dự án Google Cloud của bạn.",
  storageQuotaExceeded: "Drive của bạn không còn đủ dung lượng.",
  dailyLimitExceeded: "Đã hết hạn mức Google cho phép trong hôm nay.",
};

export class FatalError extends Error {}

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });

async function call(path, { query, method = "GET", body, source, signal }) {
  const url = `${API}${path}?${new URLSearchParams({ supportsAllDrives: "true", ...query })}`;
  let refreshed = false;

  for (let attempt = 0; ; attempt++) {
    let token;
    try {
      token = await getToken();
    } catch (error) {
      throw new FatalError(error.message);
    }
    signal?.throwIfAborted();

    const headers = { Authorization: `Bearer ${token}` };
    if (body) headers["Content-Type"] = "application/json";
    if (source?.resourceKey) headers["X-Goog-Drive-Resource-Keys"] = `${source.id}/${source.resourceKey}`;

    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal });
    if (response.ok) return response.json();

    if (response.status === 401 && !refreshed) {
      refreshed = true;
      await clearToken();
      continue;
    }
    const { error } = await response.json().catch(() => ({}));
    const reason = error?.errors?.[0]?.reason;
    // Không thử lại lệnh ghi khi máy chủ lỗi 5xx, vì có thể tạo ra hai bản sao.
    const canRetry =
      response.status === 429 || RATE_LIMITS.includes(reason) || (response.status >= 500 && method === "GET");
    if (canRetry && attempt < MAX_RETRIES) {
      await wait(1000 * 2 ** attempt + Math.random() * 500, signal);
      continue;
    }
    if (FATAL_REASONS[reason]) throw new FatalError(FATAL_REASONS[reason]);
    throw new Error(REASONS[reason] ?? `Google Drive báo lỗi ${response.status}: ${error?.message ?? "không rõ"}`);
  }
}

const path = (id) => `/files/${encodeURIComponent(id)}`;

export const getFile = (source, signal) =>
  call(path(source.id), { source, signal, query: { fields: FILE_FIELDS } });

export const shortcutTarget = ({ shortcutDetails }) => ({
  id: shortcutDetails.targetId,
  resourceKey: shortcutDetails.targetResourceKey,
});

export async function assertWritableFolder(id, signal) {
  const folder = await call(path(id), {
    signal,
    query: { fields: "trashed,capabilities(canAddChildren)" },
  }).catch((error) => {
    if (error.message === REASONS.notFound) return null;
    throw error;
  });
  if (!folder || folder.trashed || !folder.capabilities.canAddChildren) {
    throw new Error("Không lưu được vào thư mục đã chọn. Hãy chọn nơi lưu khác.");
  }
}

async function list(source, filter, fields, signal) {
  const files = [];
  let pageToken;
  do {
    const page = await call("/files", {
      source,
      signal,
      query: {
        q: `'${source.id}' in parents and trashed = false${filter}`,
        fields: `nextPageToken,files(${fields})`,
        orderBy: "name_natural",
        pageSize: "1000",
        includeItemsFromAllDrives: "true",
        ...(pageToken && { pageToken }),
      },
    });
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

export const listChildren = (source, signal) => list(source, "", FILE_FIELDS, signal);
export const listFolders = (id) => list({ id }, ` and mimeType = '${FOLDER}'`, "id,name");

/** Các bản sao đã có trong một thư mục, dạng Map từ ID nguồn sang { id, webViewLink }. */
export async function listCopies(parent, signal) {
  const items = await list({ id: parent }, "", COPY_FIELDS, signal);
  return new Map(items.filter((i) => i.appProperties?.[COPIED_FROM]).map((i) => [i.appProperties[COPIED_FROM], i]));
}

export async function findCopy(sourceId, parent, signal) {
  const filter = ` and appProperties has { key='${COPIED_FROM}' and value='${sourceId}' }`;
  return (await list({ id: parent }, filter, COPY_FIELDS, signal))[0];
}

/** Số byte còn trống, hoặc null nếu tài khoản không giới hạn. */
export async function getFreeSpace(signal) {
  const { storageQuota } = await call("/about", { signal, query: { fields: "storageQuota" } });
  return storageQuota.limit ? Math.max(0, storageQuota.limit - storageQuota.usage) : null;
}

export const copyFile = (source, name, parent, signal) =>
  call(`${path(source.id)}/copy`, {
    source,
    signal,
    method: "POST",
    query: { fields: "id,webViewLink" },
    body: { name, parents: [parent], appProperties: { [COPIED_FROM]: source.id } },
  });

export const createFolder = (name, sourceId, parent, signal) =>
  call("/files", {
    signal,
    method: "POST",
    query: { fields: "id,webViewLink" },
    body: { name, mimeType: FOLDER, parents: [parent], appProperties: { [COPIED_FROM]: sourceId } },
  });
