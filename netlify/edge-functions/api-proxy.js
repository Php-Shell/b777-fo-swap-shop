/**
 * Same-origin API proxy for the Netlify-hosted frontend.
 *
 * Netlify cannot run this project's Node server, SQLite queue, local
 * PaddleOCR/OpenCV worker, or WhatsApp worker. The Docker backend remains on
 * an always-on HTTPS host; this edge function forwards only HTTP API traffic,
 * including cookies and streaming SSE responses.
 */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length"
]);

function backendOrigin() {
  try {
    return globalThis.Netlify?.env?.get?.("BACKEND_URL") || Deno.env.get("BACKEND_URL") || "";
  } catch {
    return "";
  }
}

export default async (request, context) => {
  const rawBackend = backendOrigin().trim();
  if (!rawBackend) {
    return json(503, {
      error: "backend_not_configured",
      message: "Set BACKEND_URL in Netlify site environment variables."
    });
  }
  let backend;
  try {
    backend = new URL(rawBackend);
  } catch {
    return json(503, { error: "backend_url_invalid" });
  }
  if (!["https:", "http:"].includes(backend.protocol)) {
    return json(503, { error: "backend_url_invalid" });
  }
  if (backend.protocol === "http:" && !["localhost", "127.0.0.1"].includes(backend.hostname)) {
    return json(503, { error: "backend_url_must_use_https" });
  }

  const incoming = new URL(request.url);
  const target = new URL(backend.toString());
  const basePath = target.pathname.replace(/\/$/, "");
  target.pathname = `${basePath}${incoming.pathname}`;
  target.search = incoming.search;

  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  headers.set("x-forwarded-host", incoming.host);
  headers.set("x-forwarded-proto", "https");
  if (context?.ip) headers.set("x-forwarded-for", context.ip);
  const clientIp =
    request.headers.get("x-nf-client-connection-ip") || context?.ip || "";
  headers.delete("x-crewsouk-client-ip");
  if (clientIp) headers.set("x-crewsouk-client-ip", clientIp);

  const init = {
    method: request.method,
    headers,
    redirect: "manual"
  };
  if (!["GET", "HEAD"].includes(request.method)) {
    init.body = request.body;
    init.duplex = "half";
  }

  let response;
  try {
    response = await fetch(target, init);
  } catch {
    return json(502, { error: "backend_unreachable" });
  }

  const responseHeaders = new Headers(response.headers);
  responseHeaders.set("Cache-Control", responseHeaders.get("Cache-Control") || "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders
  });
};

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
