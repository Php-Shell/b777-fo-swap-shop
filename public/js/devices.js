import { api } from "./api.js";
import { badge, clear, el, errorText, formatDateTime, relativeTime } from "./ui.js";

export async function refreshDevices() {
  const list = document.getElementById("devicesList");
  const errorNode = document.getElementById("devicesError");
  if (!list) return;
  try {
    const data = await api.get("/api/auth/devices");
    clear(list);
    if (errorNode) errorNode.textContent = "";
    const devices = data.devices || [];
    if (!devices.length) {
      list.appendChild(
        el("p", { class: "fine-print", text: "No active devices found. Sign in again to refresh this list." })
      );
      return;
    }
    for (const device of devices) {
      list.appendChild(
        el(
          "div",
          { class: "account-item" },
          el(
            "div",
            { class: "account-meta" },
            el("strong", { text: `${device.deviceName} · ${device.deviceType}` }),
            el("span", { text: `${device.browser} · ${device.os}` }),
            el("span", {
              class: "fine-print",
              text: `Last seen ${relativeTime(device.lastSeenAt)} · Signed in ${formatDateTime(device.createdAt)}`
            })
          ),
          device.current ? badge("This device", "fit") : null
        )
      );
    }
  } catch (error) {
    clear(list);
    list.appendChild(el("p", { class: "fine-print", text: errorText(error) }));
  }
}
