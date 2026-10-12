(() => {
  // values Pinterest labels "AI modified" (from the lookup in its closeup code)
  const AI_TYPES = new Set([11, 12, 16, 17, 18]);
  const known = new Set();

  const post = ids => window.postMessage({ source: "pin-ai-blocker", ids }, "*");

  function handle(text) {
    // cheap string check first, so unrelated responses are never parsed
    if (!text || !text.includes("digital_media_source_type")) return;
    let data;
    try { data = JSON.parse(text); } catch { return; }

    const found = [];
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.id && AI_TYPES.has(n.digital_media_source_type)) found.push(String(n.id));
      for (const k in n) walk(n[k]);
    })(data);

    const fresh = found.filter(id => !known.has(id));
    fresh.forEach(id => known.add(id));
    if (fresh.length) post(fresh);
  }

  // content.js loads later than this script, so it asks for anything it missed
  window.addEventListener("message", e => {
    if (e.source === window && e.data?.source === "pin-ai-blocker-ready" && known.size) {
      post([...known]);
    }
  });

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    return origFetch.apply(this, args).then(res => {
      try { if (res.url.includes("/resource/")) res.clone().text().then(handle); } catch {}
      return res;
    });
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        if (!this.responseURL.includes("/resource/")) return;
        if (this.responseType === "" || this.responseType === "text") handle(this.responseText);
        else if (this.responseType === "json" && this.response) handle(JSON.stringify(this.response));
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();