(() => {
  // values Pinterest labels "AI modified" (from the lookup in its closeup code)
  const AI_TYPES = new Set([11, 12, 16, 17, 18]);
  const DEBUG = true;
  let pinsSeen = 0;

  function handle(text) {
    if (!text || (text[0] !== "{" && text[0] !== "[")) return;
    let data;
    try { data = JSON.parse(text); } catch { return; }

    const flagged = [];
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if ("digital_media_source_type" in n && n.id) {
        pinsSeen++;
        if (AI_TYPES.has(n.digital_media_source_type)) flagged.push(String(n.id));
      }
      for (const k in n) walk(n[k]);
    })(data);

    if (DEBUG && pinsSeen) console.log("[pin-ai-blocker] pins seen:", pinsSeen, "| flagged this response:", flagged);
    if (flagged.length) window.postMessage({ source: "pin-ai-blocker", ids: flagged }, "*");
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    return origFetch.apply(this, args).then(res => {
      try { res.clone().text().then(handle); } catch {}
      return res;
    });
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        if (this.responseType === "" || this.responseType === "text") handle(this.responseText);
        else if (this.responseType === "json" && this.response) handle(JSON.stringify(this.response));
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();