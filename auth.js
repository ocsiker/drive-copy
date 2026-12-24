// launchWebAuthFlow không phụ thuộc vào tài khoản đăng nhập trong Chrome như getAuthToken.
// Cần quyền "drive" đầy đủ để đọc được một link chia sẻ bất kỳ.
const SCOPE = "https://www.googleapis.com/auth/drive";

export const redirectUri = () => chrome.identity.getRedirectURL();

export async function getClientId() {
  return (await chrome.storage.local.get("clientId")).clientId ?? "";
}

export async function setClientId(clientId) {
  await chrome.storage.local.set({ clientId });
  await clearToken();
}

export const clearToken = () => chrome.storage.session.remove("token");

let pendingToken = null;

/** Các file chép song song dùng chung một lần đăng nhập. */
export function getToken() {
  pendingToken ??= loadToken().finally(() => { pendingToken = null; });
  return pendingToken;
}

async function loadToken() {
  const { token } = await chrome.storage.session.get("token");
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  try {
    return await requestToken(false);
  } catch {
    return requestToken(true);
  }
}

async function requestToken(interactive) {
  const state = crypto.randomUUID();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: await getClientId(),
    redirect_uri: redirectUri(),
    response_type: "token",
    scope: SCOPE,
    state,
    ...(interactive ? {} : { prompt: "none" }),
  });

  let result;
  try {
    result = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive });
  } catch (error) {
    throw new Error(`Chưa đăng nhập được Google (${error.message}).`);
  }
  const params = new URLSearchParams(new URL(result).hash.slice(1));
  if (params.get("state") !== state) throw new Error("Phản hồi đăng nhập không hợp lệ. Hãy thử lại.");
  if (!params.get("access_token")) {
    throw new Error(`Google từ chối đăng nhập (${params.get("error") ?? "không rõ lý do"}).`);
  }
  if (!(params.get("scope") ?? "").split(" ").includes(SCOPE)) {
    throw new Error("Bạn chưa cho phép quyền Google Drive. Hãy thử lại và đánh dấu quyền này.");
  }
  const value = params.get("access_token");
  await chrome.storage.session.set({
    token: { value, expiresAt: Date.now() + Number(params.get("expires_in")) * 1000 },
  });
  return value;
}
