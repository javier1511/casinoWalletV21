// Adaptación no invasiva: solo reportes con encabezados y filas.
const adaptTables = () => {
    const headers = document.querySelectorAll(
        '[class*="__headers-container"], [class$="__headers"]',
    );
    headers.forEach((header) => {
        const parent = header.parentElement;
        if (
            !parent ||
            header.closest(".mobile-report-scroll") ||
            header.closest("dialog") ||
            header.children.length < 5
        ) {
            return;
        }
        if (header.className.includes("recovery")) {
            return;
        }
        const rows = header.nextElementSibling;
        if (!rows || !/data|fetch|body|rows/i.test(String(rows.className))) {
            return;
        }
        const container = document.createElement("div");
        container.className = "mobile-report-scroll";
        container.setAttribute("role", "region");
        container.setAttribute(
            "aria-label",
            "Tabla de resultados, desliza horizontalmente si es necesario",
        );
        container.tabIndex = 0;
        parent.insertBefore(container, header);
        container.append(header, rows);
    });
};
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", adaptTables, {
        once: true,
    });
} else {
    adaptTables();
}
