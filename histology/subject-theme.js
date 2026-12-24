(() => {
  const button = document.getElementById("subjectTheme");
  const root = document.documentElement;

  function apply(theme) {
    root.dataset.theme = theme === "dark" ? "dark" : "light";
    const label = root.dataset.theme === "dark" ? "浅色" : "深色";
    const sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = "模式主题";
    button.replaceChildren(label, sr);
  }

  try {
    const saved = localStorage.getItem("portal_theme");
    const quiz = saved ? null : JSON.parse(localStorage.getItem("histology_quiz_memory_v1"));
    apply(saved || quiz?.prefs?.theme);
  } catch {
    apply("light");
  }

  button.addEventListener("click", () => {
    apply(root.dataset.theme === "dark" ? "light" : "dark");
    try {
      localStorage.setItem("portal_theme", root.dataset.theme);
    } catch {}
  });
})();
