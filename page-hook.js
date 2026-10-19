(() => {
  // values Pinterest labels "AI modified" (from the lookup in its closeup code)
  const AI_TYPES = new Set([11, 12, 16, 17, 18]);
  const FIELD = "digital_media_source_type";
  const DEBUG = true; // only logs when flagged pins are actually removed
  const origParse = JSON.parse;
  const known = new Set();
  const BLOCK_PROMOTED = true; // also remove promoted pins (ads) from the data

  // Removes both AI-modified and promoted pins from the data before it is loaded.
  const isAI = n => n && typeof n === "object" && n.id &&
  (AI_TYPES.has(n[FIELD]) || (BLOCK_PROMOTED && n.is_promoted === true));

  function announce(ids) {
    const fresh = ids.filter(id => !known.has(id));
    fresh.forEach(id => known.add(id));
    if (fresh.length) window.postMessage({ source: "pin-ai-blocker", ids: fresh }, "*");
  }

  // find flagged pins without changing anything
  function collect(root) {
    const found = [];
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (isAI(n)) found.push(String(n.id));
      for (const k in n) walk(n[k]);
    })(root);
    return found;
  }

  // remove flagged pins from every array, in place
  function strip(root) {
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (let i = n.length - 1; i >= 0; i--) {
          if (isAI(n[i])) n.splice(i, 1);
          else walk(n[i]);
        }
        return;
      }
      for (const k in n) walk(n[k]);
    })(root);
  }

  // returns true if the object contained flagged pins (which are now removed)
  function filter(obj, src) {
    const ids = collect(obj);
    if (!ids.length) return false;
    strip(obj);
    announce(ids);
    if (DEBUG) console.log("[pin-ai-blocker] removed", ids.length, "flagged pins via", src);
    return true;
  }

  // 1. anything Pinterest parses with JSON.parse (the embedded first batch)
  JSON.parse = function (text, reviver) {
    const out = origParse.call(this, text, reviver);
    try { if (typeof text === "string" && text.includes(FIELD)) filter(out, "JSON.parse"); } catch {}
    return out;
  };

  // 2. XHR responses, whether Pinterest reads them as text or as parsed JSON
  function patchXhr(prop) {
    const desc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, prop);
    const cache = new WeakMap();
    Object.defineProperty(XMLHttpRequest.prototype, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        const val = desc.get.call(this);
        try {
          if (this.readyState !== 4 || !this.responseURL.includes("/resource/")) return val;
          if (cache.has(this)) return cache.get(this);
          let out = val;
          if (typeof val === "string") {
            if (val.includes(FIELD)) {
              const obj = origParse(val);
              if (filter(obj, "xhr")) out = JSON.stringify(obj);
            }
          } else if (this.responseType === "json" && val && typeof val === "object") {
            filter(val, "xhr"); // already-parsed JSON, changed in place
          }
          cache.set(this, out);
          return out;
        } catch { return val; }
      }
    });
  }
  patchXhr("response");
  patchXhr("responseText");

  // 3. fetch: strip flagged pins and return a rewritten copy of the response
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      if (!res.url.includes("/resource/")) return res;
      const text = await res.clone().text();
      if (!text.includes(FIELD)) return res;
      const obj = origParse(text);
      if (!filter(obj, "fetch")) return res;

      const headers = new Headers(res.headers);
      headers.delete("content-length");
      headers.delete("content-encoding");
      const out = new Response(JSON.stringify(obj), {
        status: res.status,
        statusText: res.statusText,
        headers
      });
      Object.defineProperty(out, "url", { value: res.url });
      return out;
    } catch {
      return res; // on any problem, hand back the untouched original
    }
  };

  // content.js loads after this script, so it asks for anything it missed
  window.addEventListener("message", e => {
    if (e.source === window && e.data?.source === "pin-ai-blocker-ready" && known.size) {
      window.postMessage({ source: "pin-ai-blocker", ids: [...known] }, "*");
    }
  });
})();