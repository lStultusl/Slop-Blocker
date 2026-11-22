
// Routes classification requests to the offscreen page, which runs the model.

let creating;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: ["WORKERS"],
      justification: "Run the AI-image detector model locally"
    })
    .finally(() => { creating = undefined; });
  await creating;
}

async function classify(url) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: "offscreen", type: "classify", url });
}

globalThis.classify = classify; // lets you call it from this worker's DevTools console

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type !== "classify" || msg.target) return; // skip messages meant for the offscreen page
  classify(msg.url).then(reply, err => reply({ error: String(err) }));
  return true; // keeps the channel open for the async reply
});