const ID = /^[A-Za-z0-9_-]{15,}$/;

/** Đọc link Drive/Docs. Trả về { id, resourceKey } hoặc null nếu không nhận ra. */
export function parseDriveLink(text) {
  const input = text.trim();
  if (ID.test(input)) return { id: input, resourceKey: null };

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (!["drive.google.com", "docs.google.com"].includes(url.hostname)) return null;

  // Dạng /d/e/... là trang đã xuất bản lên web, không chứa ID của file gốc.
  const fromPath = url.pathname.match(/\/(?:d|folders)\/([^/]+)/)?.[1];
  const id = fromPath ?? url.searchParams.get("id");
  if (!id || !ID.test(id)) return null;
  return { id, resourceKey: url.searchParams.get("resourcekey") };
}

/** Đọc nhiều link cách nhau bởi khoảng trắng hoặc xuống dòng, bỏ link trùng. */
export function parseDriveLinks(text) {
  const links = new Map();
  const invalid = [];
  for (const part of text.split(/\s+/).filter(Boolean)) {
    const link = parseDriveLink(part);
    if (link) links.set(link.id, link);
    else invalid.push(part);
  }
  return { links: [...links.values()], invalid };
}
