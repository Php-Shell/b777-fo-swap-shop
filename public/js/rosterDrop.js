const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ACCEPTED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const MAX_BYTES = 15 * 1024 * 1024;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function acceptsFile(file) {
  return Boolean(
    file &&
      (ACCEPTED_TYPES.has(file.type) || ACCEPTED_EXTENSIONS.test(file.name || "")) &&
      file.size <= MAX_BYTES
  );
}

function setupDrop(drop) {
  const input = document.getElementById(drop.dataset.input);
  if (!input || input.dataset.dropReady === "1") return;
  input.dataset.dropReady = "1";
  const surface = drop.querySelector(".roster-drop-surface");
  const target = drop.querySelector("[data-drop-target]");
  const title = drop.querySelector("[data-drop-title]");
  const hint = drop.querySelector("[data-drop-hint]");
  const fileRow = drop.querySelector("[data-drop-file]");
  const thumb = drop.querySelector("[data-drop-thumb]");
  const name = drop.querySelector("[data-drop-name]");
  const size = drop.querySelector("[data-drop-size]");
  const note = drop.querySelector("[data-drop-note]");
  const remove = drop.querySelector("[data-drop-remove]");
  const form = drop.closest("form");
  const submitButton = form?.querySelector("button[type='submit']");
  const defaultTitle = title.textContent;
  const defaultHint = hint.textContent;
  const defaultNote = note.textContent;
  let objectUrl = null;
  let over = false;

  const setNote = (text, error = false) => {
    note.textContent = text;
    note.classList.toggle("is-error", error);
  };

  const clear = () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    input.value = "";
    fileRow.hidden = true;
    thumb.style.backgroundImage = "";
    name.textContent = "";
    size.textContent = "";
    drop.classList.remove("is-ready");
    target.classList.remove("has-file");
    title.textContent = defaultTitle;
    hint.textContent = defaultHint;
    setNote(defaultNote);
  };

  const showFile = (file) => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(file);
    thumb.style.backgroundImage = `url("${objectUrl}")`;
    name.textContent = file.name;
    size.textContent = `${formatSize(file.size)} · ready`;
    fileRow.hidden = false;
    drop.classList.add("is-ready");
    target.classList.add("has-file");
    title.textContent = "Screenshot ready";
    hint.textContent = "Click the card to choose a different image";
    setNote("1 image selected · PNG, JPG or WEBP");
  };

  const autoSubmit = () => {
    if (!form || form.id !== "personalUploadForm") return;
    if (submitButton?.disabled) return;
    requestAnimationFrame(() => {
      if (!form.isConnected) return;
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    });
  };

  const useFile = (file, { multiple = false } = {}) => {
    if (!file) {
      clear();
      return false;
    }
    if (!acceptsFile(file)) {
      input.value = "";
      clear();
      setNote("Choose one PNG, JPG or WEBP image up to 15 MB.", true);
      return false;
    }
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    showFile(file);
    if (multiple) setNote("One screenshot at a time was used.");
    autoSubmit();
    return true;
  };

  target.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) {
      clear();
      return;
    }
    useFile(file, { multiple: input.files.length > 1 });
  });
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    clear();
    target.focus();
  });
  drop.addEventListener("dragenter", (event) => {
    event.preventDefault();
    over = true;
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    over = true;
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragleave", (event) => {
    if (drop.contains(event.relatedTarget)) return;
    over = false;
    drop.classList.remove("is-over");
  });
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    over = false;
    drop.classList.remove("is-over");
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    useFile(files[0], { multiple: files.length > 1 });
  });
  form?.addEventListener("reset", () => setTimeout(clear, 0));

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  drop.addEventListener("pointermove", (event) => {
    if (reduceMotion) return;
    const rect = drop.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    surface.style.setProperty("--drop-ry", `${(px - 0.5) * 7}deg`);
    surface.style.setProperty("--drop-rx", `${(0.5 - py) * 6}deg`);
    surface.style.setProperty("--drop-glow-x", `${px * 100}%`);
    surface.style.setProperty("--drop-glow-y", `${py * 100}%`);
  });
  drop.addEventListener("pointerleave", () => {
    surface.style.setProperty("--drop-ry", "0deg");
    surface.style.setProperty("--drop-rx", "0deg");
    surface.style.setProperty("--drop-glow-x", "50%");
    surface.style.setProperty("--drop-glow-y", "50%");
    if (over) drop.classList.remove("is-over");
    over = false;
  });
}

export function initRosterDrops() {
  for (const drop of document.querySelectorAll("[data-roster-drop]")) setupDrop(drop);
}
