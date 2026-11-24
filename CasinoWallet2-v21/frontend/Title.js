class Title {
    constructor({ text, className, id }) {
        this.title = document.createElement("h2");
        this.title.textContent = text;
        this.title.classList.add(className);
        this.title.id = id;
    }
    render(parent) {
        parent.appendChild(this.title);
    }
}
export default Title;
