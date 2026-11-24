class TextContent {
    constructor({ parraf, className, id }) {
        this.text = document.createElement("p");
        this.text.textContent = parraf;
        this.text.classList.add(className);
        this.text.id = id;
    }
    render(parent) {
        parent.appendChild(this.text);
    }
}
export default TextContent;
