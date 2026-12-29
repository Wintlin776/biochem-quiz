(() => {
  "use strict";
  const script = document.currentScript;
  const current = script.dataset.release;
  if (!current || !/^https?:$/.test(location.protocol)) return;

  const url = new URL("version.json", script.src);
  let busy = false;
  let notified = false;

  function notify() {
    const bar = document.createElement("aside");
    bar.className = "release-notice";
    bar.setAttribute("aria-label", "版本更新");
    bar.innerHTML = '<span role="status">有新版本可用</span><button type="button">刷新页面</button><button type="button">稍后</button>';
    const [reload, later] = bar.querySelectorAll("button");
    reload.onclick = () => location.reload();
    later.onclick = () => bar.remove();
    document.body.appendChild(bar);
  }

  async function check() {
    if (busy || notified || document.hidden) return;
    busy = true;
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) return;
      const { version } = await response.json();
      if (typeof version === "string" && version && version !== current) {
        notify();
        notified = true;
        clearInterval(timer);
      }
    } catch {
      // Connectivity failures must not interrupt a study session.
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
  window.addEventListener("pageshow", event => { if (event.persisted) check(); });
})();
