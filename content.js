// Runs in the extension's isolated world, once the page has loaded.
// Job: hide any tiles for pins the hook removed that still show up in the grid.
// It only sees the DOM, so it learns which pins to hide from page-hook.js via postMessage.

const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]';
const PIN_LINK = 'a[href*="/pin/"]';
const MSG_REMOVED = "pin-ai-blocker";
const MSG_READY = "pin-ai-blocker-ready";

const flaggedIds = new Set();

const pinIdFromUrl = url => (url || "").match(/\/pin\/(\d+)/)?.[1];

// Hides the tile for one pin link, if that pin is flagged (never the pin you have open).
function hideIfFlagged(link) {
  const id = pinIdFromUrl(link.getAttribute("href"));
  const isOpenPin = id === pinIdFromUrl(location.pathname);
  if (!id || isOpenPin || !flaggedIds.has(id)) return;
  (link.closest(PIN_SELECTOR) || link).classList.add("ai-blocked");
}

// A new batch of flagged IDs arrived: look up just their tiles.
function onFlaggedIds(ids) {
  for (const id of ids) {
    flaggedIds.add(String(id));
    document.querySelectorAll(`a[href*="/pin/${id}"]`).forEach(hideIfFlagged);
  }
}

// Tiles that appear later: check only the newly added nodes, once per frame, so scrolling stays smooth.
const addedNodes = new Set();
let checkScheduled = false;

function checkAddedNodes() {
  checkScheduled = false;
  for (const node of addedNodes) {
    if (node.matches?.(PIN_LINK)) hideIfFlagged(node);
    node.querySelectorAll?.(PIN_LINK).forEach(hideIfFlagged);
  }
  addedNodes.clear();
}

new MutationObserver(mutations => {
  if (!flaggedIds.size) return;
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node.nodeType === 1) addedNodes.add(node);
    }
  }
  if (!checkScheduled) {
    checkScheduled = true;
    requestAnimationFrame(checkAddedNodes);
  }
}).observe(document.body, { childList: true, subtree: true });

window.addEventListener("message", event => {
  if (event.source === window && event.data?.source === MSG_REMOVED) onFlaggedIds(event.data.ids);
});

// Ask the hook to resend anything it announced before this script loaded.
window.postMessage({ source: MSG_READY }, "*");