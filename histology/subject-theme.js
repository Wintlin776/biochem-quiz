(() => {
  const button = document.getElementById("subjectTheme");
  if (!button) return;

  if (window.QuizTheme && typeof window.QuizTheme.applyTheme === "function") {
    window.QuizTheme.applyTheme(window.QuizTheme.getTheme());
  }

  button.addEventListener("click", () => {
    if (window.QuizTheme && typeof window.QuizTheme.toggleTheme === "function") {
      window.QuizTheme.toggleTheme();
      return;
    }
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("portal_theme", next); } catch {}
  });
})();
