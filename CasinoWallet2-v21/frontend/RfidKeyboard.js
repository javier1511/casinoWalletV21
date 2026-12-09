class RfidKeyboard {
    constructor({ input, delay = 200, onRead = null, allowManual = false }) {
        if (!(input instanceof HTMLInputElement)) {
            throw new Error("RfidKeyboard requiere un input válido");
        }
        this.input = input;
        this.delay = delay;
        this.onRead = onRead;
        this.allowManual = allowManual;
        this.timer = null;
        this.rawValue = "";
        this.cardUid = null;
        this.handleKeydown = this.handleKeydown.bind(this);
        this.input.addEventListener("keydown", this.handleKeydown);
        this.input.setAttribute("autocomplete", "off");
    }

    /* =====================================================
   CAPTURAR LECTOR
  ===================================================== */

    handleKeydown(event) {
        if (this.allowManual) {
            // Sólo para buscadores de consulta; no habilitar en carga/retiro SAS.
            if (event.key === "Enter") {
                const value = this.input.value
                    .trim()
                    .replace(/^0x/i, "")
                    .toUpperCase();
                if (/^[0-9A-F]{8}$/.test(value)) {
                    this.input.value = value;
                    this.cardUid = value;
                    if (this.onRead) {
                        this.onRead({
                            rawValue: value,
                            cardUid: value,
                        });
                    }
                }
            }
            return;
        }
        /*
         * Permitimos TAB para que el cajero
         * pueda navegar por el formulario.
         */

        if (event.key === "Tab") {
            return;
        }

        /*
         * Evitamos que el número original
         * aparezca físicamente en el input.
         */

        event.preventDefault();

        /*
         * Solo aceptamos números del lector.
         */

        if (/^[0-9]$/.test(event.key)) {
            /*
             * Si ya había una tarjeta procesada,
             * una nueva pulsación significa
             * una nueva lectura.
             */

            if (this.cardUid) {
                this.rawValue = "";
                this.cardUid = null;
            }
            this.rawValue += event.key;

            /*
             * El cajero únicamente ve esto
             * mientras el lector trabaja.
             */

            this.input.value = "Cargando...";
            clearTimeout(this.timer);

            /*
             * Cuando el lector deja de enviar
             * caracteres, procesamos el número.
             */

            this.timer = setTimeout(() => {
                this.process();
            }, this.delay);
        }
    }

    /* =====================================================
   PROCESAR LECTURA
  ===================================================== */

    process() {
        const rawValue = this.rawValue;
        if (!rawValue) {
            return;
        }
        try {
            const cardUid = RfidKeyboard.fromKeyboard(rawValue);
            this.cardUid = cardUid;

            /*
             * Ahora sí mostramos el UID que
             * utiliza nuestro sistema.
             */

            this.input.value = cardUid;
            if (typeof this.onRead === "function") {
                this.onRead({
                    rawValue,
                    cardUid,
                });
            }
        } catch (error) {
            this.cardUid = null;
            this.input.value = "Tarjeta inválida";
            console.error(
                "[RFID KEYBOARD]",
                error instanceof Error ? error.message : String(error),
            );
        } finally {
            /*
             * Ya no necesitamos conservar
             * el decimal original.
             */

            this.rawValue = "";
        }
    }

    /* =====================================================
   DECIMAL HID -> UID
   
   3257221465
        ↓
   C2254159
        ↓
   594125C2
  ===================================================== */

    static fromKeyboard(value) {
        const raw = String(value ?? "").trim();
        if (!raw || !/^\d+$/.test(raw)) {
            throw new Error("Formato RFID inválido");
        }
        const decimal = BigInt(raw);
        if (decimal > 0xffffffffn) {
            throw new Error("RFID fuera de rango");
        }
        const hex = decimal.toString(16).padStart(8, "0").toUpperCase();
        const bytes = hex.match(/.{2}/g);
        if (!bytes || bytes.length !== 4) {
            throw new Error("No se pudo convertir el RFID");
        }
        return bytes.reverse().join("");
    }

    /* =====================================================
   OBTENER UID
  ===================================================== */

    getValue() {
        return this.cardUid;
    }

    /* =====================================================
   LIMPIAR
  ===================================================== */

    clear({ focus = true } = {}) {
        clearTimeout(this.timer);
        this.rawValue = "";
        this.cardUid = null;
        this.input.value = "";
        if (focus) {
            this.input.focus();
        }
    }

    /* =====================================================
   FOCUS
  ===================================================== */

    focus() {
        this.input.focus();
    }

    /* =====================================================
   DESTROY
  ===================================================== */

    destroy() {
        clearTimeout(this.timer);
        this.input.removeEventListener("keydown", this.handleKeydown);
        this.rawValue = "";
        this.cardUid = null;
    }
}
export default RfidKeyboard;
