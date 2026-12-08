import { ApiError, api } from "./api.js";
import { clientMetadata } from "./client.js";
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService
} from "/vendor/webauthn/client.js";

export function biometricsSupported() {
  return browserSupportsWebAuthn();
}

export function cancelBiometricPrompt() {
  try {
    WebAuthnAbortService.cancelCeremony();
  } catch {
    // No ceremony is active.
  }
}

export function biometricPlatformAvailable() {
  return platformAuthenticatorIsAvailable();
}

export function biometricAutofillAvailable() {
  return browserSupportsWebAuthnAutofill();
}

export function biometricLabel() {
  const ua = String(navigator.userAgent || "");
  if (/iPhone|iPad|iPod/i.test(ua)) return "Face ID / Touch ID";
  if (/Android/i.test(ua)) return "fingerprint / face unlock";
  return "passkey";
}

function mapCredentialError(error, { mode = "create", hasUsername = false } = {}) {
  if (error instanceof ApiError) return error;
  const code = String(error?.code || "");
  if (code === "ERROR_CEREMONY_ABORTED") return new ApiError("biometric_cancelled", 0);
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return new ApiError("webauthn_credential_exists", 409);
  }
  if (code === "ERROR_INVALID_DOMAIN" || code === "ERROR_INVALID_RP_ID") {
    return new ApiError("webauthn_origin_not_allowed", 0);
  }
  if (code === "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT") {
    return new ApiError("biometric_no_passkey", 0);
  }
  if (code === "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT") {
    return new ApiError("biometric_no_user_verification", 0);
  }
  if (error?.name === "NotAllowedError") {
    if (mode === "get") return new ApiError("biometric_no_passkey", 0);
    return new ApiError("biometric_cancelled", 0);
  }
  if (error?.name === "InvalidStateError") {
    return new ApiError("webauthn_credential_exists", 409);
  }
  if (error?.name === "SecurityError") {
    return new ApiError("webauthn_origin_not_allowed", 0);
  }
  if (error?.name === "NotSupportedError") {
    return new ApiError("biometric_failed", 0);
  }
  return new ApiError("biometric_failed", 0);
}

export async function addBiometric() {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const options = await api.post("/api/auth/webauthn/register/options", {});
  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (error) {
    throw mapCredentialError(error, { mode: "create" });
  }
  const discoverable = response?.clientExtensionResults?.credProps?.rk === true;
  return api.post("/api/auth/webauthn/register/verify", { response, discoverable });
}

export async function loginWithBiometric(username = "") {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const normalized = String(username || "").trim();
  const options = await api.post(
    "/api/auth/webauthn/login/options",
    normalized ? { username: normalized } : {},
    { noCsrf: true }
  );
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (error) {
    throw mapCredentialError(error, { mode: "get", hasUsername: Boolean(normalized) });
  }
  return api.post(
    "/api/auth/webauthn/login/verify",
    normalized
      ? { username: normalized, response, client: clientMetadata() }
      : { response, client: clientMetadata() },
    { noCsrf: true }
  );
}

export async function conditionalBiometricLogin() {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const options = await api.post(
    "/api/auth/webauthn/login/options",
    {},
    { noCsrf: true }
  );
  let response;
  try {
    response = await startAuthentication({
      optionsJSON: options,
      useBrowserAutofill: true
    });
  } catch (error) {
    throw mapCredentialError(error, { mode: "get", hasUsername: false });
  }
  return api.post(
    "/api/auth/webauthn/login/verify",
    { response, client: clientMetadata() },
    { noCsrf: true }
  );
}

export async function testBiometric() {
  if (!biometricsSupported()) throw new ApiError("webauthn_not_supported", 0);
  const options = await api.post("/api/auth/webauthn/test/options", {});
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (error) {
    throw mapCredentialError(error, { mode: "get", hasUsername: true });
  }
  return api.post("/api/auth/webauthn/test/verify", { response });
}

export async function listBiometrics() {
  const data = await api.get("/api/auth/webauthn/credentials");
  return data.credentials || [];
}

export async function removeBiometric(id) {
  return api.del(`/api/auth/webauthn/credentials/${id}`);
}
