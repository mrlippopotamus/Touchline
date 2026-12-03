const agencyNav = document.querySelector(".agency-nav");

if (agencyNav) {
  const toggle = agencyNav.querySelector(".agency-toggle");
  const menu = agencyNav.querySelector(".agency-menu");

  function expandAgencyMenu(expanded) {
    toggle.setAttribute("aria-expanded", String(expanded));
    menu.hidden = !expanded;
  }

  agencyNav.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse") expandAgencyMenu(true);
  });
  agencyNav.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !agencyNav.contains(document.activeElement)) expandAgencyMenu(false);
  });
  toggle.addEventListener("click", () => expandAgencyMenu(menu.hidden));
  agencyNav.addEventListener("focusout", event => {
    if (!agencyNav.contains(event.relatedTarget)) expandAgencyMenu(false);
  });
  agencyNav.addEventListener("click", event => {
    if (event.target.closest("a")) expandAgencyMenu(false);
  });
  document.addEventListener("pointerdown", event => {
    if (!agencyNav.contains(event.target)) expandAgencyMenu(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || menu.hidden) return;
    if (agencyNav.contains(document.activeElement)) {
      event.preventDefault();
      toggle.focus();
    }
    expandAgencyMenu(false);
  });
  window.addEventListener("hashchange", () => expandAgencyMenu(false));
}
