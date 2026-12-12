(function () {
  try {
    var stored = localStorage.getItem("swap_theme");
    var systemDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var query = new URLSearchParams(location.search).get("theme");
    var theme =
      query === "light" || query === "dark"
        ? query
        : stored === "light" || stored === "dark"
          ? stored
          : systemDark
            ? "dark"
            : "light";
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
  } catch (error) {
    document.documentElement.setAttribute("data-theme", "light");
  }
})();
