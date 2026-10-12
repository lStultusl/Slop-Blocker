(() => {
  // values Pinterest labels "AI modified" (from the lookup in its closeup code)
  const AI_TYPES = new Set([11, 12, 16, 17, 18]);
  const DEBUG = true;

  // if this prints true, Opera ignored "world": "MAIN" and the hook can't see Pinterest's requests
  console.log("[pin-ai-blocker] hook loaded | isolated world:", !!(globalThis.chrome?.runtime?.id));

  function handle(text, url) {
    if (!text || (text[0] !== "{" && text[0] !== "[")) return;
    const res = (url || "").match(/resource\/(\w+)\//)?.[1];
    if (DEBUG) console.log("[pin-ai-blocker] json from", res, "| has field:", text.includes("digital_media_source_type"));

    let data;
    try { data = JSON.parse(text); } catch { return; }

    const flagged = [];
    let seen = 0;
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if ("digital_media_source_type" in n && n.id) {
        seen++;
        if (AI_TYPES.has(n.digital_media_source_type)) flagged.push(String(n.id));
      }
      for (const k in n) walk(n[k]);
    })(data);

    if (DEBUG && seen) console.log("[pin-ai-blocker]", res, "| pins with field:", seen, "| flagged:", flagged);
    if (flagged.length) window.postMessage({ source: "pin-ai-blocker", ids: flagged }, "*");
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    return origFetch.apply(this, args).then(res => {
      try { res.clone().text().then(t => handle(t, res.url)); } catch {}
      return res;
    });
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        if (this.responseType === "" || this.responseType === "text") {
          handle(this.responseText, this.responseURL);
        } else if (this.responseType === "json" && this.response) {
          handle(JSON.stringify(this.response), this.responseURL);
        }
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();