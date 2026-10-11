const PIN_SELECTOR = '[data-test-id="pin"], [data-grid-item="true"]';

/* Determines if a pin was influenced by AI based off pinterest native AI labels */
function looksAI(pin) {
    return /ai modified|ai generated/i.test(pin.innerText || "");
}

function scan(root = document) {
    root.querySelectorAll(PIN_SELECTOR).forEach(pin => {
        if (pin.dataset.aiChecked) {
            return;
        }
        /* Adds this atribute to a pin to mark it as checked for AI, otherwise it would 
        be rescanned */
        pin.dataset.aiChecked = "1";

        if (looksAI(pin)) {
            pin.classList.add("ai-blocked");
        }
    });
}

/* As the page loads more pins, reruns the scan function to scan for AI */
new MutationObserver(() => scan()).observe(document.body, {childList: true, subtree: true });
scan();