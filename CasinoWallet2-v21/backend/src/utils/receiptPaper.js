import { depositReceiptIdentity } from "./depositReceiptIdentity.js";
import { receiptPresentationForRender } from "./receiptPresentation.js";

const money = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
});
const amountLabels = {
    fondo: "Fondo",
    efectivo: "Efectivo",
    tarjeta: "Tarjeta",
    dolares: "Dólares (importe registrado en MXN)",
    promocion: "Promoción informativa",
    cortesia: "Cortesía",
    pago: "Pago total",
    pago_balance: "Pago de balance",
    pago_promotion_withdrawable: "Pago de promoción retirable",
    pago_courtesy: "Pago de cortesía",
    jackpot: "Jackpot",
    reposicion_tarjeta: "Reposición de tarjeta",
};
const paymentFields = new Set(["efectivo", "tarjeta", "dolares"]);

function formatBpsRate(bps) {
    const pct = Number(bps || 0) / 100;
    return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/0$/, "")}%`;
}

export function receiptStatusLabel(value) {
    return {
        active: "Registrada",
        cancelled: "Cancelada",
        canceled: "Cancelada",
        completed: "Completada",
    }[value] || value || "Registrada";
}

function receiptDate(value) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
    return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : value || "";
}

export function mergeReceiptWithdrawal(saved, persisted) {
    if (!saved || !persisted) return saved || persisted;
    // La fotografía del ticket conserva sus importes. Sólo se complementa
    // con el origen y saldo comprobados de ese mismo retiro.
    if (saved.gross !== persisted.gross || saved.refund !== persisted.refund || saved.prize !== persisted.prize) return saved;
    return {
        ...saved,
        ...(saved.origin == null && persisted.origin != null ? { origin: persisted.origin } : {}),
        ...(saved.balanceAfter == null && Number.isFinite(persisted.balanceAfter) ? { balanceAfter: persisted.balanceAfter } : {}),
        ...Object.fromEntries(["kind", "availablePrize", "remainingCapital", "priorRefundPaid", "priorPrizePaid", "priorFederal", "priorState", "priorNetPaid"]
            .filter(field => saved[field] == null && persisted[field] != null)
            .map(field => [field, persisted[field]])),
    };
}

function fiscalLineRow(line) {
    const rate = line.rateLabel || formatBpsRate(line.rateBps);
    if (line.settlementMode === "assumed_by_operator") {
        return [
            `${line.conceptName} (${rate} · asumido operador)`,
            `${money.format(0)} (op: ${money.format(line.assumedByOperator)})`,
        ];
    }
    return [`${line.conceptName} (${rate})`, money.format(line.withheld)];
}

function structuredDepositRows(receipt) {
    const rows = [];
    const dep = receipt.deposit;
    const commercial = dep.commercialPolicy;
    const fiscalDeposit = receipt.fiscal?.deposit;

    if (receipt.simulationKind === "commercial_accreditation_only") {
        rows.push(["Importe recibido (simulado)", money.format(dep.gross)]);
        if (commercial && commercial.basePercentBps < 10000 && Number(dep.reserve) > 0) {
            rows.push([`Base interna comercial (${formatBpsRate(commercial.basePercentBps)})`, money.format(dep.base)]);
        }
        const reserveRate = formatBpsRate(commercial?.effectiveReservePercentBps ?? 0);
        rows.push([`Reserva comercial (${reserveRate})`, money.format(dep.reserve)]);
        rows.push(["Saldo acreditado (simulado)", money.format(dep.credited)]);
        return rows;
    }

    for (const [key, value] of Object.entries(receipt.amounts || {})) {
        const amount = Number(value);
        if (!Number.isFinite(amount) || !amount || !paymentFields.has(key)) continue;
        rows.push([amountLabels[key] || key, money.format(amount)]);
    }

    rows.push(["Importe bruto recibido", money.format(dep.gross)]);

    const showCommercial = Boolean(
        commercial && (Number(dep.reserve) > 0 || commercial.id != null || !fiscalDeposit),
    );
    if (showCommercial) {
        if (commercial.basePercentBps < 10000 && Number(dep.reserve) > 0) {
            rows.push([`Base interna comercial (${formatBpsRate(commercial.basePercentBps)})`, money.format(dep.base)]);
        }
        const reserveRate = formatBpsRate(commercial.effectiveReservePercentBps ?? 0);
        rows.push([`Reserva comercial (${reserveRate})`, money.format(dep.reserve)]);
    }

    if (fiscalDeposit) {
        rows.push([receipt.simulation ? "Base ilustrativa" : "Base gravable", money.format(fiscalDeposit.taxableBase)]);
        for (const line of fiscalDeposit.lines || []) {
            rows.push(fiscalLineRow(line));
        }
        if ((fiscalDeposit.lines || []).length > 1 || Number(fiscalDeposit.withheldTax) > 0) {
            rows.push(["Total retenciones", money.format(fiscalDeposit.withheldTax)]);
        }
    }

    rows.push(["Saldo acreditado", money.format(dep.credited)]);
    return rows;
}

function amountRows(receipt, depositLayout = false) {
    const isStructuredDeposit = Boolean(
        receipt.deposit && (receipt.deposit.structured || receipt.fiscal?.deposit || receipt.simulation),
    );
    const rows = receipt.deposit
        ? (isStructuredDeposit
            ? structuredDepositRows(receipt)
            : [
                [depositLayout ? "Dep Custodia (IEPS Inc.)" : "Dep Custodia", money.format(receipt.deposit.custody)],
                ["Reserva", money.format(receipt.deposit.reserve)],
            ])
        : [];
    for (const [key, value] of Object.entries(receipt.amounts || {})) {
        const amount = Number(value);
        if (!Number.isFinite(amount) || !amount || (receipt.deposit && paymentFields.has(key))) {
            continue;
        }
        if (receipt.withdrawal && (key === "pago" || key === "jackpot")) continue;
        // Si sólo se pagó Balance, repetir el importe bruto no añade información.
        if (receipt.withdrawal && key === "pago_balance" && amount === receipt.withdrawal.gross &&
            !Number(receipt.amounts?.pago_promotion_withdrawable) && !Number(receipt.amounts?.pago_courtesy)) continue;
        rows.push([amountLabels[key] || key, money.format(amount)]);
    }
    if (receipt.withdrawal) {
        const w = receipt.withdrawal;
        const fiscalWithdrawal = w.fiscal || receipt.fiscal?.withdrawal || null;
        if (w.kind === "prize_only" && !receipt.simulation) rows.push(["Retiro", "Sólo premio"]);
        if (!receipt.simulation || Number(w.refund) > 0) {
            rows.push(["Pago bruto", money.format(w.gross)]);
        }
        if (Number(receipt.amounts?.jackpot) > 0) rows.push(["Incluye jackpot", money.format(receipt.amounts.jackpot)]);
        if (w.unclassified > 0) {
            rows.push(["Retiro pendiente de clasificación", money.format(w.unclassified)]);
        } else if (fiscalWithdrawal) {
            if (!receipt.simulation || Number(w.refund) > 0) {
                rows.push(["Devolución", money.format(w.refund)]);
            }
            rows.push([receipt.simulation ? "Premio gravable ilustrativo" : "Premio gravable", money.format(w.prize)]);
            for (const line of fiscalWithdrawal.lines || []) {
                rows.push(fiscalLineRow(line));
            }
            rows.push(["Total retenciones", money.format(fiscalWithdrawal.withheldTax)]);
        } else {
            const taxCents = Math.round(w.federal * 100) + Math.round(w.state * 100) + Math.round(Number(w.otherTax || 0) * 100);
            rows.push(["Devolución", money.format(w.refund)], ["Premio gravable", money.format(w.prize)],
                ["ISR federal (1%)", money.format(w.federal)], ["Impuesto estatal (6%)", money.format(w.state)]);
            rows.push(["Total retenciones", money.format(taxCents / 100)]);
        }
        rows.push([receipt.simulation ? "Importe neto a pagar" : "Total pagado", money.format(w.net)]);
        if (Number.isFinite(w.balanceAfter) && !receipt.simulation) rows.push(["Saldo final", money.format(w.balanceAfter)]);
        if (w.kind === "prize_only" && Number.isFinite(w.remainingCapital)) rows.push(["Capital restante", money.format(w.remainingCapital)]);
        if (Number(w.priorPrizePaid) > 0) {
            rows.push(["Premios pagados antes", money.format(w.priorPrizePaid)]);
            const priorTaxes = Math.round(Number(w.priorFederal || 0) * 100) + Math.round(Number(w.priorState || 0) * 100);
            rows.push(["Retenciones anteriores", money.format(priorTaxes / 100)]);
        }
    } else if (Number(receipt.amounts?.pago) > 0 || Number(receipt.amounts?.jackpot) > 0) {
        rows.push(["Retiro sin desglose fiscal", "Consultar historial"]);
    }
    return rows;
}

export function receiptPaper(receipt, audit) {
    const jornada = receiptDate(receipt.businessDate);
    const operationDate = receiptDate(receipt.transactionDate);
    const operationTime = receipt.transactionTime?.slice(0, 5);
    const series = /^([A-Z]+)-/.exec(receipt.folio || "")?.[1];
    const isSimulation = Boolean(receipt.simulation);
    const isCommercialDemo = receipt.simulationKind === "commercial_accreditation_only";
    const hasPayment = Boolean(receipt.withdrawal || Number(receipt.amounts?.pago) > 0 || Number(receipt.amounts?.jackpot) > 0);
    const isStructuredDeposit = Boolean(
        receipt.deposit && (receipt.deposit.structured || receipt.fiscal?.deposit || isSimulation),
    );
    const depositLayout = Boolean(receipt.deposit && !hasPayment && !isStructuredDeposit);

    let title = "Comprobante digital";
    if (isCommercialDemo) title = "Recarga de saldo";
    else if (isSimulation && receipt.deposit && !hasPayment) title = "Recarga / depósito";
    else if (isSimulation && hasPayment) {
        const w = receipt.withdrawal;
        title = w && Number(w.prize) === 0 && Number(w.refund) > 0 && Number(w.refund) === Number(w.gross)
            ? "Devolución de capital"
            : "Pago de premio";
    }
    else if (receipt.deposit && hasPayment) title = "Depósito y pago";
    else if (receipt.deposit) title = isStructuredDeposit ? "Recarga / depósito" : "Depósito en custodia";
    else if (hasPayment) {
        const w = receipt.withdrawal;
        if (w && !(Number(w.unclassified) > 0)) {
            if (Number(w.prize) > 0) title = "Ticket de pago de premio";
            else if (Number(w.refund) > 0) title = "Ticket de devolución";
            else title = "Ticket de pago";
        } else {
            title = "Ticket de pago";
        }
    }
    else if (Number(receipt.amounts?.reposicion_tarjeta) > 0) title = amountLabels.reposicion_tarjeta;

    const status = receiptStatusLabel(receipt.currentStatus || receipt.status);
    const identity = isSimulation
        ? [
            ["Folio prueba", receipt.folio || receipt.saleId],
            ["Fecha simulada", jornada],
        ].filter(([, value]) => value)
        : [
            ["CAJA", receipt.cashierSessionId != null ? `Sesión ${receipt.cashierSessionId}` : ""],
            ["CAJERO", receipt.cashier],
            ["TURNO", receipt.cashierOpeningTime ? `Apertura ${receipt.cashierOpeningTime.slice(0, 5)}` : ""],
            ["JORNADA", [jornada, operationTime].filter(Boolean).join(" ")],
            ["Fecha de operación", operationDate !== jornada ? operationDate : ""],
            ["No. FOLIO", receipt.saleId],
        ].filter(([, value]) => value);

    const provenance = [];
    const fiscalProfile = receipt.fiscal || receipt.withdrawal?.fiscal || receipt.deposit?.fiscalProfile;
    if (fiscalProfile?.profileName || fiscalProfile?.name) {
        const name = fiscalProfile.profileName || fiscalProfile.name;
        const version = fiscalProfile.profileVersion ?? fiscalProfile.version;
        provenance.push(`Perfil fiscal: ${name}${version ? ` · v${version}` : ""}`);
    }
    const commercialPolicy = receipt.deposit?.commercialPolicy;
    if (isStructuredDeposit && commercialPolicy && !isCommercialDemo && (commercialPolicy.id != null || !receipt.fiscal?.deposit)) {
        provenance.push(`Política comercial: ${commercialPolicy.name}${commercialPolicy.version ? ` · v${commercialPolicy.version}` : ""}`);
    }
    if (audit || (!isSimulation && receipt.receiptSource === "B")) {
        provenance.push("Copia de auditoría B");
        if (audit?.generation) provenance.push(`Generación ${audit.generation}`);
        if (audit?.reconstructed) provenance.push("Reconstrucción histórica a partir de la venta.");
    }
    const presentation = receiptPresentationForRender(receipt, audit);
    if (!isSimulation && presentation) provenance.push(`Plantilla ${presentation.target} · v${presentation.version}`);

    const footer = isCommercialDemo
        ? [
            "Impuestos: no calculados en esta simulación",
            "NO REPRESENTA UNA OPERACIÓN REAL",
            "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
        ]
        : isSimulation
            ? [
                "NO REPRESENTA UNA OPERACIÓN REAL",
                "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
            ]
            : ["CONSERVE ESTE COMPROBANTE", "ES NECESARIO PARA CUALQUIER ACLARACIÓN"];

    const brand = isCommercialDemo
        ? "CASINOWALLET2 · DEMO"
        : isSimulation
            ? "CASINO WALLET 2"
            : depositLayout
                ? depositReceiptIdentity.brand
                : "DIAMANTE CASINO";

    const signature = !isSimulation && hasPayment
        ? (String(receipt.customer || "").trim() || "Firma del cliente")
        : null;

    return {
        brand,
        ...(isSimulation
            ? {
                simulation: true,
                simulationBanner: receipt.simulationBanner || "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
                simulationSubbanner: receipt.simulationSubbanner || "SIMULACIÓN — SIN VALIDEZ FISCAL",
            }
            : {}),
        ...(depositLayout ? { layout: "deposit", operator: [...depositReceiptIdentity.operator], customerLabel: "Cliente:" } : {}),
        ...(!depositLayout && isStructuredDeposit && !isSimulation ? { operator: [...depositReceiptIdentity.operator] } : {}),
        title,
        identity,
        customer: isSimulation ? "" : (receipt.customer || ""),
        cardLabel: depositLayout ? "Número de tarjeta digital" : "Tarjeta RFID",
        card: isSimulation ? null : (receipt.cardUid || (receipt.cardEnding ? `•••• ${String(receipt.cardEnding).slice(-4)}` : null)),
        series: isSimulation ? null : (series ? `SERIE: ${series}` : null),
        status: isSimulation
            ? ""
            : (title !== "Comprobante digital" && ["Registrada", "Completada"].includes(status) ? "" : status),
        amounts: amountRows(receipt, depositLayout),
        ...(presentation?.layout.rows.length ? {
            additionalDetails: presentation.layout.rows.map(({ concept, value }) => [concept, value]),
            additionalAlign: presentation.layout.align,
        } : {}),
        ...(signature ? { signature } : {}),
        footer,
        notice: receipt.notice || "",
        provenance,
    };
}

export function receiptText(receipt, audit) {
    const paper = receiptPaper(receipt, audit);
    const lines = (rows) => rows.map(([label, value]) => `${label}: ${value}`);
    const isDeposit = paper.layout === "deposit";
    const separator = isDeposit ? "<==============================>" : "================================";
    const amountLines = isDeposit
        ? paper.amounts.map(([label, value]) => `${label}.. ${value}`)
        : lines(paper.amounts);
    return [
        paper.brand,
        ...(paper.simulationBanner ? [paper.simulationBanner] : []),
        ...(paper.simulationSubbanner && paper.simulationSubbanner !== paper.simulationBanner ? [paper.simulationSubbanner] : []),
        ...(paper.operator ?? []),
        separator,
        paper.title.toUpperCase(),
        ...lines(paper.identity),
        ...(paper.customer ? [paper.customerLabel ?? "Cliente", paper.customer] : []),
        ...(paper.card ? [paper.cardLabel, paper.card] : []),
        ...(paper.series ? [paper.series] : []),
        ...(paper.status ? [paper.status] : []),
        separator,
        ...amountLines,
        separator,
        ...(paper.additionalDetails?.length ? [
            "Información adicional · texto de plantilla",
            ...lines(paper.additionalDetails),
            separator,
        ] : []),
        ...(paper.signature ? [
            "",
            "--------------------------------",
            paper.signature,
            "",
        ] : []),
        ...paper.footer,
        ...(paper.notice ? [paper.notice] : []),
        ...paper.provenance,
    ].join("\n");
}
