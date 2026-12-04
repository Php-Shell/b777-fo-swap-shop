let csrfToken = null;

export class ApiError extends Error {
  constructor(code, status) {
    super(code || "request_failed");
    this.name = "ApiError";
    this.code = code || "request_failed";
    this.status = status;
  }
}

export function setCsrfToken(value) {
  csrfToken = value || null;
}

export function getCsrfToken() {
  return csrfToken;
}

async function request(path, { method = "GET", body, form, noCsrf = false, headers = {} } = {}) {
  const options = {
    method,
    credentials: "same-origin",
    headers: { Accept: "application/json", ...headers }
  };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  if (form) options.body = form;
  if (!noCsrf && method !== "GET" && method !== "HEAD" && csrfToken) {
    options.headers["X-CSRF-Token"] = csrfToken;
  }
  let response;
  const retryable = method === "GET";
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(path, options);
    } catch {
      if (retryable && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
        continue;
      }
      throw new ApiError("network_error", 0);
    }
    if (retryable && [502, 503, 504].includes(response.status) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      continue;
    }
    break;
  }
  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent("session-expired"));
    }
    throw new ApiError(payload?.error || `http_${response.status}`, response.status);
  }
  return payload;
}

export const api = {
  get: (path) => request(path),
  post: (path, body, options = {}) => request(path, { ...options, method: "POST", body }),
  put: (path, body) => request(path, { method: "PUT", body }),
  del: (path) => request(path, { method: "DELETE" }),
  upload: (path, form) => request(path, { method: "POST", form }),
  login: (username, password, client) =>
    request("/api/auth/login", {
      method: "POST",
      body: { username, password, client },
      noCsrf: true
    })
};
