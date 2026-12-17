const menuToggle = document.getElementById("menu-toggle");
const mainMenu = document.getElementById("main-menu");
const narrowMenu = window.matchMedia("(max-width: 960px)");
const dropdowns = [...document.querySelectorAll(".nav-dropdown")];

function setDropdown(dropdown, expanded) {
  dropdown.querySelector(".nav-dropdown-toggle").setAttribute("aria-expanded", String(expanded));
  dropdown.querySelector(".nav-dropdown-menu").hidden = !expanded;
}

function closeNavigation() {
  for (const dropdown of dropdowns) setDropdown(dropdown, false);
  menuToggle.setAttribute("aria-expanded", "false");
}

menuToggle.addEventListener("click", () => {
  if (menuToggle.getAttribute("aria-expanded") === "true") closeNavigation();
  else menuToggle.setAttribute("aria-expanded", "true");
});

for (const dropdown of dropdowns) {
  const toggle = dropdown.querySelector(".nav-dropdown-toggle");
  const menu = dropdown.querySelector(".nav-dropdown-menu");
  dropdown.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse" && !narrowMenu.matches) setDropdown(dropdown, true);
  });
  dropdown.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && !narrowMenu.matches && !dropdown.contains(document.activeElement)) {
      setDropdown(dropdown, false);
    }
  });
  toggle.addEventListener("click", () => setDropdown(dropdown, menu.hidden));
  dropdown.addEventListener("focusout", event => {
    if (!dropdown.contains(event.relatedTarget)) setDropdown(dropdown, false);
  });
}
mainMenu.addEventListener("click", event => {
  if (!event.target.closest("a")) return;
  if (narrowMenu.matches) menuToggle.focus();
  closeNavigation();
});
function dismissOutside(event) {
  if (!mainMenu.contains(event.target) && !menuToggle.contains(event.target)) closeNavigation();
  else for (const dropdown of dropdowns) {
    if (!dropdown.contains(event.target)) setDropdown(dropdown, false);
  }
}
document.addEventListener("pointerdown", dismissOutside);
document.addEventListener("focusin", dismissOutside);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const expanded = mainMenu.querySelector('[aria-expanded="true"]');
  if (expanded) {
    event.preventDefault();
    if (mainMenu.contains(document.activeElement)) expanded.focus();
    setDropdown(expanded.closest(".nav-dropdown"), false);
  } else if (menuToggle.getAttribute("aria-expanded") === "true") {
    menuToggle.focus();
    closeNavigation();
  }
});
narrowMenu.addEventListener("change", closeNavigation);
window.addEventListener("hashchange", closeNavigation);
