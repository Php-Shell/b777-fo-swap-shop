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
