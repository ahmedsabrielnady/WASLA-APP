// Splits a long page into tabs without touching each section's template.
// Each top-level section that has its own <h2> becomes one tab; only the active one is shown.
// Pure DOM, so it is testable without the app state.
export const TAB_MIN_SECTIONS = 4;

export function findTabSections(main) {
  const all = Array.from(main.querySelectorAll("section")).filter((s) => s.querySelector(":scope > .section-heading h2, :scope > h2"));
  // A block that carries its own h2 inside another section is a sub-block, not a tab. Without this
  // the telegram step inside «تفعيل الحساب» was hidden as an inactive tab, so the provider was asked
  // for a step the screen never showed him.
  return all.filter((s) => !s.parentElement.closest("section") && !all.some((o) => o !== s && o.contains(s)));
}

export function applySectionTabs(main, activeIndex = 0, doc = document, wrap = false) {
  const sections = findTabSections(main);
  if (sections.length < TAB_MIN_SECTIONS) return { tabs: 0, active: 0 };
  const active = Math.min(Math.max(Number(activeIndex) || 0, 0), sections.length - 1);
  const bar = doc.createElement("div");
  bar.className = "page-tabs" + (wrap ? " page-tabs-wrap" : "");
  bar.setAttribute("role", "tablist");
  sections.forEach((s, i) => {
    const label = (s.querySelector(".section-heading h2, h2")?.textContent || "").trim().slice(0, 40);
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "page-tab" + (i === active ? " is-active" : "");
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", i === active ? "true" : "false");
    b.dataset.action = "page-tab";
    b.dataset.tabIndex = String(i);
    b.textContent = label;
    bar.appendChild(b);
    if (i !== active) s.hidden = true;
  });
  sections[0].parentNode.insertBefore(bar, sections[0]);
  try { bar.querySelector(".is-active")?.scrollIntoView({ block: "nearest", inline: "center" }); } catch { /* not critical */ }
  return { tabs: sections.length, active };
}
