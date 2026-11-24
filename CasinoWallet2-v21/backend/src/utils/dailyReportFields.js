export const dailyReportWalletSections = [
    ["balance", "Balance"],
    ["promotion", "Promoción"],
    ["promotion_locked", "Ganancias promocionales bloqueadas"],
    ["promotion_withdrawable", "Promoción retirable"],
    ["courtesy", "Cortesía"],
].map(([key, title]) => ({
    key,
    title,
    fields: [`${key}_coin_in_amount`, `${key}_machine_win`, `${key}_winnings`],
}));

export const dailyReportSections = [
    { key: "day", title: "Día operativo", fields: ["business_date"] },
    {
        key: "income",
        title: "Caja · ingresos",
        fields: ["fondo", "efectivo", "tarjeta", "dolares", "totalVentas", "reposicion_tarjeta"],
    },
    {
        key: "deposit",
        title: "Depósitos y abonos a tarjeta",
        fields: [
            "deposit_gross_amount", "deposit_base_amount", "deposit_component_amount",
            "deposit_reserve_amount", "deposit_custody_amount", "deposit_withdrawable_amount",
            "deposit_play_only_amount", "deposit_credited_amount",
        ],
    },
    {
        key: "payout",
        title: "Caja · pagos y cierre",
        fields: ["pago", "pago_balance", "pago_promotion_withdrawable", "pago_courtesy", "jackpot", "netwin", "enCaja"],
    },
    {
        key: "benefits",
        title: "Promociones y cortesías",
        fields: ["granted_amount", "promocion", "cortesia", "promotion_cancelled_amount", "promotion_expired_amount"],
    },
    {
        key: "games",
        title: "Juego total",
        fields: ["coin_in_amount", "coin_out_amount", "machine_win"],
    },
    ...dailyReportWalletSections,
];

export const dailyReportTitles = {
    fondo: "Fondo de caja",
    efectivo: "Ventas en efectivo",
    tarjeta: "Ventas con tarjeta",
    dolares: "Ventas en dólares",
    totalVentas: "Total de ventas",
    reposicion_tarjeta: "Reposición de tarjeta",
    deposit_gross_amount: "Depósitos brutos con desglose",
    deposit_base_amount: "Base del depósito",
    deposit_component_amount: "Componente del 25%",
    deposit_reserve_amount: "Reserva del depósito",
    deposit_custody_amount: "Depósito en custodia (informativo)",
    deposit_withdrawable_amount: "Abono retirable",
    deposit_play_only_amount: "Crédito para juego (no retirable)",
    deposit_credited_amount: "Abono total en tarjeta",
    pago: "Pagos totales",
    pago_balance: "Pago de balance",
    pago_promotion_withdrawable: "Pago de promoción retirable",
    pago_courtesy: "Pago de cortesía",
    jackpot: "Jackpot pagado",
    netwin: "Resultado neto de caja",
    enCaja: "Importe en caja",
    granted_amount: "Importe promocional activado",
    promocion: "Promoción registrada en caja",
    cortesia: "Cortesía otorgada",
    promotion_cancelled_amount: "Capital promocional cancelado",
    promotion_expired_amount: "Capital promocional vencido",
    coin_in_amount: "Total apostado · Coin in",
    coin_out_amount: "Premios del juego · Coin out",
    machine_win: "Resultado neto de la máquina",
    promotion_machine_win: "Promoción consumida · capital",
};
