window.__deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  window.__deferredInstallPrompt = event;
  window.dispatchEvent(new Event("install-prompt-ready"));
});
