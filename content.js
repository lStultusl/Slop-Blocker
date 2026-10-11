const DEBUG = true;
const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]'; // your working selector
const LABEL = /ai[- ]?(modified|generated)|made with ai/i;

const idFrom = s => (s || "").match(/\/pin\/(\d+)/)?.[1];

let blocked = new Set();
chrome.storage.local.get("blocked").then(d => {
  blocked = new Set(d.blocked || []);
  scan();
});

// find the smallest element whose own text contains the label
function findLabel() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (LABEL.test(walker.currentNode.nodeValue)) return walker.currentNode.parentElement;
  }
  return null;
}

function scan() {
  const pageId = idFrom(location.pathname); // set only while a pin is open

  // 1. learn: if the open pin shows the label, remember its ID
  if (pageId && !blocked.has(pageId)) {
    const el = findLabel();
    if (el) {
      if (DEBUG) console.log("LABEL FOUND on pin", pageId, el, "|", el.textContent.slice(0, 100));
      blocked.add(pageId);
      chrome.storage.local.set({ blocked: [...blocked] });
    }
  }

  // 2. hide: any tile linking to a remembered pin, except the one that's open
  document.querySelectorAll('a[href*="/pin/"]').forEach(a => {
    const id = idFrom(a.getAttribute("href"));
    if (!id || id === pageId || !blocked.has(id)) return;
    (a.closest(PIN_SELECTOR) || a).classList.add("ai-blocked");
  });
}

// debounce, so scrolling doesn't trigger a full-page text walk on every DOM change
let timer;
new MutationObserver(() => {
  clearTimeout(timer);
  timer = setTimeout(scan, 300);
}).observe(document.body, { childList: true, subtree: true });