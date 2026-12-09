export function machineAlertEvidence(database) {
    return database.prepare(`
        SELECT m.id AS machine_id, COALESCE(m.name, m.machine_code) AS machine_name,
            NULLIF(TRIM(m.zone), '') AS zone, m.status, m.sas_online, m.sas_address, m.door_open,
            g.authorization_status, g.connection_status, g.last_seen_at, g.heartbeat_interval,
            t.payload_json, t.received_at, p.report_json AS provisioning_report, p.reported_at,
            (SELECT COUNT(*) FROM machine_sessions s WHERE s.machine_id=m.id AND s.status='active') AS active_sessions,
            (SELECT s.updated_at FROM machine_sessions s WHERE s.machine_id=m.id AND s.status<>'active' ORDER BY s.id DESC LIMIT 1) AS last_closed_session_at,
            EXISTS(SELECT 1 FROM machine_fund_loads f WHERE f.machine_id=m.id AND f.status IN ('pending','processing')) AS pending_load,
            EXISTS(SELECT 1 FROM machine_resolution_holds h WHERE h.machine_id=m.id AND h.status='held') AS held_resolution
        FROM machines m
        LEFT JOIN gateways g ON g.id=m.gateway_id
        LEFT JOIN machine_telemetry t ON t.machine_id=m.id
        LEFT JOIN gateway_provisioning p ON p.gateway_id=g.id
        ORDER BY m.id
    `).all();
}

export function recoveryAlertEvidence(database) {
    return database.prepare(`
        SELECT 'RECOVERY_REVIEW:' || r.id AS condition_key, 'RECOVERY_REVIEW' AS code,
            r.machine_id, COALESCE(m.name,m.machine_code) AS machine_name, NULLIF(TRIM(m.zone),'') AS zone,
            r.session_id, r.status AS record_status, r.status='needs_review' AS active
        FROM financial_recoveries r JOIN machines m ON m.id=r.machine_id
        WHERE r.status='needs_review' OR EXISTS(SELECT 1 FROM room_alerts a
            WHERE a.condition_key='RECOVERY_REVIEW:' || r.id AND a.status IN ('open','attended'))
        UNION ALL
        SELECT 'SECOND_REVIEW_REQUIRED:' || r.id, 'SECOND_REVIEW_REQUIRED', r.machine_id,
            COALESCE(m.name,m.machine_code), NULLIF(TRIM(m.zone),''), r.session_id, r.status,
            r.status='pending_second_review'
        FROM exceptional_aft_reviews r JOIN machines m ON m.id=r.machine_id
        WHERE r.status='pending_second_review' OR EXISTS(SELECT 1 FROM room_alerts a
            WHERE a.condition_key='SECOND_REVIEW_REQUIRED:' || r.id AND a.status IN ('open','attended'))
        UNION ALL
        SELECT 'SETTLEMENT_REVIEW_REQUIRED:' || r.id, 'SETTLEMENT_REVIEW_REQUIRED', r.machine_id,
            COALESCE(m.name,m.machine_code), NULLIF(TRIM(m.zone),''), r.session_id, r.status,
            r.status='needs_review'
        FROM session_resolutions r JOIN machines m ON m.id=r.machine_id
        WHERE r.status='needs_review' OR EXISTS(SELECT 1 FROM room_alerts a
            WHERE a.condition_key='SETTLEMENT_REVIEW_REQUIRED:' || r.id AND a.status IN ('open','attended'))
        UNION ALL
        SELECT 'RETAINED_CREDIT_HOLD:' || h.machine_id, 'RETAINED_CREDIT_HOLD', h.machine_id,
            COALESCE(m.name,m.machine_code), NULLIF(TRIM(m.zone),''), h.session_id, r.status,
            h.status='held' AND r.status='settled_retained'
        FROM machine_resolution_holds h JOIN machines m ON m.id=h.machine_id
        JOIN session_resolutions r ON r.id=h.resolution_id
        WHERE (h.status='held' AND r.status='settled_retained') OR EXISTS(SELECT 1 FROM room_alerts a
            WHERE a.condition_key='RETAINED_CREDIT_HOLD:' || h.machine_id AND a.status IN ('open','attended'))
    `).all();
}

export function cardRegistryEvidence(database) {
    return database.prepare(`
        SELECT (SELECT COUNT(*) FROM (
            SELECT UPPER(TRIM(card_uid)) FROM clients
            WHERE card_uid IS NOT NULL AND TRIM(card_uid) <> ''
            GROUP BY UPPER(TRIM(card_uid)) HAVING COUNT(*) > 1
        )) AS duplicateGroups,
        (SELECT COUNT(*) FROM client_card_security s JOIN clients c ON c.id=s.client_id
            WHERE UPPER(TRIM(s.card_uid)) <> COALESCE(UPPER(TRIM(c.card_uid)), '')) AS inconsistentCards
    `).get();
}

export function promotionReservationEvidence(database) {
    return database.prepare(`
        SELECT COUNT(*) AS pendingClaims, COALESCE(SUM(CAST(ROUND(c.amount*100) AS INTEGER)),0) AS reservedCents
        FROM rule_grant_claims c JOIN promotion_campaign_expirations e ON e.promotion_id=c.promotion_id
        WHERE c.status='pending'
    `).get();
}

export function raffleConflictEvidence(database) {
    return database.prepare(`
        WITH issued AS (
            SELECT t.campaign_id,t.client_id,COUNT(*) AS folios
            FROM campaign_raffle_folios f JOIN campaign_raffle_tickets t ON t.id=f.ticket_id
            WHERE f.voided_at IS NULL GROUP BY t.campaign_id,t.client_id
        ), accumulated AS (
            SELECT campaign_id,client_id,SUM(amount_cents) AS amount
            FROM campaign_raffle_events WHERE reversed_at IS NULL GROUP BY campaign_id,client_id
        ), discrepancies AS (
            SELECT i.folios - MIN(COALESCE(a.amount,0)/r.threshold_cents,
                COALESCE(r.max_folios,COALESCE(a.amount,0)/r.threshold_cents)) AS excess
            FROM issued i JOIN campaign_raffles r ON r.campaign_id=i.campaign_id
            LEFT JOIN accumulated a ON a.campaign_id=i.campaign_id AND a.client_id=i.client_id
        )
        SELECT COUNT(*) AS affectedGroups,COALESCE(SUM(excess),0) AS excessFolios FROM discrepancies WHERE excess>0
    `).get();
}

export function auditPublicationEvidence(database) {
    return database.prepare(`SELECT
        (SELECT MAX(published_at) FROM audit_publication_queue WHERE published_at IS NOT NULL) AS lastPublishedAt,
        (SELECT MIN(created_at) FROM audit_publication_queue WHERE published_at IS NULL) AS pendingSince`).get();
}

export function currentRoomAlerts(database) {
    return database.prepare(`SELECT * FROM room_alerts WHERE kind='condition' AND status IN ('open','attended')`).all();
}

export function recentSecurityAlertEvidence(database, cutoff, at) {
    // Consultar exclusivamente el tipo y fecha del evento, nunca detail_json,
    // identidad del cliente, operador, credenciales o datos de terminal.
    return database.prepare(`SELECT e.id,e.event_type,e.created_at,m.id AS machine_id,
        COALESCE(m.name,m.machine_code) AS machine_name,NULLIF(TRIM(m.zone),'') AS zone
        FROM security_events e LEFT JOIN machines m ON m.id=e.machine_id
        WHERE e.event_type IN ('rfid_simultaneous_presentation','web_session_conflict','web_session_transfer_denied','terminal_access_denied')
        AND e.created_at>=? AND e.created_at<=? AND NOT EXISTS(SELECT 1 FROM room_alerts a
            WHERE a.condition_key='SECURITY_EVENT:' || e.id AND a.kind='event' AND a.status IN ('open','attended'))
        ORDER BY e.id LIMIT 500`).all(cutoff,at);
}

export function recordRoomAlertEvent(database, alertId, type, at, details, actorId = null, note = null) {
    database.prepare(`INSERT INTO room_alert_events (alert_id,event_type,actor_user_id,created_at,details_json,note)
        VALUES (?,?,?,?,?,?)`).run(alertId,type,actorId,at,details,note);
}

export function insertRoomAlert(database, alert, at, details) {
    const result = database.prepare(`INSERT INTO room_alerts
        (condition_key,kind,machine_id,machine_name,zone,code,severity,message,status,first_detected_at,last_detected_at,details_json)
        VALUES (@conditionKey,@kind,@machineId,@machineName,@zone,@code,@severity,@message,'open',@at,@at,@details)`)
        .run({ conditionKey: alert.conditionKey, kind: alert.kind ?? "condition", machineId: alert.machineId, machineName: alert.machineName,
            zone: alert.zone, code: alert.code, severity: alert.severity, message: alert.message, at, details });
    recordRoomAlertEvent(database, result.lastInsertRowid, "detected", at, details);
}

export function refreshRoomAlert(database, id, alert, at, details) {
    database.prepare(`UPDATE room_alerts SET machine_name=?,zone=?,severity=?,message=?,last_detected_at=?,details_json=?
        WHERE id=? AND status IN ('open','attended')`).run(alert.machineName,alert.zone,alert.severity,alert.message,at,details,id);
}

export function resolveRoomAlert(database, id, at, details) {
    database.prepare(`UPDATE room_alerts SET status='resolved',resolved_at=? WHERE id=? AND status IN ('open','attended')`)
        .run(at,id);
    recordRoomAlertEvent(database,id,"resolved",at,details);
}

export function findRoomAlert(database, id) {
    return database.prepare(`SELECT * FROM room_alerts WHERE id=?`).get(id);
}

export function attendRoomAlertRecord(database, row, actor, note, at) {
    database.prepare(`UPDATE room_alerts SET status='attended',attended_by_user_id=?,attended_by=?,attended_at=?,note=?
        WHERE id=? AND status='open'`).run(actor.id,actor.username,at,note,row.id);
    recordRoomAlertEvent(database,row.id,"attended",at,row.details_json,actor.id,note);
    return findRoomAlert(database,row.id);
}

export function listRoomAlertRecords(database, filters, audit) {
    const conditions = [], values = [];
    for (const [column, value] of Object.entries(filters.where)) {
        conditions.push(`${column}=?`);
        values.push(value);
    }
    const where = conditions.length ? ` AND ${conditions.join(' AND ')}` : "";
    const columns = `id,machine_id,machine_name,zone,code,severity,message,status,first_detected_at,last_detected_at,
        details_json,${audit ? "NULL AS attended_by, NULL AS note" : "attended_by,note"},attended_at,resolved_at`;
    const alerts = database.prepare(`SELECT ${columns} FROM room_alerts
        WHERE status IN ('open','attended') AND NOT (kind='event' AND status='attended')${where}
        ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
            CASE status WHEN 'open' THEN 1 ELSE 2 END,first_detected_at,id`).all(...values);
    const history = database.prepare(`SELECT ${columns}
        FROM room_alerts WHERE (status='resolved' OR (kind='event' AND status='attended'))${where}
        ORDER BY COALESCE(resolved_at,attended_at) DESC,id DESC LIMIT ?`).all(...values,filters.historyLimit);
    return { alerts, history };
}

export function recordAlertScan(database, at) {
    database.prepare(`INSERT INTO room_alert_scan_state(singleton,scanned_at) VALUES(1,?)
        ON CONFLICT(singleton) DO UPDATE SET scanned_at=excluded.scanned_at
        WHERE excluded.scanned_at>=room_alert_scan_state.scanned_at`).run(at);
}

export function lastAlertScan(database) {
    return database.prepare("SELECT scanned_at FROM room_alert_scan_state WHERE singleton=1").pluck().get() ?? null;
}
