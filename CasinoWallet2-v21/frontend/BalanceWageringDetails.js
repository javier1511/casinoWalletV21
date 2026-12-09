import CurrencyFormatter from "./CurrencyFormatter.js";

const currency = new CurrencyFormatter();
const amount = value => value == null ? "Sin registro" : currency.format(value / 100);
const labels = {
    pending: "Pendiente",
    completed: "Cumplido",
    expired: "Vencido",
};
const reasons = {
    wager_met: "Requisito de apuesta cumplido",
    full_withdrawal: "Retiro total",
    balance_lost: "Saldo agotado en sesión conciliada",
    rule_disabled: "Configuración desactivada",
    cycle_reset: "Nuevo ciclo tras saldo agotado",
    deposit_cancelled: "Depósito cancelado",
};

function element(tag, value) {
    const node = document.createElement(tag);
    if (value != null) node.textContent = String(value);
    return node;
}

export default class BalanceWageringDetails {
    constructor(progress) {
        this.container = element("section");
        this.container.className = "sales-wagering-detail";
        const heading = element("h4", "Wagering por depósito");
        const summary = element("p", progress.enabled
            ? `Apuesta pendiente de conciliar: ${amount(progress.pendingCents)}.`
            : "Wagering de Balance desactivado.");
        this.container.append(heading, summary);
        const deposits = progress.deposits || [];
        if (!deposits.length) return;
        const details = element("details");
        details.append(element("summary", `Consultar depósitos (${deposits.length})`));
        const list = element("div");
        list.className = "sales-wagering-detail__list";
        for (const deposit of deposits) {
            const article = element("article");
            const title = element("strong", `Depósito #${deposit.saleId} · ${deposit.businessDate || ""}`);
            const state = element("span", labels[deposit.status] || deposit.status);
            state.className = "sales-wagering-detail__state";
            state.dataset.status = deposit.status;
            const fields = element("dl");
            for (const [label, value] of [
                ["Recibido", amount(deposit.originalCents)],
                ["Acreditado", amount(deposit.creditedCents)],
                ["Base del requisito", deposit.basisCents != null ? amount(deposit.basisCents) : "Histórica"],
                ["Multiplicador", `${deposit.multiplier}x`],
                ["Requerido", amount(deposit.requiredCents)],
                ["Jugado", amount(deposit.wageredCents)],
                ["Pendiente", amount(deposit.pendingCents)],
            ]) {
                const row = element("div");
                row.append(element("dt", label), element("dd", value));
                fields.append(row);
            }
            article.append(title, state, fields);
            if (deposit.reason) article.append(element("p", reasons[deposit.reason] || deposit.reason));
            list.append(article);
        }
        details.append(list);
        this.container.append(details);
    }

    render(parent) {
        parent.append(this.container);
    }
}
