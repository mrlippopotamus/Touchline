for (const dropdown of document.querySelectorAll(".nav-dropdown")) {
  const toggle = dropdown.querySelector(".nav-dropdown-toggle");
  const menu = dropdown.querySelector(".nav-dropdown-menu");

  function expandMenu(expanded) {
    toggle.setAttribute("aria-expanded", String(expanded));
    menu.hidden = !expanded;
  }

  dropdown.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse") expandMenu(true);
  });
  dropdown.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !dropdown.contains(document.activeElement)) expandMenu(false);
  });
  toggle.addEventListener("click", () => expandMenu(menu.hidden));
  dropdown.addEventListener("focusout", event => {
    if (!dropdown.contains(event.relatedTarget)) expandMenu(false);
  });
  dropdown.addEventListener("click", event => {
    if (event.target.closest("a")) expandMenu(false);
  });
  document.addEventListener("pointerdown", event => {
    if (!dropdown.contains(event.target)) expandMenu(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || menu.hidden) return;
    if (dropdown.contains(document.activeElement)) {
      event.preventDefault();
      toggle.focus();
    }
    expandMenu(false);
  });
  window.addEventListener("hashchange", () => expandMenu(false));
}
