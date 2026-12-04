const DEVICE_KEY = "swap_device_id";

function deviceId() {
  try {
    let value = localStorage.getItem(DEVICE_KEY);
    if (!value) {
      value =
        typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
              byte.toString(16).padStart(2, "0")
            ).join("");
      localStorage.setItem(DEVICE_KEY, value);
    }
    return value;
  } catch {
    return "";
  }
}

export function clientMetadata() {
  const nav = window.navigator;
  return {
    deviceId: deviceId(),
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    language: nav.language || "",
    platform: nav.userAgentData?.platform || nav.platform || "",
    touch: nav.maxTouchPoints > 0
  };
}
