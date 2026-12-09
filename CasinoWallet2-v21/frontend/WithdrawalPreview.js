import CurrencyFormatter from "./CurrencyFormatter.js";

const currency = new CurrencyFormatter();

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

const reasons = {
    BALANCE_WAGERING_PENDING: "Hay apuestas de Balance pendientes de conciliar.",
    WITHDRAWAL_MUST_BE_TOTAL: "Captura el retiro completo de las carteras disponibles y cierra la sesión en máquina.",
    WITHDRAWAL_FISCAL_HISTORY_PENDING: "Hace falta conciliar el origen del saldo antes de poder clasificar el retiro.",
    INSUFFICIENT_BALANCE: "El pago supera el saldo disponible de Balance.",
    INSUFFICIENT_PROMOTION_WITHDRAWABLE: "El pago supera el saldo de promoción retirable.",
    INSUFFICIENT_COURTESY: "El pago supera el saldo de cortesía.",
    BUSINESS_DAY_NOT_OPEN: "Abre el día operativo para registrar un retiro.",
    CASHIER_SESSION_CLOSED: "Abre tu sesión de caja y el día operativo para calcular el retiro.",
    CLIENT_HAS_UNRESOLVED_MACHINE_FUNDS: "El cliente tiene fondos de máquina pendientes de conciliación.",
    WITHDRAWAL_PREVIEW_CHANGED: "Los importes o el historial del retiro cambiaron. Calcula el retiro nuevamente.",
    WITHDRAWAL_AMOUNT_REQUIRED: "Captura el importe total que deseas retirar.",
    WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE: "El importe solicitado supera el premio disponible. Ajusta el monto o selecciona retiro total.",
    WITHDRAWAL_ACTIVE_SESSION: "Cierra y concilia la sesión en máquina antes de pagar el retiro.",
    WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE: "El perfil fiscal vigente requiere retiro total para esta plaza.",
    FISCAL_MULTIPLE_ACTIVE_PROFILES: "Existen múltiples perfiles fiscales activos para esta fecha operativa. Contacta a Administración.",
    DEPOSIT_PREVIEW_CHANGED: "La política comercial o el perfil fiscal cambiaron. Actualiza la vista previa antes de vender.",
    DEPOSIT_DEDUCTIONS_EXCEED_GROSS: "Las deducciones configuradas superan el importe bruto del depósito.",
};

class WithdrawalPreview {
    constructor(onCalculate) {
        this.container = element("section", "", "sales-withdrawal-preview");
        this.container.setAttribute("aria-labelledby", "withdrawal-preview-title");
        const heading = element("div", "", "sales-withdrawal-preview__heading");
        const title = element("h3", "Desglose fiscal del retiro");
        title.id = "withdrawal-preview-title";
        this.button = element("button", "Calcular retiro");
        this.button.type = "button";
        this.button.addEventListener("click", onCalculate);
        heading.append(title, this.button);
        const kindLabel = element("label", "Tipo de retiro", "sales-withdrawal-preview__kind");
        this.kind = document.createElement("select");
        this.kind.id = "withdrawal-kind";
        this.kind.name = "withdrawal_kind";
        for (const [value, label] of [["full", "Retiro total"], ["prize_only", "Sólo premio (seguir jugando)"]]) {
            const option = element("option", label);
            option.value = value;
            this.kind.append(option);
        }
        this.kind.addEventListener("change", () => this.clear());
        kindLabel.append(this.kind);
        this.status = element("p", "", "sales-withdrawal-preview__status");
        this.status.setAttribute("role", "status");
        this.summary = element("dl", "", "sales-withdrawal-preview__summary");
        this.deposits = element("details", "", "sales-withdrawal-preview__deposits");
        this.container.append(heading, kindLabel, this.status, this.summary, this.deposits);
        this.clear();
    }

    render(parent) {
        parent.append(this.container);
    }

    clear(message = "Captura los montos de pago para consultar la devolución, premio e impuestos.") {
        this.summary.replaceChildren();
        this.deposits.replaceChildren();
        this.deposits.hidden = true;
        this.summary.hidden = true;
        this.status.textContent = message;
        this.status.dataset.state = "";
    }

    message(result) {
        if (result.eligible) return "Retiro calculado. Confirma la operación para emitir el comprobante con el importe definitivo.";
        if (result.activeSession) return "Cierra y concilia la sesión en máquina antes de registrar el retiro.";
        return result.message || reasons[result.code] || "Revisa los importes y el estado del cliente antes de registrar el retiro.";
    }

    show(result, registered = false) {
        const withdrawal = result.withdrawal;
        this.clear(registered ? "Retiro registrado. Importes guardados en el comprobante." : this.message(result));
        this.status.dataset.state = result.eligible ? "success" : "error";
        if (!withdrawal) return;
        if (registered && withdrawal.kind) this.kind.value = withdrawal.kind;
        const rows = [];
        if (withdrawal.origin) {
            rows.push(["Depósitos de origen", withdrawal.origin.depositGross], ["Capital retirable acreditado", withdrawal.origin.redeemableCapital]);
        }
        if (withdrawal.availablePrize != null) rows.push(["Premio disponible antes del retiro", withdrawal.availablePrize]);
        rows.push([result.eligible ? "Saldo a pagar (bruto)" : "Importe solicitado", withdrawal.gross]);
        if (result.code === "WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE") {
            if (withdrawal.remainingCapital != null) rows.push(["Capital a conservar", withdrawal.remainingCapital]);
        } else if (Number(withdrawal.unclassified) > 0) {
            rows.push(["Importe pendiente de clasificar", withdrawal.unclassified]);
        } else {
            rows.push(["Devolución de capital", withdrawal.refund], ["Premio gravable", withdrawal.prize]);
            const fiscalLines = withdrawal.fiscal?.lines;
            if (Array.isArray(fiscalLines) && fiscalLines.length) {
                for (const line of fiscalLines) {
                    const rate = line.rateLabel || `${Number(line.rateBps || 0) / 100}%`;
                    if (line.settlementMode === "assumed_by_operator") {
                        rows.push([
                            `${line.conceptName} (${rate} · asumido operador)`,
                            `${currency.format(0)} (op: ${currency.format(line.assumedByOperator)})`,
                        ]);
                    } else {
                        rows.push([`${line.conceptName} (${rate})`, line.withheld]);
                    }
                }
                rows.push(["Total de retenciones", withdrawal.fiscal.withheldTax]);
                if (Number(withdrawal.fiscal.assumedByOperator) > 0) {
                    rows.push(["Impuesto asumido por el operador", withdrawal.fiscal.assumedByOperator]);
                }
            } else {
                rows.push(["Retención federal (1%)", withdrawal.federal], ["Retención estatal (6%)", withdrawal.state]);
                const totalTaxesCents = Math.round(Number(withdrawal.federal || 0) * 100)
                    + Math.round(Number(withdrawal.state || 0) * 100)
                    + Math.round(Number(withdrawal.otherTax || 0) * 100);
                rows.push(["Total de retenciones", totalTaxesCents / 100]);
            }
            rows.push([registered ? "Total pagado" : "Total a entregar", withdrawal.net]);
            if (withdrawal.balanceAfter != null) rows.push(["Saldo final", withdrawal.balanceAfter]);
            if (withdrawal.remainingCapital != null) rows.push(["Capital que permanece", withdrawal.remainingCapital]);
        }
        if (withdrawal.fiscal?.profileName) {
            rows.push([
                "Perfil fiscal aplicado",
                `${withdrawal.fiscal.profileName}${withdrawal.fiscal.profileVersion ? ` · v${withdrawal.fiscal.profileVersion}` : ""}`,
            ]);
        }
        if (Number(withdrawal.priorPrizePaid) > 0) {
            rows.push(["Premios ya pagados en este ciclo", withdrawal.priorPrizePaid]);
            rows.push(["Retenciones anteriores", (Math.round(Number(withdrawal.priorFederal || 0) * 100) + Math.round(Number(withdrawal.priorState || 0) * 100)) / 100]);
        }
        for (const [label, amount] of rows) {
            if (amount === null || amount === undefined) continue;
            const row = element("div", "", ["Total a entregar", "Total pagado"].includes(label) ? "sales-withdrawal-preview__total" : "");
            const formatted = typeof amount === "string" ? amount : currency.format(amount);
            row.append(element("dt", label), element("dd", formatted));
            this.summary.append(row);
        }
        this.summary.hidden = false;
        const deposits = withdrawal.origin?.deposits || [];
        if (deposits.length) {
            this.deposits.append(element("summary", `Depósitos incluidos (${deposits.length})`));
            const list = element("ul");
            for (const deposit of deposits) {
                const folio = deposit.saleId == null ? "Depósito de esta operación" : `Venta #${deposit.saleId}`;
                list.append(element("li", `${folio} · ${deposit.businessDate || ""} · Recibido ${currency.format(deposit.gross)} · Retirable ${currency.format(deposit.redeemable)}`));
            }
            this.deposits.append(list);
            this.deposits.hidden = false;
        }
    }
}

export default WithdrawalPreview;
