const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]';
const AI_TYPES = new Set([11, 12, 16, 17, 18]);
const LINK = 'a[href*="/pin/"]';
const idFrom = s => (s || "").match(/\/pin\/(\d+)/)?.[1];
const flagged = new Set();

// hide one tile if its pin is flagged (never the pin that's currently open)
let relayoutTimer;
function relayout() {
  clearTimeout(relayoutTimer);
  relayoutTimer = setTimeout(() => window.dispatchEvent(new Event("resize")), 200);
}

function tag(a) {
  const id = idFrom(a.getAttribute("href"));
  if (!id || !flagged.has(id) || id === idFrom(location.pathname)) return;
  const tile = a.closest(PIN_SELECTOR) || a;
  if (tile.classList.contains("ai-blocked")) return;
  tile.classList.add("ai-blocked");
  relayout();
}

// new flagged IDs: look up only their tiles instead of scanning the whole page
function addIds(ids) {
  ids.forEach(id => {
    flagged.add(String(id));
    document.querySelectorAll(`a[href*="/pin/${id}"]`).forEach(tag);
  });
}

// first batch of pins is embedded in the page, not fetched
function readInitialProps() {
  const el = document.getElementById("__PWS_INITIAL_PROPS__");
  if (!el || !el.textContent.includes("digital_media_source_type")) return;
  try {
    const found = [];
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.id && AI_TYPES.has(n.digital_media_source_type)) found.push(String(n.id));
      for (const k in n) walk(n[k]);
    })(JSON.parse(el.textContent));
    addIds(found);
  } catch {}
}

// tiles that appear after their ID is already flagged: check only the added nodes
const pending = new Set();
let queued = false;

function flush() {
  queued = false;
  for (const n of pending) {
    if (n.matches?.(LINK)) tag(n);
    n.querySelectorAll?.(LINK).forEach(tag);
  }
  pending.clear();
}

// Checks newly loaded tiles for flagged IDs.
new MutationObserver(muts => {
  if (!flagged.size) return;
  for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) pending.add(n);
  if (!queued) { queued = true; requestAnimationFrame(flush); }
}).observe(document.body, { childList: true, subtree: true });

window.addEventListener("message", e => {
  if (e.source !== window || e.data?.source !== "pin-ai-blocker") return;
  addIds(e.data.ids);
});

readInitialProps();
window.postMessage({ source: "pin-ai-blocker-ready" }, "*");