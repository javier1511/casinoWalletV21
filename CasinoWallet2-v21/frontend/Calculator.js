import { parseMoneyInput } from "./MoneyInput.js";

class Calculator {
    constructor(
        calculatorDisplay,
        calculatorButtons,
        clearButton,
        enterButton,
        popup,
    ) {
        this.activeInput = null;
        this.calculatorDisplay = calculatorDisplay;
        this.calculatorButtons = calculatorButtons;
        this.decimalButton = Array.from(calculatorButtons).find(
            (button) => button.dataset.value === ".",
        );
        this.currentValue = "";
        this.clearButton = clearButton;
        this.enterButton = enterButton;
        this.popup = popup;
        this.buttonsMethod();
        this.eventListeners();
    }

    // Método para formatear con comas de miles
    formatNumber(value) {
        const [integer, decimals] = value.split(".");
        const digits = integer.replace(/\D/g, "");
        const amount = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",") || "0";
        return decimals === undefined ? amount : `${amount}.${decimals}`;
    }
    setActiveInput(input) {
        this.activeInput = input;
        const parsed = parseMoneyInput(input.value);
        this.currentValue = parsed && parsed.cents > 0
            ? (input.dataset.calculatorDecimal ? parsed.normalized.replace(/\.00$/, "") : String(Math.trunc(parsed.amount))) : "";
        if (this.decimalButton) {
            this.decimalButton.hidden = !input.dataset.calculatorDecimal;
        }
        // mostrar con formato
        this.calculatorDisplay.textContent = this.currentValue ? this.formatNumber(this.currentValue) : "0.00";
    }
    buttonsMethod() {
        this.calculatorButtons.forEach((button) => {
            button.addEventListener("click", () => {
                if (!this.activeInput) {
                    return;
                }
                const value = button.getAttribute("data-value");
                if (value) {
                    this.appendValue(value);
                }
                if (button.id === "clear-btn") {
                    this.currentValue = "";
                    this.calculatorDisplay.textContent = "0.00";
                }
                if (button.id === "enter-btn") {
                    this.commit();
                }
            });
        });
    }
    appendValue(value) {
        const decimals = this.currentValue.split(".")[1];
        if (value === ".") {
            if (!this.activeInput.dataset.calculatorDecimal || decimals !== undefined) {
                return;
            }
            this.currentValue ||= "0";
        } else if (this.activeInput.dataset.calculatorDecimal && decimals?.length === 2) {
            return;
        }
        if (value !== "." && this.currentValue === "0") this.currentValue = value;
        else if (this.currentValue.length < 20) this.currentValue += value;
        this.calculatorDisplay.textContent = this.formatNumber(this.currentValue);
    }
    commit() {
        const input = this.activeInput;
        if (!input) return;
        const parsed = parseMoneyInput(this.currentValue);
        if (!parsed) {
            this.calculatorDisplay.textContent = "Importe inválido";
            return;
        }
        const value = parsed.normalized;
        const changed = input.value !== value;
        input.value = value;
        this.popup.close();
        if (changed) {
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        }
    }
    handleKeyPress = (event) => {
        if (
            !this.activeInput ||
            !this.popup.popup.classList.contains(this.popup.activeClass) ||
            window.matchMedia("(max-width:1050px), (pointer:coarse)").matches
        ) {
            return;
        }
        const key = event.key;
        if (/^[0-9.,]$/.test(key)) {
            event.preventDefault();
            this.appendValue(key === "," ? "." : key);
        }
        if (key === "Enter") {
            event.preventDefault();
            this.commit();
        }
        if (key === "Backspace" || key === "Delete") {
            event.preventDefault();
            // eliminar último dígito
            this.currentValue = this.currentValue.slice(0, -1);
            this.calculatorDisplay.textContent = this.formatNumber(
                this.currentValue,
            );
        }
        if (key === "Escape") {
            this.popup.close();
        }
    };
    eventListeners() {
        document.addEventListener("keydown", this.handleKeyPress);
        document
            .querySelectorAll(
                "#efectivoInput, #tarjetaInput, #dolaresInput, #reposicionTarjetaInput, #pagoInput, #fondoInput, #jackpotInput, #cortesiaInput, #pagoPromotionWithdrawableInput, #pagoCourtesyInput",
            )
            .forEach((input) => {
                input.addEventListener("click", () => {
                    if (
                        window.matchMedia(
                            "(max-width:1050px), (pointer:coarse)",
                        ).matches
                    ) {
                        return;
                    }
                    this.setActiveInput(input);
                    this.popup.open();
                });
            });
    }
}
export default Calculator;
