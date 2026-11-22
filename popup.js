
const inputs = document.querySelectorAll("[data-key]");
const thresholdValue = document.getElementById("threshold-value");
const refreshNote = document.getElementById("refresh-note");

// These change what gets removed from Pinterest's data, so they apply to the next page load.
const NEEDS_REFRESH = ["enabled", "hideAI", "hideAds", "hideLoose"];

const valueOf = input => (input.type === "checkbox" ? input.checked : Number(input.value));

function readForm() {
  const values = {};
  inputs.forEach(input => { values[input.dataset.key] = valueOf(input); });
  return values;
}

// Greys out whatever the current choices make irrelevant.
function showState(values) {
  document.getElementById("filters").classList.toggle("off", !values.enabled);
  document.getElementById("detector-group").classList.toggle("off", !values.enabled);
  document.getElementById("threshold-row").classList.toggle("off", !values.detector);
  thresholdValue.textContent = Number(values.threshold).toFixed(2);
}

chrome.storage.local.get(PAB_DEFAULTS).then(stored => {
  inputs.forEach(input => {
    if (input.type === "checkbox") input.checked = stored[input.dataset.key];
    else input.value = stored[input.dataset.key];
  });
  showState(stored);
});

inputs.forEach(input => {
  input.addEventListener("input", () => showState(readForm())); // updates the label while dragging
  input.addEventListener("change", () => {
    chrome.storage.local.set({ [input.dataset.key]: valueOf(input) });
    showState(readForm());
    if (NEEDS_REFRESH.includes(input.dataset.key)) refreshNote.hidden = false;
  });
});

document.getElementById("refresh").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.reload(tab.id);
  window.close();
});