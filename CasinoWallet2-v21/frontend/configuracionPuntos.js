import { api, node, field, input, submit } from "./LoyaltyUi.js";
const form = document.querySelector("#points-settings"),
    status = document.querySelector("#status");
const labels = {
    deposit: "Depósitos recibidos (importe bruto)",
    coin_in: "Coin In de Balance",
    coin_out: "Premios del juego de Balance",
    win: "Ganancia neta positiva de Balance",
    visit: "Visita (una por día operativo)",
    registration: "Registro de cliente",
    birthday: "Cumpleaños",
    event: "Participación en evento",
    manual: "Asignación de puntos libres"
};
const monetary = ["deposit", "coin_in", "coin_out", "win"];
const descriptions = {
    deposit: "Considera el total recibido en efectivo, tarjeta y dólares en MXN, antes de la reserva y custodia. $100 recibidos equivalen a $100 para acumular puntos; las asignaciones de cortesía y promoción se excluyen.",
    coin_in: "Suma el dinero de Balance jugado en una sesión SAS liquidada. No es el depósito ni el saldo restante.",
    coin_out: "Se calcula con los premios generados por el juego de Balance de una sesión liquidada.",
    win: "Solo considera la ganancia positiva: premios de Balance menos el Coin In de Balance. Una pérdida no otorga puntos por este origen.",
    visit: "Otorga puntos una sola vez por cliente y día operativo al liquidar una sesión válida.",
    registration: "Se otorga una vez al registrar un cliente nuevo después de habilitar esta equivalencia.",
    birthday: "Se acredita una vez por año en la fecha de cumpleaños del cliente.",
    event: "Se acredita al registrar la participación de un cliente en un evento vigente.",
    manual: "Permite otorgar puntos libres indicando cantidad y motivo; no acredita efectivo ni promociones.",
};

const formatPoints = (value) => new Intl.NumberFormat("es-MX", { maximumFractionDigits: 4 }).format(value);

class PointRulePreview {
    constructor(rule, enabled, amount, points) {
        this.container = node("p", null, { class: "points-rule-preview" });
        this.rule = rule;
        this.enabled = enabled;
        this.amount = amount;
        this.points = points;
        for (const control of [enabled, amount, points]) {
            control.addEventListener("input", () => this.update());
            control.addEventListener("change", () => this.update());
        }
        this.update();
    }

    update() {
        const isMonetary = monetary.includes(this.rule.source);
        const money = Number(this.amount.value);
        const points = Number(this.points.value);
        const amountCents = Math.round(money * 100);
        this.container.dataset.enabled = String(this.enabled.checked);
        if (this.rule.source === "manual") {
            this.container.textContent = this.enabled.checked ? "Habilitada: el administrador elige la cantidad al asignarla." : "Desactivada: no se permiten asignaciones libres.";
            return;
        }
        if (!Number.isSafeInteger(points) || points <= 0 || (isMonetary && (!Number.isSafeInteger(amountCents) || amountCents < 1))) {
            this.container.textContent = "Completa una equivalencia válida.";
            return;
        }
        const prefix = this.enabled.checked ? "Ejemplo activo" : "Ejemplo si se activa";
        this.container.textContent = isMonetary
            ? `${prefix}: $500 MXN de este origen = ${formatPoints(Math.floor(50000 * points * 10000 / amountCents) / 10000)} puntos.`
            : `${prefix}: cada evento válido otorga ${formatPoints(points)} puntos.`;
    }

    render(parent) {
        parent.appendChild(this.container);
    }
}
async function load() {
    const data = await api("/loyalty/settings");
    form.replaceChildren();
    const multiple = input("multiple", "checkbox"),
        expiration = input("expiration", "number", {
            min: 0,
            max: 3650,
            required: ""
        });
    multiple.checked = data.allowMultiple;
    expiration.value = data.expirationDays;
    form.append(
        node("h2", "1. Acumulación y vigencia"),
        node("p", "Activa únicamente los orígenes que quieras premiar. Los puntos se acumulan en una cartera independiente del dinero. Los cambios aplican a eventos nuevos."),
        field("Permitir combinar orígenes monetarios", multiple),
        field("Vencimiento en días (0 = sin vencimiento)", expiration),
        node("p", "Si no permites combinar orígenes, selecciona solo uno entre Depósitos, Coin In, premios o ganancia neta. Visitas, registro, cumpleaños, eventos y asignación libre pueden coexistir."),
        node("h2", "2. Cómo se ganan los puntos"),
    );
    const entries = data.rules.map(rule => {
        const row = node("fieldset");
        row.append(node("legend", labels[rule.source]));
        const enabled = input("enabled", "checkbox"),
            amount = input("amount", "number", {
                min: "0.01",
                step: "0.01",
                required: ""
            }),
            points = input("points", "number", {
                min: 1,
                max: 1000000,
                required: ""
            });
        enabled.checked = rule.enabled;
        amount.value = rule.amount_cents / 100;
        points.value = rule.points;
        row.append(field(rule.source === "manual" ? "Permitir asignación manual" : "Habilitar acumulación", enabled));
        row.append(node("small", descriptions[rule.source], { class: "loyalty-field__help" }));
        if (monetary.includes(rule.source)) row.append(field("Por cada importe (MXN)", amount));
        if (rule.source !== "manual") row.append(field("Puntos otorgados", points));
        new PointRulePreview(rule, enabled, amount, points).render(row);
        form.append(row);
        return {
            rule,
            enabled,
            amount,
            points
        };
    });
    const courtesy = input("courtesy", "checkbox"),
        courtesyPoints = input("courtesyPoints", "number", {
            min: 1,
            required: ""
        }),
        courtesyValue = input("courtesyValue", "number", {
            min: "0.01",
            step: "0.01",
            required: ""
        });
    courtesy.checked = data.courtesyEnabled;
    courtesyPoints.value = data.courtesyPoints;
    courtesyValue.value = data.courtesyCents / 100;
    form.append(node("h2", "3. Equivalencia de canje por cortesía"), node("p", "Esta sección define cuántos puntos necesita gastar el cliente para recibir una cortesía; no genera puntos."), field("Habilitar canje por cortesías", courtesy), field("Puntos requeridos", courtesyPoints), field("Importe de cortesía (MXN)", courtesyValue), node("p", "Los productos y servicios tienen sus propios puntos requeridos en el catálogo."), node("button", "Guardar equivalencias", {
        type: "submit"
    }));
    submit(form, status, async () => {
        await api("/loyalty/settings", "PUT", {
            allowMultiple: multiple.checked,
            expirationDays: Number(expiration.value),
            courtesyEnabled: courtesy.checked,
            courtesyPoints: Number(courtesyPoints.value),
            courtesyCents: Math.round(Number(courtesyValue.value) * 100),
            rules: entries.map(({
                rule,
                enabled,
                amount,
                points
            }) => ({
                source: rule.source,
                enabled: enabled.checked,
                amount_cents: monetary.includes(rule.source) ? Math.round(Number(amount.value) * 100) : 1,
                points: Number(points.value)
            }))
        });
    });
}
load().catch(e => status.textContent = e.message);
