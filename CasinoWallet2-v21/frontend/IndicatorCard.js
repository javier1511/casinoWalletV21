/* Indicador reutilizable: título, valor y explicación de su alcance. */
class IndicatorCard {
    constructor({ title, value, description = "" }) {
        this.card = document.createElement("article");
        this.card.className = "ops-kpi";
        this.title = document.createElement("p");
        this.title.textContent = title;
        this.value = document.createElement("strong");
        this.value.textContent = value;
        this.description = document.createElement("small");
        this.description.textContent = description;
        this.card.append(this.title, this.value, this.description);
    }
    render(container) {
        container.appendChild(this.card);
    }
}
export default IndicatorCard;
