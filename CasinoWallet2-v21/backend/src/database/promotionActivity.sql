-- Movimientos reconocidos por día operativo, separados del saldo actual.
-- Se generan en la MISMA transacción que modifica la asignación o reserva.
-- Un reintento sin cambio de contador no crea un nuevo movimiento.
-- Las diferencias se calculan entre centavos enteros, nunca sumando floats.
CREATE TABLE promotion_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT UNIQUE,
    promotion_id INTEGER NOT NULL REFERENCES promotions (id),
    client_id INTEGER NOT NULL REFERENCES clients (id),
    client_promotion_id INTEGER REFERENCES client_promotions (id),
    rule_id INTEGER REFERENCES rules (id),
    claim_id INTEGER REFERENCES rule_grant_claims (id),
    business_date TEXT NOT NULL,
    activity_type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    before_cents INTEGER,
    after_cents INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_promotion_activity_day ON promotion_activity (business_date, promotion_id, activity_type);

CREATE INDEX idx_promotion_activity_assignment ON promotion_activity (client_promotion_id, id);

-- Reservar, asignar y activar son etapas de un mismo beneficio: NO se suman.
CREATE TRIGGER promotion_activity_reserved AFTER INSERT ON rule_grant_claims BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        rule_id,
        claim_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'CLAIM:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.rule_id,
        NEW.id,
        NEW.business_date,
        'reserved',
        CAST(ROUND(NEW.amount * 100) AS INTEGER)
    );

END;

CREATE TRIGGER promotion_activity_assigned AFTER INSERT ON client_promotions BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'ASSIGN:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.assigned_date,
        'assigned',
        CAST(ROUND(NEW.granted_amount * 100) AS INTEGER)
    );

END;

CREATE TRIGGER promotion_activity_activated AFTER
UPDATE OF activated_date ON client_promotions WHEN OLD.activated_date IS NULL
AND NEW.activated_date IS NOT NULL BEGIN
INSERT OR IGNORE INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'ACTIVATE:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.activated_date,
        'activated',
        CAST(ROUND(NEW.granted_amount * 100) AS INTEGER)
    );

END;

-- wagered_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_wagered AFTER
UPDATE OF wagered_amount ON client_promotions WHEN CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER) != CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'wagered',
        CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER) - CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER)
    );

END;

-- replayed_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_replayed AFTER
UPDATE OF replayed_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'replayed',
        CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER)
    );

END;

-- gross_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_won AFTER
UPDATE OF gross_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'won',
        CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER)
    );

END;

-- released_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_released AFTER
UPDATE OF released_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'released',
        CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER)
    );

END;

-- expired_remaining_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_capital_expired AFTER
UPDATE OF expired_remaining_amount ON client_promotions WHEN CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER) != CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'capital_expired',
        CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER) - CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER)
    );

END;

-- expired_withdrawable_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_withdrawable_expired AFTER
UPDATE OF expired_withdrawable_amount ON client_promotions WHEN CAST(
    ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
) != CAST(
    ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'withdrawable_expired',
        CAST(
            ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
        ) - CAST(
            ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
        ),
        CAST(
            ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
        ),
        CAST(
            ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
        )
    );

END;

-- forfeited_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_winnings_forfeited AFTER
UPDATE OF forfeited_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'winnings_forfeited',
        CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER)
    );

END;

-- Cancelación administrativa: conserva el principal que se retiró,
-- aunque la asignación todavía no hubiera sido activada.
CREATE TRIGGER promotion_activity_cancelled AFTER
UPDATE OF status ON client_promotions WHEN NEW.status = 'cancelled'
AND OLD.status != 'cancelled' BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'CANCEL:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'cancelled',
        CAST(ROUND(OLD.remaining_amount * 100) AS INTEGER)
    );

END;
