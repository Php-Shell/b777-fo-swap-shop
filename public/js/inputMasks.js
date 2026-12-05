export function applyCodeMask(input, { allowDash = false, maxLength = 0 } = {}) {
  if (!input || input.dataset.codeMaskReady === "true") return input;
  input.dataset.codeMaskReady = "true";
  input.setAttribute("autocapitalize", "characters");
  input.setAttribute("autocorrect", "off");
  input.setAttribute("spellcheck", "false");
  if (maxLength) input.setAttribute("maxlength", String(maxLength));

  const clean = (value) => {
    let next = String(value || "")
      .toUpperCase()
      .replace(/[\u2013\u2014\u2212]/g, "-");
    next = allowDash ? next.replace(/[^A-Z-]/g, "") : next.replace(/[^A-Z]/g, "");
    return maxLength ? next.slice(0, maxLength) : next;
  };

  const normalize = () => {
    const before = input.value;
    const next = clean(before);
    if (next === before) return;
    const caret = input.selectionStart;
    input.value = next;
    if (typeof caret === "number" && document.activeElement === input) {
      const position = Math.min(caret, next.length);
      input.setSelectionRange(position, position);
    }
  };

  input.addEventListener("input", normalize);
  input.addEventListener("blur", normalize);
  return input;
}

export function applyDestinationMask(input) {
  return applyCodeMask(input, { allowDash: false, maxLength: 3 });
}

export function applyRouteMask(input) {
  return applyCodeMask(input, { allowDash: true });
}
