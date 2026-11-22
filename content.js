// Runs in the extension's isolated world, from document_start.
// Jobs:
//   1. Pass the user's settings to page-hook.js (which can't read extension storage).
//   2. Hide leftover tiles for pins the hook removed from the data.
//   3. Optional detector: blur tiles whose image the Detectra model scores as AI-generated.
// Needs defaults.js loaded before it (see manifest).

document.documentElement.setAttribute("data-pab-content", "started");
window.addEventListener("error", e => {
  document.documentElement.setAttribute("data-pab-error", `${e.message} @ ${(e.filename || "").split("/").pop()}:${e.lineno}`);
});

const PAB_DEFAULTS = { enabled: true, hideAI: true, hideAds: true, hideLoose: false, detector: false, threshold: 0.65 }; // keep in sync with defaults.js
// ---------- Constants ----------
const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]';
const PIN_LINK = 'a[href*="/pin/"]';

const MSG_REMOVED = "pin-ai-blocker";              // hook -> here: pin IDs it removed
const MSG_SETTINGS = "pin-ai-blocker-settings";    // here -> hook: current settings
const SETTINGS_MIRROR_KEY = "pinAiBlockerSettings"; // localStorage copy so the hook can read it instantly

const CACHE_KEY = "detectorCache";
const CACHE_LIMIT = 4000;      // scores remembered
const CLASSIFY_SIZE = "474x";  // pin image size sent to the model (Pinterest serves several)
const MAX_PARALLEL = 2;        // images scored at once
const NEAR_PX = 800;           // only score tiles this close to the screen
const MIN_IMAGE_PX = 100;      // ignore small images (avatars, icons)
const MAX_TILE_PX = 700;       // grid tiles are narrow; the big open-pin view is not

let settings = { ...PAB_DEFAULTS };
const detectorOn = () => settings.enabled && settings.detector;
const pinIdFromUrl = url => (url || "").match(/\/pin\/(\d+)/)?.[1];

// ---------- Settings ----------
const FILTER_KEYS = ["enabled", "hideAI", "hideAds", "hideLoose"]; // the settings page-hook.js acts on

// What page-hook.js started this page load with: it reads the same localStorage copy.
// Read it now, before publishSettings() overwrites it.
let hookStartedWith = { ...PAB_DEFAULTS };
try {
  Object.assign(hookStartedWith, JSON.parse(localStorage.getItem(SETTINGS_MIRROR_KEY) || "{}"));
} catch {}

function publishSettings() {
  try { localStorage.setItem(SETTINGS_MIRROR_KEY, JSON.stringify(settings)); } catch {}
  window.postMessage({ source: MSG_SETTINGS, settings }, "*");
}

function loadSettings() {
  return chrome.storage.local.get(PAB_DEFAULTS).then(stored => {
    settings = stored;
    publishSettings();
  });
}

// page-hook.js can only read the localStorage copy at startup. If that copy was out of date
// (first run, a reinstall, or a setting changed while no Pinterest tab was open), it started
// with the wrong filters and may already have removed (or kept) pins. The copy is fixed by now,
// so reload once. Reloads at most once per combination of settings in a tab, so it can't loop.
function reloadIfHookWasStale() {
  if (FILTER_KEYS.every(key => hookStartedWith[key] === settings[key])) return false;
  const signature = FILTER_KEYS.map(key => settings[key]).join();
  try {
    if (sessionStorage.getItem("pabReloadedFor") === signature) return false;
    sessionStorage.setItem("pabReloadedFor", signature);
  } catch {}
  location.reload();
  return true;
}

// ---------- Part 1: hide leftover tiles for pins the hook removed ----------
const flaggedIds = new Set();

// Hides the tile for one pin link, if that pin is flagged (never the pin you have open).
function hideIfFlagged(link) {
  const id = pinIdFromUrl(link.getAttribute("href"));
  const isOpenPin = id === pinIdFromUrl(location.pathname);
  if (!id || isOpenPin || !flaggedIds.has(id)) return;
  (link.closest(PIN_SELECTOR) || link).classList.add("ai-blocked");
}

function onRemovedIds(ids) {
  for (const id of ids) {
    flaggedIds.add(String(id));
    document.querySelectorAll(`a[href*="/pin/${id}"]`).forEach(hideIfFlagged);
  }
}

// ---------- Tile helpers ----------
// A tile can be nested inside another matching element; always work on the outermost one.
function outerTile(el) {
  let tile = el;
  let parent;
  while ((parent = tile.parentElement?.closest(PIN_SELECTOR))) tile = parent;
  return tile;
}

// The pin's main picture: the biggest Pinterest image in the tile.
function mainImageOf(tile) {
  let best = null;
  for (const img of tile.querySelectorAll("img")) {
    const src = img.currentSrc || img.src;
    if (!src.includes("pinimg.com") || img.clientWidth < MIN_IMAGE_PX) continue;
    if (!best || img.clientWidth > best.clientWidth) best = img;
  }
  return best;
}

function isNear(tile) {
  const rect = tile.getBoundingClientRect();
  return rect.bottom > -NEAR_PX && rect.top < innerHeight + NEAR_PX;
}

// ---------- Part 2: the detector ----------
const cache = new Map();    // pin key -> probability the image is AI-generated
const failed = new Set();   // keys that errored this page load (not retried)
const revealed = new Set(); // keys you clicked to reveal this session
const queue = [];
const queued = new Set();
let running = 0;

function mark(tile, img, prob) {
  tile.classList.add("pab-suspect");
  img.classList.add("pab-blur");
  tile.title = `Possibly AI-generated (${Math.round(prob * 100)}%). Click to reveal.`;
}

function unmark(tile) {
  if (tile.classList.contains("pab-suspect")) tile.removeAttribute("title");
  tile.classList.remove("pab-suspect");
  tile.querySelectorAll(".pab-blur").forEach(img => img.classList.remove("pab-blur"));
}

function applyScore(tile, img, key, prob) {
  if (prob >= settings.threshold && !revealed.has(key)) mark(tile, img, prob);
  else unmark(tile);
  tile.dataset.pabScore = prob.toFixed(2); // read by the optional score badges in content.css
}

const DEBUG = true; // temporary
const stats = {
  detectorOff: 0, alreadyHidden: 0, tooWide: 0, noImage: 0, openPin: 0,
  cacheHit: 0, notNearYet: 0, alreadyQueuedOrFailed: 0, queued: 0,
  jobsDropped: 0, jobsOk: 0, jobsFailed: 0, lastError: ""
};
const count = name => { stats[name]++; };

// Decides what to do with one tile: show a cached verdict, or queue it for scoring.
function consider(tile) {
  if (!detectorOn()) return count("detectorOff");
  if (!tile.isConnected || tile.classList.contains("ai-blocked")) return count("alreadyHidden");
  if (tile.clientWidth > MAX_TILE_PX) return count("tooWide");

  const img = mainImageOf(tile);
  if (!img) return count("noImage");

  const key = pinIdFromUrl(tile.querySelector(PIN_LINK)?.getAttribute("href")) || img.currentSrc || img.src;
  if (key === pinIdFromUrl(location.pathname)) return count("openPin"); // never touch the pin you have open

  // Pinterest reuses tile elements for different pins, so reset if this one changed.
  if (tile.dataset.pabKey !== key) {
    unmark(tile);
    tile.dataset.pabKey = key;
    delete tile.dataset.pabScore;
  }

  if (cache.has(key)) { count("cacheHit"); return applyScore(tile, img, key, cache.get(key)); }
  if (!isNear(tile)) return count("notNearYet"); // scored later, when it scrolls close
  if (queued.has(key) || failed.has(key)) return count("alreadyQueuedOrFailed");

  queued.add(key);
  queue.push({ tile, img, key });
  count("queued");
  pump();
}


function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.pop(); // newest first: what you're scrolling toward matters most
    running++;
    runJob(job).finally(() => {
      running--;
      queued.delete(job.key);
      pump();
    });
  }
}

async function runJob({ tile, img, key }) {
  const stillWanted = detectorOn() && tile.isConnected && tile.dataset.pabKey === key && isNear(tile);
  if (!stillWanted) return count("jobsDropped");

  const original = img.currentSrc || img.src;
  const resized = original.replace(/\/\d+x(?:\d+)?(?:_RS)?\//, `/${CLASSIFY_SIZE}/`);

  let result = await classify(resized);
  if (result?.prob === undefined && resized !== original) result = await classify(original);
  if (result?.prob === undefined) {
    stats.lastError = JSON.stringify(result ?? "no reply").slice(0, 200);
    failed.add(key);
    return count("jobsFailed");
  }

  count("jobsOk");
  cache.set(key, Math.round(result.prob * 1000) / 1000);
  saveCacheSoon();
  if (tile.dataset.pabKey === key) applyScore(tile, img, key, cache.get(key));
}

// Asks the service worker (which asks the offscreen page, which runs the model).
async function classify(url) {
  try {
    return await Promise.race([
      chrome.runtime.sendMessage({ type: "classify", url }),
      new Promise(resolve => setTimeout(() => resolve({ error: "timed out" }), 30000))
    ]);
  } catch (err) {
    return { error: String(err) }; // for example, the extension was reloaded under this tab
  }
}

// Reveal on first click, open the pin on the second.
document.addEventListener("click", event => {
  const tile = event.target instanceof Element && event.target.closest(".pab-suspect");
  if (!tile) return;
  event.preventDefault();
  event.stopPropagation();
  revealed.add(tile.dataset.pabKey);
  unmark(tile);
}, true);

// Scores survive page refreshes, so already-seen images are judged instantly.
function loadCache() {
  return chrome.storage.local.get({ [CACHE_KEY]: {} }).then(stored => {
    for (const [key, prob] of Object.entries(stored[CACHE_KEY])) cache.set(key, prob);
  });
}

let saveTimer;
function saveCacheSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value); // drop the oldest
    chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries(cache) }).catch(() => {});
  }, 3000);
}

// Re-applies the detector to every tile (after a settings change or when it loads).
function refreshDetector() {
  if (!detectorOn()) {
    document.querySelectorAll(".pab-suspect").forEach(unmark);
    document.querySelectorAll("[data-pab-score]").forEach(tile => delete tile.dataset.pabScore);
    return;
  }
  document.querySelectorAll(PIN_SELECTOR).forEach(el => consider(outerTile(el)));
}

// ---------- Watching the page ----------
const io = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) consider(entry.target);
}, { rootMargin: `${NEAR_PX}px 0px` });

const dirtyNodes = new Set();
let flushScheduled = false;

// Batches DOM changes into one pass per frame, so scrolling stays smooth.
function onDomChange(mutations) {
  for (const mutation of mutations) {
    if (mutation.type === "attributes") {
      if (mutation.target.tagName === "IMG") dirtyNodes.add(mutation.target); // image source changed
    } else {
      for (const node of mutation.addedNodes) if (node.nodeType === 1) dirtyNodes.add(node);
    }
  }
  if (!flushScheduled && dirtyNodes.size) {
    flushScheduled = true;
    requestAnimationFrame(flushDirty);
  }
}

function flushDirty() {
  flushScheduled = false;
  const nodes = [...dirtyNodes];
  dirtyNodes.clear();

  for (const node of nodes) {
    if (!node.isConnected) continue;

    if (flaggedIds.size) {
      if (node.matches(PIN_LINK)) hideIfFlagged(node);
      node.querySelectorAll(PIN_LINK).forEach(hideIfFlagged);
    }

    const tiles = new Set();
    const enclosing = node.closest(PIN_SELECTOR);
    if (enclosing) tiles.add(outerTile(enclosing));
    node.querySelectorAll(PIN_SELECTOR).forEach(el => tiles.add(outerTile(el)));

    for (const tile of tiles) {
      io.observe(tile);
      consider(tile);
    }
  }
}

// ---------- Start ----------
window.addEventListener("message", event => {
  if (event.source === window && event.data?.source === MSG_REMOVED) onRemovedIds(event.data.ids);
});

chrome.storage.onChanged.addListener((changes, area) => {
  const settingsChanged = Object.keys(changes).some(key => key in PAB_DEFAULTS);
  if (area === "local" && settingsChanged) loadSettings().then(refreshDetector);
});

new MutationObserver(onDomChange).observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["src", "srcset"]
});

Promise.all([loadSettings(), loadCache()]).then(() => {
  if (!reloadIfHookWasStale()) refreshDetector();
});


// ---------- Debug reporter (temporary) ----------
if (DEBUG) {
  setInterval(() => {
    const tiles = [...document.querySelectorAll(PIN_SELECTOR)];
    document.documentElement.dataset.pabDebug = JSON.stringify({
      settings,
      hookStartedWith,
      tiles: tiles.length,
      tilesWithImage: tiles.filter(t => mainImageOf(outerTile(t))).length,
      blurred: document.querySelectorAll(".pab-suspect").length,
      hidden: document.querySelectorAll(".ai-blocked").length,
      cacheSize: cache.size,
      recentScores: [...cache.values()].slice(-10),
      queueLength: queue.length,
      running,
      failedCount: failed.size,
      stats
    });
  }, 2000);
}