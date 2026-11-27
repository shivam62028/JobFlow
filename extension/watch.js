(() => {
  let last = "";
  let timer;
  function check() {
    const { confirmed, job } = globalThis.scanJobFlowPage();
    const snapshot = JSON.stringify({ confirmed, job, page: location.href });
    if (snapshot === last || (!confirmed && (!job.role || !job.company)))
      return;
    last = snapshot;
    chrome.runtime
      .sendMessage({ type: confirmed ? "confirmed" : "posting", job })
      .catch(() => {});
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(check, 350);
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "aria-hidden"],
  });
  addEventListener("pageshow", schedule);
  addEventListener("popstate", schedule);
  schedule();
})();
