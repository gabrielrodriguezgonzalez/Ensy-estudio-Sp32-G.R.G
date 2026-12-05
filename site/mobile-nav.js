// Small-screen navigation: the bottom bar keeps the four main destinations and
// moves Reference, Settings and Language into a "Más" sheet.
(() => {
  const sheet = document.getElementById("more-sheet");
  const toggle = document.querySelector("[data-more-toggle]");
  if (!sheet || !toggle) return;

  const card = sheet.querySelector(".more-sheet-card");
  const entries = [...sheet.querySelectorAll("[data-more-nav]")];
  let previousFocus = null;

  const sourceFor = (name) =>
    document.querySelector(`.side-nav [data-nav="${name}"]`);

  // Reuse the current labels and icons so the sheet follows the app language.
  const sync = () => {
    for (const entry of entries) {
      const source = sourceFor(entry.dataset.moreNav);
      const label = source?.querySelector(".side-label")?.textContent?.trim();
      const text = entry.querySelector(".more-label");
      if (label && text) text.textContent = label;
      const icon = entry.querySelector(".more-icon");
      const svg = source?.querySelector("svg");
      if (icon && svg) icon.innerHTML = svg.outerHTML;
    }
  };

  const open = () => {
    sync();
    previousFocus = document.activeElement;
    sheet.hidden = false;
    document.documentElement.classList.add("more-open");
    document.body.classList.add("more-open");
    toggle.setAttribute("aria-expanded", "true");
    card?.focus();
  };

  const close = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.documentElement.classList.remove("more-open");
    document.body.classList.remove("more-open");
    toggle.setAttribute("aria-expanded", "false");
    if (previousFocus instanceof HTMLElement) previousFocus.focus();
  };

  toggle.addEventListener("click", (event) => {
    event.preventDefault();
    if (sheet.hidden) open();
    else close();
  });

  sheet.addEventListener("click", (event) => {
    if (event.target.closest("[data-more-close]")) {
      close();
      return;
    }
    const entry = event.target.closest("[data-more-nav]");
    if (!entry) return;
    const target = sourceFor(entry.dataset.moreNav);
    close();
    // The original nav button stays in the DOM (hidden only visually), so its
    // own click handler opens the matching panel or dialog.
    target?.click();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !sheet.hidden) close();
  });
})();
