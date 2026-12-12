let csrfToken = null;
let mutationCount = 0;

function notifyMutationBusy(delta) {
  mutationCount = Math.max(0, mutationCount + delta);
  window.dispatchEvent(
    new CustomEvent("api-mutation-busy", { detail: { count: mutationCount } })
  );
}

export class ApiError extends Error {
  constructor(code, status, payload = null) {
    super(code || "request_failed");
    this.name = "ApiError";
    this.code = code || "request_failed";
    this.status = status;
    this.payload = payload;
  }
}

export function setCsrfToken(value) {
  csrfToken = value || null;
}

export function getCsrfToken() {
  return csrfToken;
}

async function request(path, { method = "GET", body, form, noCsrf = false, headers = {}, __csrfRetried = false } = {}) {
  const isMutation = method !== "GET" && method !== "HEAD";
  if (isMutation) notifyMutationBusy(1);
  try {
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
    if (!__csrfRetried && isMutation && response.status === 403 && payload?.error === "invalid_csrf_token") {
      try {
        const session = await fetch("/api/session", { credentials: "same-origin" }).then((result) =>
          result.ok ? result.json() : null
        );
        if (session?.csrfToken) {
          csrfToken = session.csrfToken;
          return request(path, { method, body, form, noCsrf, headers, __csrfRetried: true });
        }
      } catch {
        // fall through to the error
      }
    }
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent("session-expired"));
    }
    throw new ApiError(payload?.error || `http_${response.status}`, response.status, payload);
  }
  return payload;
  } finally {
    if (isMutation) notifyMutationBusy(-1);
  }
}

function uploadWithProgress(path, form, onProgress) {
  notifyMutationBusy(1);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    if (csrfToken) xhr.setRequestHeader("X-CSRF-Token", csrfToken);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === "function") {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      notifyMutationBusy(-1);
      let payload = null;
      if (xhr.responseText) {
        try {
          payload = JSON.parse(xhr.responseText);
        } catch {
          payload = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload);
        return;
      }
      if (xhr.status === 401) {
        window.dispatchEvent(new CustomEvent("session-expired"));
      }
      reject(new ApiError(payload?.error || `http_${xhr.status}`, xhr.status));
    };
    xhr.onerror = () => {
      notifyMutationBusy(-1);
      reject(new ApiError("network_error", 0));
    };
    xhr.ontimeout = () => {
      notifyMutationBusy(-1);
      reject(new ApiError("network_timeout", 0));
    };
    xhr.send(form);
  });
}

export const api = {
  get: (path) => request(path),
  post: (path, body, options = {}) => request(path, { ...options, method: "POST", body }),
  put: (path, body) => request(path, { method: "PUT", body }),
  del: (path) => request(path, { method: "DELETE" }),
  upload: (path, form) => request(path, { method: "POST", form }),
  uploadWithProgress,
  login: (username, password, client) =>
    request("/api/auth/login", {
      method: "POST",
      body: { username, password, client },
      noCsrf: true
    })
};
