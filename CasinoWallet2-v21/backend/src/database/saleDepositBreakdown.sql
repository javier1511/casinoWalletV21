CREATE TABLE IF NOT EXISTS sale_deposit_breakdown (
    sale_id INTEGER PRIMARY KEY REFERENCES sales (id) ON DELETE RESTRICT,
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    base_cents INTEGER NOT NULL CHECK (base_cents BETWEEN 0 AND gross_cents),
    reserve_cents INTEGER NOT NULL CHECK (reserve_cents BETWEEN 0 AND base_cents),
    custody_cents INTEGER NOT NULL CHECK (custody_cents = base_cents - reserve_cents),
    credited_cents INTEGER CHECK (credited_cents = gross_cents - reserve_cents),
    play_only_cents INTEGER CHECK (
        play_only_cents IS NULL OR (
            credited_cents IS NOT NULL AND play_only_cents = gross_cents - base_cents
        )
    )
) STRICT;
