// La demostración utiliza su propio módulo, igual que las demás páginas.
document.querySelectorAll(".demo-menu-item[data-menu-id]").forEach((button) => {
    const submenu = document.getElementById(button.dataset.menuId);
    if (!submenu) return;

    button.addEventListener("click", () => {
        const expanded = submenu.classList.toggle("active");
        button.setAttribute("aria-expanded", String(expanded));
        button.textContent = expanded
            ? button.textContent.replace("➕", "➖")
            : button.textContent.replace("➖", "➕");
    });
});
