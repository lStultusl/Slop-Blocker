// Runs inside Pinterest's own page (MAIN), before any of its scripts.
// Rremoves AI pins and ads from the data Pinterest receives, so they don't render.

(() => {
  // Config
  const FIELD = "digital_media_source_type";

  // The values Pinterest labels "AI modified"
  const AI_TYPES = new Set([11, 12, 16, 17, 18]);
  // Also drop promoted pins
  const REMOVE_ADS = true;

  // Hook to content.js telling it what IDs were removed
  const MSG_REMOVED = "pin-ai-blocker";
  // Content.js to hook to ensure it blocks pins upon loading.
  const MSG_READY = "pin-ai-blocker-ready";
  
  // Saved, because JSON.parse is replaced below
  const realParse = JSON.parse;
  const removedIds = new Set();

  // Decides what to remove.
  function shouldRemove(pin) {
    if (!pin || typeof pin !== "object" || !pin.id) return false;
    return AI_TYPES.has(pin[FIELD]) || (REMOVE_ADS && pin.is_promoted === true);
  }

  // Removing pins
  // Walks any JSON structure. A matching pin inside a list is deleted from the list.
  // A matching pin outside a list (such as the one you opened) is only recorded.
  function strip(node, found) {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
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
    const found = [];
    strip(data, found);
    announce(found);
    return found.length > 0;
  }

  // Tells content.js about IDs it hasn't heard yet.
  function announce(ids) {
    const fresh = ids.filter(id => !removedIds.has(id));
    fresh.forEach(id => removedIds.add(id));
    if (fresh.length) window.postMessage({ source: MSG_REMOVED, ids: fresh }, "*");
  }

  // Hook 1: JSON.parse
  // Catches the first batch of pins, which is embedded in the page and parsed by Pinterest's code.
  JSON.parse = function (text, reviver) {
    const data = realParse.call(this, text, reviver);
    try { if (typeof text === "string" && text.includes(FIELD)) clean(data); } catch {}
    return data;
  };

  // Hook 2: XMLHttpRequest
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
            // already parsed, so it's edited in place
            clean(value);
          }
          processed.set(this, result);
          return result;
        } catch {
          // on any problem, hand back the original
          return value;
        }
      }
    });
  }
  hookXhrProperty("response");
  hookXhrProperty("responseText");

  // Hook 3: fetch
  // Same idea for fetch: return a rewritten copy of the response.
  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await realFetch.apply(this, args);
    try {
      if (!response.url.includes("/resource/")) return response;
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

  // Handshake with content.js
  // content.js loads later than this script, so it asks for any IDs it missed.
  window.addEventListener("message", event => {
    if (event.source === window && event.data?.source === MSG_READY && removedIds.size) {
      window.postMessage({ source: MSG_REMOVED, ids: [...removedIds] }, "*");
    }
  });
})();