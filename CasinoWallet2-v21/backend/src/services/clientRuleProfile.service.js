import { AsyncLocalStorage } from "node:async_hooks";
import db from "../database/db.js";
import { getOpenBusinessDate } from "../promotions/promotionValidity.service.js";
import {
    subtractBusinessDays,
    daysBetweenBusinessDates,
    businessWeekday,
} from "../utils/businessDate.js";

/* El reintento de un evento conserva su día operativo, incluso de madrugada.
   AsyncLocalStorage evita mezclar este contexto con otra consulta del motor.
   Los límites se vuelven a leer al otorgar; no se congelan contadores de bonos. */
const profileClock = new AsyncLocalStorage();
/* =========================================================
   OBTENER LA JORNADA QUE CORRESPONDE A LA EVALUACIÓN
   Devuelve el día capturado en el contexto del evento; fuera de ese contexto
   consulta el día operativo abierto. Así un reintento no cambia de jornada.
========================================================= */
const getBusinessDate = () => {
    return profileClock.getStore()?.businessDate || getOpenBusinessDate(db);
};
/* =========================================================
   RESOLVER EL INICIO DEL ACUMULADO
   Recibe el periodo anterior en días. Si el motor ya calculó window, usa su
   inicio inclusivo. Sin periodo devuelve null (sin límite inferior de fecha).
========================================================= */
const getDateDaysAgo = (days) => {
    if (profileClock.getStore()?.window) {
        return profileClock.getStore().window.startDate;
    }
    if (days === null || days === undefined) {
        return null;
    }
    return subtractBusinessDays(getBusinessDate(), Number(days));
};
/* =========================================================
   MEDIR ANTIGÜEDAD EN DÍAS OPERATIVOS
   Recibe fecha inicial y fecha final opcional. Devuelve la diferencia de días
   mediante la utilidad común; por defecto termina en la jornada de evaluación.
========================================================= */
const getDaysBetween = (from, to = getBusinessDate()) => {
    return daysBetweenBusinessDates(from, to);
};
/* =========================================================
   CALCULAR EDAD PARA LAS CONDICIONES
   Recibe nacimiento en formato AAAA-MM-DD. Usa el día operativo de evaluación
   y descuenta un año si el cumpleaños todavía no ocurre. Devuelve null cuando
   la fecha no se puede interpretar; no sustituye un dato ausente por edad cero.
========================================================= */
const getAge = (birthDate) => {
    if (!birthDate) {
        return null;
    }
    const today = getBusinessDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(birthDate))) {
        return null;
    }
    const birth = new Date(`${birthDate}T12:00:00Z`);
    if (Number.isNaN(birth.getTime())) {
        return null;
    }
    let age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
    if (today.slice(5) < birthDate.slice(5)) {
        age--;
    }
    return age;
};
/* =========================================================
   LEER EL PERFIL BASE DEL CLIENTE
   Recibe clientId y consulta explícitamente datos personales, categoría y saldos.
   Devuelve la fila o undefined si no existe. Los saldos sólo se consultan aquí.
========================================================= */
const getClient = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            id,
            celular,
            nacimiento,
            genero,
            registro,
            hora,
            category,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(clientId);
};
/* =========================================================
   ACUMULAR DEPÓSITOS Y VENTAS HASTA EL EVENTO
   Recibe clientId y periodo. Consulta efectivo, tarjeta y dólares dentro de
   fechas operativas, estado válido y cortes de fecha/identificador del evento.
   Excluye movimientos posteriores para que la cola no adelante beneficios.
   Devuelve totales, conteos y promedios; no modifica ventas ni carteras.
========================================================= */
const getSalesMetrics = (clientId, periodDays) => {
    const startDate = getDateDaysAgo(periodDays);
    let whereDate = "AND business_date <= @end_date";
    if (startDate) {
        whereDate = `
            AND business_date BETWEEN @start_date AND @end_date
        `;
    }
    const clock = profileClock.getStore() || {};
    // Comparar instantes impide incluir hechos posteriores al evento evaluado.
    whereDate += `
            AND (@event_cutoff IS NULL OR COALESCE(julianday(created_at), 0) <= julianday(@event_cutoff))
            AND (@creation_cutoff IS NULL OR id > @start_id)
  `;
    whereDate += " AND (@sales_cutoff_id IS NULL OR id <= @sales_cutoff_id)";
    // Las cantidades originales de cada forma de pago se acumulan en centavos,
    // evitando falsos negativos al comparar un umbral exacto de depósito.
    const cashCents = "CAST(ROUND(efectivo*100) AS INTEGER)";
    const cardCents = "CAST(ROUND(tarjeta*100) AS INTEGER)";
    const dollarCents = "CAST(ROUND(dolares*100) AS INTEGER)";
    const grossCents = `(${cashCents} + ${cardCents} + ${dollarCents})`;
    return db
        .prepare(
            `
        SELECT
            COALESCE(SUM(${grossCents}), 0) / 100.0 AS total_deposits,
            COUNT(
                CASE
                    WHEN ${grossCents} > 0 THEN 1
                END
            ) AS deposit_count,
            COALESCE(
                AVG(
                    CASE
                        WHEN ${grossCents} > 0 THEN ${grossCents}
                    END
                ),
                0
            ) / 100.0 AS average_deposit,
            COALESCE(SUM(${cashCents}), 0) / 100.0 AS cash_deposits,
            COALESCE(SUM(${cardCents}), 0) / 100.0 AS card_deposits,
            COALESCE(SUM(${dollarCents}), 0) / 100.0 AS dollar_deposits,
            COALESCE(SUM(jackpot), 0) AS jackpot,
            COALESCE(SUM(pago), 0) AS total_withdrawals,
            COALESCE(SUM(efectivo + tarjeta + dolares - pago - jackpot), 0) AS netwin
        FROM
            sales
        WHERE
            client_id = @client_id
            AND status = 'active' ${whereDate}
        `,
        )
        .get({
            client_id: clientId,
            start_date: startDate,
            end_date: getBusinessDate(),
            event_cutoff: clock.cutoff || null,
            sales_cutoff_id: clock.salesCutoff ?? null,
            creation_cutoff: clock.window?.creationCutoff || null,
            start_id: clock.window?.startSalesId || 0,
        });
};
const getLastDeposit = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            business_date,
            fecha_real,
            hora_real,
            ROUND(efectivo + tarjeta + dolares, 2) AS deposit_amount
        FROM
            sales
        WHERE
            client_id = @client_id
            AND status = 'active'
            AND business_date <= @end_date
            AND (efectivo + tarjeta + dolares) > 0
        ORDER BY
            fecha_real DESC,
            hora_real DESC,
            id DESC
        LIMIT
            1
        `,
        )
        .get({
            client_id: clientId,
            end_date: getBusinessDate(),
        });
};
const getGameMetrics = (clientId, periodDays) => {
    const startDate = getDateDaysAgo(periodDays);
    let whereDate = "AND business_date <= @end_date";
    if (startDate) {
        whereDate = `
            AND business_date BETWEEN @start_date AND @end_date
        `;
    }
    const clock = profileClock.getStore() || {};
    // El cierre genera el evento en el mismo COMMIT. En recuperación, una
    // actualización posterior de metadatos puede cambiar updated_at sin
    // cambiar el juego conciliado. Se usa la identidad estable del cierre;
    // updated_at sólo es el respaldo para sesiones históricas sin evento.
    const closureEventKey = "'machine_session_completed:' || machine_sessions.id || ':' || machine_sessions.created_at";
    whereDate += `
            AND (@event_cutoff IS NULL OR julianday(COALESCE(
                (SELECT occurred_at FROM rule_event_outbox WHERE event_key = ${closureEventKey}), updated_at
            )) <= julianday(@event_cutoff))
            AND (@creation_cutoff IS NULL OR EXISTS (SELECT 1 FROM rule_event_outbox AS closed_event WHERE closed_event.event_key = ${closureEventKey} AND closed_event.id > @start_id))
  `;
    whereDate += `
      AND (@event_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM rule_event_outbox AS later_close
          WHERE later_close.event_key = ${closureEventKey}
            AND later_close.id > @event_id
      ))
  `;
    return db
        .prepare(
            `
        SELECT
            COALESCE(SUM(coin_in_amount), 0) AS coin_in,
            COALESCE(SUM(coin_out_amount), 0) AS coin_out,
            COALESCE(SUM(machine_win), 0) AS machine_win,
            COALESCE(SUM(games_played_delta), 0) AS games_played,
            COUNT(*) AS session_count,
            COALESCE(AVG(coin_in_amount), 0) AS average_coin_in,
            COUNT(DISTINCT machine_id) AS machine_count
        FROM
            machine_sessions
        WHERE
            client_id = @client_id
            AND status = 'completed' ${whereDate}
        `,
        )
        .get({
            client_id: clientId,
            start_date: startDate,
            end_date: getBusinessDate(),
            event_cutoff: clock.cutoff || null,
            event_id: clock.eventId || null,
            creation_cutoff: clock.window?.creationCutoff || null,
            start_id: clock.window?.startEventId || 0,
        });
};
const getLastGame = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            machine_id,
            business_date,
            started_date,
            started_time
        FROM
            machine_sessions
        WHERE
            client_id = @client_id
            AND status != 'cancelled'
            AND business_date <= @end_date
        ORDER BY
            business_date DESC,
            started_date DESC,
            started_time DESC,
            id DESC
        LIMIT
            1
        `,
        )
        .get({
            client_id: clientId,
            end_date: getBusinessDate(),
        });
};
const getPromotionMetrics = (clientId, periodDays) => {
    const startDate = getDateDaysAgo(periodDays);
    let whereDate = "AND created_date <= @end_date";
    if (startDate) {
        whereDate = `
            AND created_date BETWEEN @start_date AND @end_date
        `;
    }
    const clock = profileClock.getStore() || {};
    // Comparar instantes impide incluir hechos posteriores al evento evaluado.
    whereDate += `
            AND (@event_cutoff IS NULL OR COALESCE(julianday(created_at), 0) <= julianday(@event_cutoff))
            AND (@creation_cutoff IS NULL OR id > @start_id)
  `;
    return db
        .prepare(
            `
        SELECT
            COUNT(*) AS promotion_count,
            COUNT(
                CASE
                    WHEN status = 'available' THEN 1
                END
            ) AS promotion_available_count,
            COUNT(
                CASE
                    WHEN status = 'active' THEN 1
                END
            ) AS promotion_active_count,
            COUNT(
                CASE
                    WHEN status = 'completed' THEN 1
                END
            ) AS promotion_completed_count,
            COUNT(
                CASE
                    WHEN status = 'expired' THEN 1
                END
            ) AS promotion_expired_count,
            COUNT(
                CASE
                    WHEN status = 'cancelled' THEN 1
                END
            ) AS promotion_canceled_count,
            COALESCE(SUM(granted_amount), 0) AS promotion_granted_amount,
            COALESCE(SUM(remaining_amount), 0) AS promotion_remaining_amount,
            COALESCE(SUM(wagered_amount), 0) AS promotion_wagered_amount,
            COALESCE(SUM(withdrawable_amount), 0) AS promotion_withdrawable_amount
        FROM
            client_promotions
        WHERE
            client_id = @client_id ${whereDate}
        `,
        )
        .get({
            client_id: clientId,
            start_date: startDate,
            end_date: getBusinessDate(),
            event_cutoff: clock.cutoff || null,
            creation_cutoff: clock.window?.creationCutoff || null,
            start_id: clock.window?.startAssignmentId || 0,
        });
};
/* =========================================================
   PREMIOS PROMOCIONALES PARA REGLAS

   Suma premios generados por el principal y por ganancias
   bloqueadas reutilizadas. Mantiene el desglose; no suma cargas,
   devoluciones ni liberaciones, que no son nuevos premios.
   Respeta cliente, día operativo y exclusión de canceladas.
========================================================= */
const getPromotionWinnings = (clientId, periodDays) => {
    const startDate = getDateDaysAgo(periodDays);
    let whereDate = "AND machine_sessions.business_date <= @end_date";
    if (startDate) {
        whereDate = `
            AND machine_sessions.business_date BETWEEN @start_date AND @end_date
        `;
    }
    const clock = profileClock.getStore() || {};
    // Comparar instantes impide incluir hechos posteriores al evento evaluado.
    whereDate += `
            AND (@event_cutoff IS NULL OR julianday(machine_sessions.updated_at) <= julianday(@event_cutoff))
            AND (@creation_cutoff IS NULL OR EXISTS (SELECT 1 FROM rule_event_outbox AS closed_event WHERE closed_event.subject_type = 'machine_session' AND closed_event.subject_id = machine_sessions.id AND closed_event.event_name = 'machine_session_completed' AND closed_event.id > @start_id))
  `;
    whereDate += `
      AND (@event_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM rule_event_outbox AS later_close
          WHERE later_close.subject_type = 'machine_session'
            AND later_close.subject_id = machine_sessions.id
            AND later_close.event_name = 'machine_session_completed'
            AND later_close.id > @event_id
      ))
  `;
    return db
        .prepare(
            `
        SELECT
            COALESCE(
                SUM(
                    COALESCE(machine_sessions.promotion_winnings, 0) + COALESCE(machine_sessions.promotion_locked_winnings, 0)
                ),
                0
            ) AS promotion_winnings,
            COALESCE(SUM(machine_sessions.promotion_winnings), 0) AS promotion_principal_winnings,
            COALESCE(SUM(machine_sessions.promotion_locked_winnings), 0) AS promotion_locked_winnings
        FROM
            machine_sessions
        WHERE
            machine_sessions.client_id = @client_id
            AND machine_sessions.status = 'completed' ${whereDate}
        `,
        )
        .get({
            client_id: clientId,
            start_date: startDate,
            end_date: getBusinessDate(),
            event_cutoff: clock.cutoff || null,
            event_id: clock.eventId || null,
            creation_cutoff: clock.window?.creationCutoff || null,
            start_id: clock.window?.startEventId || 0,
        });
};
const getLastPromotion = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            client_promotions.id,
            client_promotions.promotion_id,
            client_promotions.status,
            client_promotions.assignment_type,
            client_promotions.granted_amount,
            client_promotions.created_date,
            client_promotions.created_time,
            promotions.name AS promotion_name
        FROM
            client_promotions
            INNER JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            client_promotions.client_id = ?
        ORDER BY
            client_promotions.created_date DESC,
            client_promotions.created_time DESC,
            client_promotions.id DESC
        LIMIT
            1
        `,
        )
        .get(clientId);
};
const buildClientRuleProfile = ({
    clientId,
    periodDays = null,
    context = {},
}) => {
    const client = getClient(clientId);
    if (!client) {
        return null;
    }
    const sales = getSalesMetrics(clientId, periodDays);
    const lastDeposit = getLastDeposit(clientId);
    const game = getGameMetrics(clientId, periodDays);
    const lastGame = getLastGame(clientId);
    const promotions = getPromotionMetrics(clientId, periodDays);
    const promotionWinnings = getPromotionWinnings(clientId, periodDays);
    const lastPromotion = getLastPromotion(clientId);
    const promotionUsageRate =
        promotions.promotion_count > 0
            ? (promotions.promotion_completed_count /
                  promotions.promotion_count) *
              100
            : 0;
    const clock = profileClock.getStore() || {};
    const currentSession = context.machine_session_id
        ? db
              .prepare(
                  `
        SELECT
            coin_in_amount,
            coin_out_amount,
            machine_win
        FROM
            machine_sessions
        WHERE
            id = ?
            AND client_id = ?
            AND status = 'completed'
        `,
              )
              .get(context.machine_session_id, clientId)
        : null;
    const eventDate = clock.cutoff ? new Date(clock.cutoff) : null;
    const eventTime =
        eventDate && Number.isFinite(eventDate.getTime())
            ? eventDate.toLocaleTimeString("en-GB", {
                  timeZone: "America/Mexico_City",
                  hour12: false,
              })
            : context.deposit_time || null;
    const campaignCount = clock.campaignId
        ? db
              .prepare(
                  `
        SELECT
            COUNT(*) AS count
        FROM
            client_promotions
        WHERE
            client_id = ?
            AND promotion_id = ?
            AND created_date <= ?
            AND (
                ? IS NULL
                OR created_date >= ?
            )
            AND (
                ? IS NULL
                OR julianday(created_at) >= julianday(?)
            )
            AND (
                ? IS NULL
                OR julianday(created_at) <= julianday(?)
            )
        `,
              )
              .get(
                  clientId,
                  clock.campaignId,
                  getBusinessDate(),
                  clock.window?.startDate || null,
                  clock.window?.startDate || null,
                  clock.window?.creationCutoff || null,
                  clock.window?.creationCutoff || null,
                  clock.cutoff || null,
                  clock.cutoff || null,
              ).count
        : null;
    const profile = {
        event_weekday: businessWeekday(getBusinessDate()),
        event_time: eventTime,
        session_coin_in: currentSession?.coin_in_amount ?? null,
        session_coin_out: currentSession?.coin_out_amount ?? null,
        session_machine_win: currentSession?.machine_win ?? null,
        campaign_promotion_count: campaignCount,
        client_id: client.id,
        phone: client.celular,
        birth_date: client.nacimiento,
        age: getAge(client.nacimiento),
        gender: client.genero,
        registration_date: client.registro,
        registration_time: client.hora,
        registration_days: getDaysBetween(client.registro),
        current_category: client.category,
        balance: client.balance,
        promotion_balance: client.promotion_balance,
        promotion_withdrawable_balance: client.promotion_withdrawable_balance,
        courtesy_balance: client.courtesy_balance,
        deposit_amount: context.deposit_amount ?? null,
        total_deposits: sales.total_deposits,
        deposit_count: sales.deposit_count,
        average_deposit: sales.average_deposit,
        cash_deposits: sales.cash_deposits,
        card_deposits: sales.card_deposits,
        dollar_deposits: sales.dollar_deposits,
        deposit_time: context.deposit_time ?? null,
        deposit_weekday: context.deposit_weekday ?? null,
        last_deposit_date: lastDeposit?.business_date ?? null,
        last_deposit_days: lastDeposit
            ? getDaysBetween(lastDeposit.business_date)
            : null,
        coin_in: game.coin_in,
        coin_out: game.coin_out,
        machine_win: game.machine_win,
        games_played: game.games_played,
        session_count: game.session_count,
        average_coin_in: game.average_coin_in,
        last_game_date: lastGame?.business_date ?? null,
        last_game_days: lastGame
            ? getDaysBetween(lastGame.business_date)
            : null,
        machine_id: context.machine_id ?? lastGame?.machine_id ?? null,
        machine_count: game.machine_count,
        netwin: sales.netwin,
        jackpot: sales.jackpot,
        total_withdrawals: sales.total_withdrawals,
        promotion_count: promotions.promotion_count,
        promotion_available_count: promotions.promotion_available_count,
        promotion_active_count: promotions.promotion_active_count,
        promotion_completed_count: promotions.promotion_completed_count,
        promotion_expired_count: promotions.promotion_expired_count,
        promotion_canceled_count: promotions.promotion_canceled_count,
        promotion_granted_amount: promotions.promotion_granted_amount,
        promotion_remaining_amount: promotions.promotion_remaining_amount,
        promotion_wagered_amount: promotions.promotion_wagered_amount,
        promotion_withdrawable_amount: promotions.promotion_withdrawable_amount,
        promotion_winnings: promotionWinnings.promotion_winnings,
        promotion_principal_winnings:
            promotionWinnings.promotion_principal_winnings,
        promotion_locked_winnings: promotionWinnings.promotion_locked_winnings,
        promotion_usage_rate: promotionUsageRate,
        last_promotion_date: lastPromotion?.created_date ?? null,
        last_promotion_days: lastPromotion
            ? getDaysBetween(lastPromotion.created_date)
            : null,
        promotion_id:
            context.promotion_id ?? lastPromotion?.promotion_id ?? null,
        promotion_name:
            context.promotion_name ?? lastPromotion?.promotion_name ?? null,
        promotion_amount:
            context.promotion_amount ?? lastPromotion?.granted_amount ?? null,
        promotion_status:
            context.promotion_status ?? lastPromotion?.status ?? null,
        promotion_assignment_type:
            context.promotion_assignment_type ??
            lastPromotion?.assignment_type ??
            null,
    };
    return profile;
};
/* Parámetros: cliente, periodo, contexto del evento y su día operativo verificado.
   No sustituye condiciones ni operadores. Devuelve el perfil que ya usa el motor. */
const getClientRuleProfile = ({
    businessDate = null,
    window = null,
    cutoff = null,
    campaignId = null,
    eventId = null,
    ...options
}) => {
    if (businessDate !== null) {
        daysBetweenBusinessDates(businessDate, businessDate);
    }
    return profileClock.run(
        {
            businessDate,
            window,
            cutoff,
            campaignId,
            eventId,
            salesCutoff: options.context?.sales_cutoff_id,
        },
        () => {
            return buildClientRuleProfile(options);
        },
    );
};
export default {
    getClientRuleProfile,
};
