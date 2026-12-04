export function passwordProblem(value) {
  const password = String(value || "");
  if (password.length < 8) return "Use at least 8 characters.";
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "Use at least one letter and one number.";
  }
  return "";
}

export function enhancePasswordFields() {
  for (const input of document.querySelectorAll('input[type="password"]')) {
    if (input.closest(".password-field")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "password-field";
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "password-toggle";
    button.setAttribute("aria-label", "Show password");
    const icon = document.createElement("img");
    icon.src = "/icons-eye.svg";
    icon.alt = "";
    icon.width = 20;
    icon.height = 20;
    button.appendChild(icon);
    button.addEventListener("click", () => {
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      icon.src = showing ? "/icons-eye.svg" : "/icons-eye-slash.svg";
      const label = showing ? "Show password" : "Hide password";
      button.setAttribute("aria-label", label);
      button.title = label;
    });
    wrapper.appendChild(button);
  }
}
