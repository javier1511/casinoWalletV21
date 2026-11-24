/* Navegación de reportes. Recibe la página, cantidad y tamaño devueltos
   por la API. El callback solicita los datos; esta clase sólo dibuja controles. */
class Pagination {
    render(container, result, changePage) {
        const total = Math.max(0, Number(result.total) || 0);
        const pageSize = Math.max(1, Number(result.pageSize) || 25);
        const page = Math.max(1, Number(result.page) || 1);
        const pages = Math.max(1, Math.ceil(total / pageSize));
        const previousButton = document.createElement("button");
        previousButton.type = "button";
        previousButton.className = "button-secondary";
        previousButton.textContent = "Anterior";
        previousButton.disabled = page <= 1;
        previousButton.addEventListener("click", () => {
            return changePage(page - 1);
        });
        const nextButton = document.createElement("button");
        nextButton.type = "button";
        nextButton.className = "button-secondary";
        nextButton.textContent = "Siguiente";
        nextButton.disabled = page >= pages;
        nextButton.addEventListener("click", () => {
            return changePage(page + 1);
        });
        const pageText = document.createElement("span");
        pageText.textContent = `Página ${page} de ${pages} · ${total.toLocaleString("es-MX")} registros`;
        container.replaceChildren(previousButton, pageText, nextButton);
    }
}
export default Pagination;
