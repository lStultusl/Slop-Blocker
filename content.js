const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]'; // your working selector
const idFrom = s => (s || "").match(/\/pin\/(\d+)/)?.[1];
const flagged = new Set();

window.addEventListener("message", e => {
  if (e.source !== window || e.data?.source !== "pin-ai-blocker") return;
  e.data.ids.forEach(id => flagged.add(String(id)));
  scan();
});

function scan() {
  const pageId = idFrom(location.pathname); // never hide the pin that's open
  document.querySelectorAll('a[href*="/pin/"]').forEach(a => {
    const id = idFrom(a.getAttribute("href"));
    if (!id || id === pageId || !flagged.has(id)) return;
    (a.closest(PIN_SELECTOR) || a).classList.add("ai-blocked");
  });
}

let timer;
new MutationObserver(() => {
  clearTimeout(timer);
  timer = setTimeout(scan, 200);
}).observe(document.body, { childList: true, subtree: true });