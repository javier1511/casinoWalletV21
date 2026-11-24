class Popup {
    constructor(selector, activeClass = "modal__active") {
        this.popup = document.querySelector(selector);
        this.activeClass = activeClass;
    }
    open() {
        this.popup.classList.add(this.activeClass);
    }
    close() {
        this.popup.classList.remove(this.activeClass);
    }
}
export default Popup;
