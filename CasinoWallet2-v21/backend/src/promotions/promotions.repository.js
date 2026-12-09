import {
    campaignHasStarted,
    getCampaignState,
} from "./promotionCampaign.service.js";
import db from "../database/db.js";
import { getPromotionClock } from "./promotionValidity.service.js";

/* =========================================================
   CREATE PROMOTION
========================================================= */

const create = ({
    created_by = null,
    name,
    description = null,
    amount,
    status,
    valid_from_date,
    valid_until_date,
    valid_from_time = null,
    valid_until_time = null,
    auto_activate = 0,
    delivery_mode = "operator",
    forfeit_winnings_on_expiration = 1,
    reuse_locked_winnings = 1,
}) => {
    const { businessDate: date, time } = getPromotionClock(db);
    const result = db
        .prepare(
            `
        INSERT INTO
            promotions (
                created_by,
                created_at,
                name,
                description,
                amount,
                status,
                valid_from_date,
                valid_until_date,
                valid_from_time,
                valid_until_time,
                auto_activate,
                delivery_mode,
                forfeit_winnings_on_expiration,
                reuse_locked_winnings,
                created_date,
                created_time,
                updated_date,
                updated_time
            )
        VALUES
            (
                @created_by,
                @created_at,
                @name,
                @description,
                @amount,
                @status,
                @valid_from_date,
                @valid_until_date,
                @valid_from_time,
                @valid_until_time,
                @auto_activate,
                @delivery_mode,
                @forfeit_winnings_on_expiration,
                @reuse_locked_winnings,
                @created_date,
                @created_time,
                @updated_date,
                @updated_time
            )
        `,
        )
        .run({
            created_by,
            created_at: new Date().toISOString(),
            name,
            description,
            amount,
            status,
            valid_from_date,
            valid_until_date,
            valid_from_time,
            valid_until_time,
            auto_activate,
            delivery_mode,
            forfeit_winnings_on_expiration,
            reuse_locked_winnings: 1,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
        });
    return findById(Number(result.lastInsertRowid));
};

/* =========================================================
   FIND BY ID
========================================================= */

const findById = (id) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
        )
        .get(id);
};

/* =========================================================
   FIND ALL
========================================================= */

const findAll = (startDate, endDate, database = db) => {
    return database
        .prepare(
            `
        SELECT
            promotions.*,
            users.username AS creator_name,
            (SELECT MIN(c.id) FROM marketing_campaign_promotions cp JOIN marketing_campaigns c ON c.id=cp.campaign_id
              WHERE cp.promotion_id=promotions.id AND c.promotion_delivery_mode IS NOT NULL) AS managed_campaign_id
        FROM
            promotions
            LEFT JOIN users ON users.id = promotions.created_by
        WHERE
            promotions.created_date BETWEEN ? AND ?
        ORDER BY
            promotions.created_date DESC,
            promotions.created_time DESC
        `,
        )
        .all(startDate, endDate);
};

/* =========================================================
   FIND ACTIVE CAMPAIGNS

   Solo indica que la definición está habilitada.
   Las reglas de fecha/hora/categoría se evalúan
   posteriormente en el service.
========================================================= */

const findActive = () => {
    const { businessDate, time } = getPromotionClock(db);
    const campaigns = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotions
        WHERE
            status = 'active'
            AND valid_from_date <= ?
            AND valid_until_date >= ?
        ORDER BY
            id ASC
        `,
        )
        .all(businessDate, businessDate);
    return campaigns.filter((promotion) => {
        return (
            campaignHasStarted(promotion) &&
            !getCampaignState(promotion).expired
        );
    });
};

/* =========================================================
   FIND AUTO-ASSIGN
========================================================= */

/* =========================================================
   UPDATE STATUS
========================================================= */

const updateStatus = ({ id, status }) => {
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE promotions
        SET
            status = @status,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            status,
            updated_date: date,
            updated_time: time,
        });
};
export default {
    create,
    findById,
    findAll,
    findActive,
    updateStatus,
};
