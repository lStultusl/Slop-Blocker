// Runs inside Pinterest's own page (the "MAIN" world), before any of its scripts.
// Job: remove AI pins and ads from the data Pinterest receives, so they never render.
// Needs defaults.js loaded before it (see manifest).

(() => {
  const PAB_DEFAULTS = { enabled: true, hideAI: true, hideAds: true, hideLoose: false, detector: false, threshold: 0.65 }; // keep in sync with defaults.js
  // ---------- Config ----------
  const FIELD = "digital_media_source_type";
  const AI_TYPES = new Set([11, 12, 16, 17, 18]); // the values Pinterest labels "AI modified"
  const LOOSE_TYPES = new Set([13, 14, 15]);      // AI-related, but Pinterest doesn't label them

  const MSG_REMOVED = "pin-ai-blocker";           // hook -> content.js: "these pin IDs were removed"
  const MSG_SETTINGS = "pin-ai-blocker-settings"; // content.js -> hook: current settings
  const SETTINGS_MIRROR_KEY = "pinAiBlockerSettings";

  const realParse = JSON.parse;                   // saved, because JSON.parse is replaced below
  const removedIds = new Set();
    const DEBUG = true; // temporary

  // ---------- Settings ----------
  // Start from the copy content.js mirrored into localStorage, so the very first
  // batch of pins already follows your settings. Updates arrive by message.
  const settings = { ...PAB_DEFAULTS };
  try { Object.assign(settings, realParse(localStorage.getItem(SETTINGS_MIRROR_KEY) || "{}")); } catch {}

  window.addEventListener("message", event => {
    if (event.source === window && event.data?.source === MSG_SETTINGS) {
      Object.assign(settings, event.data.settings);
      reportHookState();
    }
  });

  // ---------- Deciding what to remove ----------
  function shouldRemove(pin) {
    if (!settings.enabled || !pin || typeof pin !== "object" || !pin.id) return false;
    const type = pin[FIELD];
    return (settings.hideAI && AI_TYPES.has(type))
        || (settings.hideLoose && LOOSE_TYPES.has(type))
        || (settings.hideAds && pin.is_promoted === true);
  }

  // ---------- Removing it ----------
  // Walks any JSON structure. A matching pin inside a list is deleted from the list.
  // A matching pin outside a list (such as the one you opened) is only recorded.
  function strip(node, found) {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) { // backwards, so deleting is safe
        if (shouldRemove(node[i])) {
          found.push(String(node[i].id));
          node.splice(i, 1);
        } else {
          strip(node[i], found);
        }
      }
      return;
    }

    if (shouldRemove(node)) found.push(String(node.id));
    for (const key in node) strip(node[key], found);
  }

  // Cleans a parsed response in place. Returns true if it found anything.
  function clean(data) {
    if (!settings.enabled) return false;
    const found = [];
    strip(data, found);
    announce(found);
    return found.length > 0;
  }

  // Tells content.js about IDs it hasn't heard yet.
  function announce(ids) {
    const fresh = ids.filter(id => !removedIds.has(id));
    fresh.forEach(id => removedIds.add(id));
    if (fresh.length) {
      window.postMessage({ source: MSG_REMOVED, ids: fresh }, "*");
      reportHookState();
    }
  }

  // ---------- Hook 1: JSON.parse ----------
  // Catches the first batch of pins, which is embedded in the page and parsed by Pinterest's code.
  JSON.parse = function (text, reviver) {
    const data = realParse.call(this, text, reviver);
    try { if (typeof text === "string" && text.includes(FIELD)) clean(data); } catch {}
    return data;
  };

  // ---------- Hook 2: XMLHttpRequest ----------
  // Later batches (as you scroll) arrive as XHR responses.
  // Pinterest reads either .response or .responseText, so both are patched.
  function hookXhrProperty(prop) {
    const original = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, prop);
    const processed = new WeakMap(); // each request is only cleaned once

    Object.defineProperty(XMLHttpRequest.prototype, prop, {
      configurable: true,
      enumerable: original.enumerable,
      get() {
        const value = original.get.call(this);
        try {
          const isPinterestApi = this.readyState === 4 && this.responseURL.includes("/resource/");
          if (!isPinterestApi) return value;
          if (processed.has(this)) return processed.get(this);

          let result = value;
          if (typeof value === "string" && value.includes(FIELD)) {
            const data = realParse(value);
            if (clean(data)) result = JSON.stringify(data);
          } else if (this.responseType === "json" && value && typeof value === "object") {
            clean(value); // already parsed, so it's edited in place
          }
          processed.set(this, result);
          return result;
        } catch {
          return value; // on any problem, hand back the original
        }
      }
    });
  }
  hookXhrProperty("response");
  hookXhrProperty("responseText");

  // ---------- Hook 3: fetch ----------
  // Same idea for fetch: return a rewritten copy of the response.
  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await realFetch.apply(this, args);
    try {
      if (!settings.enabled || !response.url.includes("/resource/")) return response;
      const text = await response.clone().text();
      if (!text.includes(FIELD)) return response;

      const data = realParse(text);
      if (!clean(data)) return response;

      const headers = new Headers(response.headers);
      headers.delete("content-length"); // the body size changed
      headers.delete("content-encoding");
      const rewritten = new Response(JSON.stringify(data), {
        status: response.status,
        statusText: response.statusText,
        headers
      });
      Object.defineProperty(rewritten, "url", { value: response.url });
      return rewritten;
    } catch {
      return response;
    }
  };

  // ---------- Debug (temporary) ----------
  function reportHookState() {
    if (!DEBUG) return;
    const { enabled, hideAI, hideAds, hideLoose } = settings;
    document.documentElement?.setAttribute("data-pab-hook",
      JSON.stringify({ enabled, hideAI, hideAds, hideLoose, removedSoFar: removedIds.size }));
  }
  reportHookState();
})();