
// Holds the extension's default settings.

// Loaded by the popup, the content script, and the page hook.
var PAB_DEFAULTS = {
  enabled: true,     // master switch
  hideAI: true,      // remove pins Pinterest labels "AI modified"
  hideAds: true,     // remove promoted pins (ads)
  hideLoose: false,  // also remove pins Pinterest tags AI-related but doesn't label
  detector: false,   // blur images the Detectra model scores as AI-generated
  threshold: 0.65    // detector score at or above which an image is blurred
};