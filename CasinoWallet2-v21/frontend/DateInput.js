import { isValidIsoDate, todayMexicoIso, toIsoDate } from "./DateFormat.js";

const MONTHS_ES = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
];
const WEEKDAYS_ES = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"];

let activeDateInput = null;

const pad2 = (value) => String(value).padStart(2, "0");
const buildIso = (year, month, day) => `${year}-${pad2(month)}-${pad2(day)}`;
const parseIsoParts = (iso) => {
    const [year, month, day] = iso.split("-").map(Number);
    return { year, month, day };
};
const addDaysIso = (iso, deltaDays) => {
    const { year, month, day } = parseIsoParts(iso);
    const next = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return buildIso(
        next.getUTCFullYear(),
        next.getUTCMonth() + 1,
        next.getUTCDate(),
    );
};
const addMonthsIso = (iso, deltaMonths) => {
    const { year, month, day } = parseIsoParts(iso);
    const first = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
    const targetYear = first.getUTCFullYear();
    const targetMonth = first.getUTCMonth() + 1;
    const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    return buildIso(targetYear, targetMonth, Math.min(day, maxDay));
};

class DateInput {
    constructor({
        id,
        className = "",
        labelTextContent = "",
        labelClass = "",
        placeholder = "DD/MM/AAAA",
        readOnly = false,
    }) {
        this.isoValue = "";
        this.readOnly = Boolean(readOnly);
        this.isOpen = false;
        this.viewYear = null;
        this.viewMonth = null;
        this.focusedIso = null;
        this.popover = null;
        this.boundReposition = () => this.positionPopover();
        this.boundOutsidePointer = (event) => {
            if (!this.isOpen) return;
            const target = event.target;
            if (
                target === this.input ||
                this.popover?.contains(target) ||
                target === this.label
            ) {
                return;
            }
            this.close();
        };
        this.boundWindowKeydown = (event) => {
            if (this.isOpen && event.key === "Escape") {
                event.preventDefault();
                this.close(true);
            }
        };

        this.label = document.createElement("label");
        this.label.textContent = labelTextContent;
        this.label.className = labelClass;
        if (id) {
            this.label.htmlFor = id;
        }

        this.input = document.createElement("input");
        this.input.type = "text";
        this.input.id = id;
        this.input.className = className ? `${className} date-input-display` : "date-input-display";
        this.input.placeholder = placeholder;
        this.input.autocomplete = "off";
        this.input.readOnly = true;
        this.input.setAttribute("aria-haspopup", "dialog");
        this.input.setAttribute("aria-expanded", "false");
        if (this.readOnly) {
            this.input.dataset.dateReadonly = "true";
        }

        // Conserva el espejo nativo sincronizado para contratos de reportes/DOM existentes.
        this.picker = document.createElement("input");
        this.picker.type = "date";
        this.picker.tabIndex = -1;
        this.picker.className = "date-input-picker";
        this.picker.setAttribute("aria-hidden", "true");

        const nativeValue = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
        );
        this.setDisplayValue = (value) => {
            nativeValue.set.call(this.input, this.formatForDisplay(value));
        };

        Object.defineProperty(this.input, "value", {
            configurable: true,
            get: () => {
                return this.isoValue;
            },
            set: (value) => {
                this.isoValue = this.normalizeIsoDate(value);
                this.picker.value = this.isoValue;
                this.setDisplayValue(this.isoValue);
                if (this.isOpen) {
                    this.syncViewToIso(this.isoValue || todayMexicoIso());
                    this.renderCalendarGrid();
                }
            },
        });
        Object.defineProperty(this.input, "displayValue", {
            configurable: true,
            get: () => {
                return this.formatForDisplay(this.isoValue);
            },
        });
        Object.defineProperty(this.input, "dateValue", {
            configurable: true,
            get: () => {
                return this.isoValue;
            },
        });

        this.input.addEventListener("click", (event) => {
            if (this.readOnly || this.input.disabled) {
                return;
            }
            event.preventDefault();
            if (this.isOpen) {
                this.close();
            } else {
                this.open();
            }
        });

        this.input.addEventListener("keydown", (event) => {
            if (this.readOnly || this.input.disabled) {
                return;
            }
            if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
                event.preventDefault();
                this.open(true);
            } else if (event.key === "Escape" && this.isOpen) {
                event.preventDefault();
                this.close(true);
            } else if ((event.key === "Backspace" || event.key === "Delete") && this.isoValue) {
                event.preventDefault();
                this.applyIsoValue("", true);
            }
        });

        this.picker.addEventListener("change", () => {
            this.applyIsoValue(this.picker.value, true);
        });
    }

    normalizeIsoDate(value) {
        if (!value) {
            return "";
        }
        return toIsoDate(value);
    }

    formatForDisplay(value) {
        if (!value || !isValidIsoDate(value)) {
            return "";
        }
        const [year, month, day] = value.split("-");
        if (!year || !month || !day) {
            return "";
        }
        return `${day}/${month}/${year}`;
    }

    applyIsoValue(nextValue, emitChange = true) {
        const normalized = this.normalizeIsoDate(nextValue);
        const changed = normalized !== this.isoValue;
        this.isoValue = normalized;
        this.picker.value = normalized;
        this.setDisplayValue(normalized);
        if (emitChange && changed) {
            this.input.dispatchEvent(new Event("input", { bubbles: true }));
            this.input.dispatchEvent(new Event("change", { bubbles: true }));
        }
    }

    syncViewToIso(iso) {
        const safeIso = isValidIsoDate(iso) ? iso : todayMexicoIso();
        const { year, month } = parseIsoParts(safeIso);
        this.viewYear = year;
        this.viewMonth = month;
        this.focusedIso = safeIso;
    }

    syncPickerAnchor() {
        const rect = this.input.getBoundingClientRect();
        this.picker.style.left = `${Math.round(rect.left)}px`;
        this.picker.style.top = `${Math.round(rect.bottom)}px`;
    }

    ensurePopover() {
        if (this.popover) {
            return this.popover;
        }
        const popover = document.createElement("div");
        popover.className = "date-input-popover";
        popover.setAttribute("role", "dialog");
        popover.setAttribute("aria-modal", "false");
        popover.setAttribute(
            "aria-label",
            this.label.textContent
                ? `Calendario: ${this.label.textContent}`
                : "Seleccionar fecha",
        );

        const header = document.createElement("div");
        header.className = "date-input-popover__header";

        const prevBtn = document.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "date-input-popover__nav";
        prevBtn.setAttribute("aria-label", "Mes anterior");
        prevBtn.textContent = "‹";
        prevBtn.addEventListener("click", () => {
            this.shiftMonth(-1);
        });

        const monthSelect = document.createElement("select");
        monthSelect.className = "date-input-popover__select date-input-popover__month";
        monthSelect.setAttribute("aria-label", "Mes");
        MONTHS_ES.forEach((name, index) => {
            monthSelect.add(new Option(name, String(index + 1)));
        });
        monthSelect.addEventListener("change", () => {
            this.viewMonth = Number(monthSelect.value);
            this.focusedIso = buildIso(this.viewYear, this.viewMonth, 1);
            this.renderCalendarGrid();
        });

        const yearSelect = document.createElement("select");
        yearSelect.className = "date-input-popover__select date-input-popover__year";
        yearSelect.setAttribute("aria-label", "Año");
        yearSelect.addEventListener("change", () => {
            this.viewYear = Number(yearSelect.value);
            this.focusedIso = buildIso(this.viewYear, this.viewMonth, 1);
            this.renderCalendarGrid();
        });

        const nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "date-input-popover__nav";
        nextBtn.setAttribute("aria-label", "Mes siguiente");
        nextBtn.textContent = "›";
        nextBtn.addEventListener("click", () => {
            this.shiftMonth(1);
        });

        header.append(prevBtn, monthSelect, yearSelect, nextBtn);

        const weekdays = document.createElement("div");
        weekdays.className = "date-input-popover__weekdays";
        weekdays.setAttribute("aria-hidden", "true");
        for (const dayLabel of WEEKDAYS_ES) {
            const cell = document.createElement("span");
            cell.textContent = dayLabel;
            weekdays.appendChild(cell);
        }

        const grid = document.createElement("div");
        grid.className = "date-input-popover__grid";
        grid.setAttribute("role", "grid");
        grid.addEventListener("keydown", (event) => this.handleGridKeydown(event));

        const footer = document.createElement("div");
        footer.className = "date-input-popover__footer";

        const todayBtn = document.createElement("button");
        todayBtn.type = "button";
        todayBtn.className = "date-input-popover__action";
        todayBtn.textContent = "Hoy";
        todayBtn.addEventListener("click", () => {
            this.applyIsoValue(todayMexicoIso(), true);
            this.close(true);
        });

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "date-input-popover__action date-input-popover__action--secondary";
        clearBtn.textContent = "Limpiar";
        clearBtn.addEventListener("click", () => {
            this.applyIsoValue("", true);
            this.close(true);
        });

        footer.append(todayBtn, clearBtn);
        popover.append(header, weekdays, grid, footer);

        this.monthSelect = monthSelect;
        this.yearSelect = yearSelect;
        this.grid = grid;
        this.popover = popover;
        return popover;
    }

    populateYearOptions() {
        const currentYear = parseIsoParts(todayMexicoIso()).year;
        const minYear = Math.min(1900, this.viewYear - 5);
        const maxYear = Math.max(currentYear + 10, this.viewYear + 5);
        if (
            this.yearSelect.dataset.minYear === String(minYear) &&
            this.yearSelect.dataset.maxYear === String(maxYear)
        ) {
            return;
        }
        this.yearSelect.replaceChildren();
        for (let year = maxYear; year >= minYear; year -= 1) {
            this.yearSelect.add(new Option(String(year), String(year)));
        }
        this.yearSelect.dataset.minYear = String(minYear);
        this.yearSelect.dataset.maxYear = String(maxYear);
    }

    shiftMonth(delta) {
        const nextIso = addMonthsIso(
            this.focusedIso || buildIso(this.viewYear, this.viewMonth, 1),
            delta,
        );
        this.syncViewToIso(nextIso);
        this.renderCalendarGrid();
    }

    renderCalendarGrid(focusDay = false) {
        this.populateYearOptions();
        this.monthSelect.value = String(this.viewMonth);
        this.yearSelect.value = String(this.viewYear);
        this.grid.replaceChildren();

        const todayIso = todayMexicoIso();
        const firstDayOfMonth = new Date(Date.UTC(this.viewYear, this.viewMonth - 1, 1));
        const startWeekday = firstDayOfMonth.getUTCDay();
        const daysInMonth = new Date(Date.UTC(this.viewYear, this.viewMonth, 0)).getUTCDate();

        for (let pad = 0; pad < startWeekday; pad += 1) {
            const spacer = document.createElement("span");
            spacer.className = "date-input-popover__empty";
            spacer.setAttribute("aria-hidden", "true");
            this.grid.appendChild(spacer);
        }

        let focusButton = null;
        for (let day = 1; day <= daysInMonth; day += 1) {
            const iso = buildIso(this.viewYear, this.viewMonth, day);
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "date-input-popover__day";
            btn.dataset.date = iso;
            btn.textContent = String(day);
            btn.setAttribute("aria-label", `${pad2(day)}/${pad2(this.viewMonth)}/${this.viewYear}`);
            if (iso === todayIso) {
                btn.classList.add("date-input-popover__day--today");
            }
            const isSelected = iso === this.isoValue;
            if (isSelected) {
                btn.classList.add("date-input-popover__day--selected");
                btn.setAttribute("aria-selected", "true");
            }
            const isFocused = iso === this.focusedIso;
            btn.tabIndex = isFocused ? 0 : -1;
            if (isFocused) {
                focusButton = btn;
            }
            btn.addEventListener("click", () => {
                this.applyIsoValue(iso, true);
                this.close(true);
            });
            this.grid.appendChild(btn);
        }

        if (!focusButton) {
            focusButton = this.grid.querySelector("button.date-input-popover__day");
            if (focusButton) {
                focusButton.tabIndex = 0;
                this.focusedIso = focusButton.dataset.date;
            }
        }
        if (focusDay && focusButton) {
            focusButton.focus({ preventScroll: true });
        }
    }

    handleGridKeydown(event) {
        const current = this.focusedIso || this.isoValue || todayMexicoIso();
        let nextIso = null;
        if (event.key === "ArrowLeft") {
            nextIso = addDaysIso(current, -1);
        } else if (event.key === "ArrowRight") {
            nextIso = addDaysIso(current, 1);
        } else if (event.key === "ArrowUp") {
            nextIso = addDaysIso(current, -7);
        } else if (event.key === "ArrowDown") {
            nextIso = addDaysIso(current, 7);
        } else if (event.key === "PageUp") {
            nextIso = addMonthsIso(current, -1);
        } else if (event.key === "PageDown") {
            nextIso = addMonthsIso(current, 1);
        } else if (event.key === "Home") {
            const { year, month, day } = parseIsoParts(current);
            const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
            nextIso = addDaysIso(current, -weekday);
        } else if (event.key === "End") {
            const { year, month, day } = parseIsoParts(current);
            const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
            nextIso = addDaysIso(current, 6 - weekday);
        } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.applyIsoValue(current, true);
            this.close(true);
            return;
        } else if (event.key === "Escape") {
            event.preventDefault();
            this.close(true);
            return;
        }
        if (nextIso) {
            event.preventDefault();
            this.syncViewToIso(nextIso);
            this.renderCalendarGrid(true);
            this.positionPopover();
        }
    }

    positionPopover() {
        if (!this.isOpen || !this.popover) {
            return;
        }
        if (!this.input.isConnected) {
            this.close();
            return;
        }
        const rect = this.input.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
            this.close();
            return;
        }
        this.syncPickerAnchor();

        const popRect = this.popover.getBoundingClientRect();
        const popWidth = popRect.width || 288;
        const popHeight = popRect.height || 312;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const margin = 8;
        const gap = 6;

        let top = rect.bottom + gap;
        if (top + popHeight > viewportH - margin && rect.top - gap - popHeight >= margin) {
            top = rect.top - gap - popHeight;
        }
        top = Math.max(margin, Math.min(top, Math.max(margin, viewportH - popHeight - margin)));

        let left = rect.left;
        left = Math.max(margin, Math.min(left, Math.max(margin, viewportW - popWidth - margin)));

        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;

        // Compensa cualquier containing block desplazado (p. ej. <dialog> o ancestros con transform).
        const actual = this.popover.getBoundingClientRect();
        const deltaX = actual.left - left;
        const deltaY = actual.top - top;
        if (Math.abs(deltaX) > 0.5 || Math.abs(deltaY) > 0.5) {
            this.popover.style.left = `${Math.round(left - deltaX)}px`;
            this.popover.style.top = `${Math.round(top - deltaY)}px`;
        }
    }

    open(focusCalendar = false) {
        if (this.readOnly || this.input.disabled) {
            return;
        }
        if (activeDateInput && activeDateInput !== this) {
            activeDateInput.close();
        }
        const popover = this.ensurePopover();
        this.syncViewToIso(this.isoValue || todayMexicoIso());

        // Si está dentro de un <dialog open> en top-layer, montar el calendario dentro del dialog para no quedar detrás del backdrop.
        const openDialog = this.input.closest("dialog[open]");
        const host = openDialog || document.body;
        if (popover.parentNode !== host) {
            host.appendChild(popover);
        }

        this.isOpen = true;
        activeDateInput = this;
        this.input.setAttribute("aria-expanded", "true");
        popover.hidden = false;
        this.renderCalendarGrid(focusCalendar);
        this.positionPopover();

        window.addEventListener("scroll", this.boundReposition, true);
        window.addEventListener("resize", this.boundReposition);
        document.addEventListener("pointerdown", this.boundOutsidePointer, true);
        document.addEventListener("keydown", this.boundWindowKeydown, true);
    }

    close(restoreFocus = false) {
        if (!this.isOpen) {
            return;
        }
        this.isOpen = false;
        if (activeDateInput === this) {
            activeDateInput = null;
        }
        this.input.setAttribute("aria-expanded", "false");
        if (this.popover) {
            this.popover.hidden = true;
            if (this.popover.parentNode) {
                this.popover.parentNode.removeChild(this.popover);
            }
        }
        window.removeEventListener("scroll", this.boundReposition, true);
        window.removeEventListener("resize", this.boundReposition);
        document.removeEventListener("pointerdown", this.boundOutsidePointer, true);
        document.removeEventListener("keydown", this.boundWindowKeydown, true);
        if (restoreFocus && this.input.isConnected) {
            this.input.focus({ preventScroll: true });
        }
    }

    render(parent) {
        parent.appendChild(this.label);
        parent.appendChild(this.input);
        parent.appendChild(this.picker);
        const form = this.input.form;
        if (form && !this.formResetBound) {
            this.formResetBound = true;
            form.addEventListener("reset", () => {
                window.setTimeout(() => {
                    this.applyIsoValue("", false);
                    this.close();
                }, 0);
            });
        }
    }
}

export default DateInput;
