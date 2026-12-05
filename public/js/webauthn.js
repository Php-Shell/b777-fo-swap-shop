import { ApiError, api } from "./api.js";
import { clientMetadata } from "./client.js";

function base64urlToBytes(value) {
  const text = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function bytesToBase64url(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function mapCredentialError(error, { mode = "create" } = {}) {
  if (error instanceof ApiError) return error;
  if (error?.name === "NotAllowedError") {
    return new ApiError(mode === "get" ? "biometric_no_passkey" : "biometric_cancelled", 0);
  }
  if (error?.name === "InvalidStateError") return new ApiError("webauthn_credential_exists", 409);
  if (error?.name === "SecurityError") return new ApiError("webauthn_origin_not_allowed", 0);
  if (error?.name === "NotSupportedError") return new ApiError("biometric_failed", 0);
  return new ApiError("biometric_failed", 0);
}

export function biometricsSupported() {
  return Boolean(
    typeof window !== "undefined" &&
      window.PublicKeyCredential &&
      navigator.credentials &&
      typeof navigator.credentials.create === "function" &&
      typeof navigator.credentials.get === "function"
  );
}

export async function addBiometric() {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const options = await api.post("/api/auth/webauthn/register/options", {});
  const publicKey = {
    ...options,
    challenge: base64urlToBytes(options.challenge),
    user: { ...options.user, id: base64urlToBytes(options.user.id) },
    excludeCredentials: (options.excludeCredentials || []).map((credential) => ({
      ...credential,
      id: base64urlToBytes(credential.id)
    }))
  };
  let credential;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (error) {
    throw mapCredentialError(error, { mode: "create" });
  }
  if (!credential) throw new ApiError("biometric_failed", 0);
  const response = {
    id: credential.id,
    rawId: bytesToBase64url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bytesToBase64url(credential.response.clientDataJSON),
      attestationObject: bytesToBase64url(credential.response.attestationObject),
      transports:
        typeof credential.response.getTransports === "function"
          ? credential.response.getTransports()
          : []
    },
    clientExtensionResults:
      typeof credential.getClientExtensionResults === "function"
        ? credential.getClientExtensionResults()
        : {}
  };
  return api.post("/api/auth/webauthn/register/verify", { response });
}

export async function loginWithBiometric(username = "") {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const options = await api.post(
    "/api/auth/webauthn/login/options",
    username ? { username } : {},
    { noCsrf: true }
  );
  const publicKey = {
    ...options,
    challenge: base64urlToBytes(options.challenge),
    allowCredentials: (options.allowCredentials || []).map((credential) => ({
      ...credential,
      id: base64urlToBytes(credential.id)
    }))
  };
  let credential;
  try {
    credential = await navigator.credentials.get({ publicKey });
  } catch (error) {
    throw mapCredentialError(error, { mode: "get" });
  }
  if (!credential) throw new ApiError("biometric_failed", 0);
  const response = {
    id: credential.id,
    rawId: bytesToBase64url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bytesToBase64url(credential.response.clientDataJSON),
      authenticatorData: bytesToBase64url(credential.response.authenticatorData),
      signature: bytesToBase64url(credential.response.signature),
      userHandle: credential.response.userHandle
        ? bytesToBase64url(credential.response.userHandle)
        : undefined
    },
    clientExtensionResults:
      typeof credential.getClientExtensionResults === "function"
        ? credential.getClientExtensionResults()
        : {}
  };
  return api.post(
    "/api/auth/webauthn/login/verify",
    username
      ? { username, response, client: clientMetadata() }
      : { response, client: clientMetadata() },
    { noCsrf: true }
  );
}

export async function listBiometrics() {
  const data = await api.get("/api/auth/webauthn/credentials");
  return data.credentials || [];
}

export async function removeBiometric(id) {
  return api.del(`/api/auth/webauthn/credentials/${id}`);
}
