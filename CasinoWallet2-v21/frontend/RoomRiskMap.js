import { createFrameResize } from "./FrameResize.js";

const FULL_TURN = Math.PI * 2;
const OUTER_RADIUS = 355;
const INNER_RADIUS = 96;
const TILT = 0.57;
const collator = new Intl.Collator("es", { numeric: true });

const tones = {
    available: { label: "Disponible", height: 27, front: "#36bf56", side: "#16883a", top: "#84e88a" },
    occupied: { label: "Ocupada", height: 27, front: "#238bda", side: "#0756ad", top: "#65caf8" },
    offline: { label: "Sin conexión", height: 24, front: "#a0aab6", side: "#707d8e", top: "#d5dce3" },
    maintenance: { label: "Fuera de servicio", height: 24, front: "#828e9f", side: "#596579", top: "#b5c1d0" },
    medium: { label: "Advertencia", height: 51, front: "#ebba27", side: "#bd850c", top: "#ffe486" },
    high: { label: "Alta", height: 77, front: "#f09423", side: "#bc580c", top: "#ffd184" },
    critical: { label: "Crítica", height: 116, front: "#f12c26", side: "#b90e15", top: "#ff8076" },
};

export function riskTone(machine) {
    if (machine.severity === "critical" || machine.state === "critical") return tones.critical;
    if (machine.severity === "high") return tones.high;
    if (machine.severity === "medium" || machine.state === "attention") return tones.medium;
    return tones[machine.state] || tones.offline;
}

export function machineHasAlert(machine) {
    return Number(machine.alertCount) > 0 || ["critical", "high", "medium", "info"].includes(machine.severity) ||
        ["attention", "critical"].includes(machine.state);
}

const zoneName = machine => String(machine.zone ?? "").trim() || "Sin zona";
const keyOf = id => id == null ? null : String(id);
const allZones = zone => zone == null || zone === "" || zone === "all";
const angleDegrees = angle => ((angle * 180 / Math.PI) % 360 + 360) % 360;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/* Asigna toda la sala una sola vez. Filtrar cambia la visibilidad, no la posición ni los conteos. */
export function buildRiskLayout(machines = []) {
    const groups = new Map(), seen = new Set();
    for (const machine of machines) {
        const key = keyOf(machine?.id);
        if (key === null || key === "" || seen.has(key)) continue;
        seen.add(key);
        const zone = zoneName(machine);
        if (!groups.has(zone)) groups.set(zone, []);
        groups.get(zone).push(machine);
    }
    const zones = [...groups].sort(([a], [b]) => collator.compare(a, b));
    if (!zones.length) return { zones: [], entries: [], byId: new Map(), maxSideLabels: 0 };

    const ringCount = Math.max(1, Math.ceil(Math.sqrt(seen.size / 10)));
    const spacing = (OUTER_RADIUS - INNER_RADIUS - 20) / ringCount;
    const radii = Array.from({ length: ringCount }, (_, i) => INNER_RADIUS + 10 + (i + 0.5) * spacing);
    const totalRadius = radii.reduce((sum, value) => sum + value, 0);
    const minimumWeight = seen.size / zones.length * 0.18;
    const weights = zones.map(([, items]) => Math.max(items.length, minimumWeight));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let start = -Math.PI / 2;
    const entries = [], byId = new Map();
    const sectors = zones.map(([name, items], index) => {
        const span = FULL_TURN * weights[index] / totalWeight;
        const end = start + span;
        const gap = Math.min(0.018, span * 0.14);
        const usableSpan = span - gap * 2;
        const sorted = [...items].sort((a, b) => collator.compare(keyOf(a.id), keyOf(b.id)));
        const allocation = radii.map((radius, ring) => {
            const quota = items.length * radius / totalRadius;
            return { ring, count: Math.floor(quota), fraction: quota % 1 };
        });
        const remainder = items.length - allocation.reduce((sum, value) => sum + value.count, 0);
        [...allocation].sort((a, b) => b.fraction - a.fraction || b.ring - a.ring)
            .slice(0, remainder).forEach(value => value.count++);
        let itemIndex = 0;
        for (const { count, ring } of allocation) {
            const radius = radii[ring];
            const pitch = count ? usableSpan / count : 0;
            for (let i = 0; i < count; i++) {
                const machine = sorted[itemIndex++];
                const entry = {
                    machine,
                    key: keyOf(machine.id),
                    zone: name,
                    radius,
                    angle: start + gap + (i + 0.5) * pitch,
                    width: Math.max(1.5, Math.min(20, spacing * 0.65, radius * pitch * 0.65)),
                    depth: Math.max(1.5, Math.min(18, spacing * 0.64)),
                    heightScale: clamp(spacing / 35, 0.7, 1.15),
                };
                entries.push(entry);
                byId.set(entry.key, entry);
            }
        }
        const sector = { name, count: items.length, start, end, angle: start + span / 2 };
        start = end;
        return sector;
    });
    // El ancho puede no ser idéntico en cada sector. Reserva sitio para el lado con más etiquetas al girar.
    const angles = sectors.map(sector => sector.angle);
    const circular = angles.concat(angles.map(angle => angle + FULL_TURN));
    let maxSideLabels = 0, right = 0;
    for (let left = 0; left < angles.length; left++) {
        while (right < circular.length && circular[right] < circular[left] + Math.PI) right++;
        maxSideLabels = Math.max(maxSideLabels, right - left);
    }
    return { zones: sectors, entries, byId, maxSideLabels };
}

function polygon(ctx, points, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.closePath();
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
    }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, FULL_TURN);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function gradient(ctx, x0, y0, x1, y1, stops) {
    const color = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const [offset, value] of stops) color.addColorStop(offset, value);
    return color;
}

function project(metrics, x, y, height = 0) {
    return { x: metrics.cx + x * metrics.scale, y: metrics.cy + (y * TILT - height) * metrics.scale };
}

function atRadius(metrics, radius, angle, height = 0) {
    return project(metrics, radius * Math.cos(angle), radius * Math.sin(angle), height);
}

function drawPlatform(ctx, metrics, zones, angle, selectedZone) {
    const { cx, cy, scale } = metrics;
    const rx = OUTER_RADIUS * scale, ry = rx * TILT;
    const thickness = 22 * scale;
    ctx.save();
    ctx.shadowColor = "rgba(32, 58, 87, .22)";
    ctx.shadowBlur = 25 * scale;
    ctx.shadowOffsetY = 17 * scale;
    ellipse(ctx, cx, cy + thickness, rx, ry, "#a7b4c5");
    ctx.restore();
    const edge = gradient(ctx, cx, cy, cx, cy + ry + thickness, [[0, "#ebeff5"], [0.66, "#c2ccd9"], [1, "#a2afc0"]]);
    ellipse(ctx, cx, cy + thickness, rx, ry, edge, "#9eacbf", Math.max(.7, scale));
    ellipse(ctx, cx, cy, rx, ry, "#e6edf4", "#c7d1df", Math.max(.7, scale));
    const inner = INNER_RADIUS * scale, outer = rx - 5 * scale;
    zones.forEach((zone, index) => {
        const selected = allZones(selectedZone) || zone.name === String(selectedZone);
        ctx.beginPath();
        ctx.ellipse(cx, cy, outer, outer * TILT, 0, zone.start + angle, zone.end + angle);
        ctx.ellipse(cx, cy, inner, inner * TILT, 0, zone.end + angle, zone.start + angle, true);
        ctx.closePath();
        ctx.fillStyle = selected ? (index % 2 === 0 ? "#f5f8fc" : "#e9eff6") : "#e5ebf2";
        ctx.fill();
        const a = atRadius(metrics, INNER_RADIUS, zone.start + angle);
        const b = atRadius(metrics, OUTER_RADIUS - 4, zone.start + angle);
        if (zones.length > 1) {
            ctx.beginPath();
            ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = "#c1cfdf";
            ctx.lineWidth = Math.max(1, 9 * scale);
            ctx.stroke();
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = Math.max(1, 7.2 * scale);
            ctx.stroke();
        }
    });
    ellipse(ctx, cx, cy, outer, outer * TILT, null, "#fff", Math.max(.8, scale * 1.5));
}

function columnShape(entry, orientation, metrics) {
    const angle = entry.angle + orientation;
    const ux = Math.cos(angle), uy = Math.sin(angle);
    const x = entry.radius * ux, y = entry.radius * uy;
    const depth = entry.depth / 2, width = entry.width / 2;
    const tone = riskTone(entry.machine);
    const height = tone.height * entry.heightScale;
    const corners = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([radial, tangent]) => {
        const worldX = x + radial * depth * ux - tangent * width * uy;
        const worldY = y + radial * depth * uy + tangent * width * ux;
        return {
            base: project(metrics, worldX, worldY),
            top: project(metrics, worldX, worldY, height),
        };
    });
    const normals = [[-ux, -uy], [-uy, ux], [ux, uy], [uy, -ux]];
    // Painter's algorithm, cada cara delantera seguida por la tapa de la columna.
    const faces = [];
    for (let i = 0; i < 4; i++) {
        if (normals[i][1] <= 0.00001) continue;
        const a = corners[i], b = corners[(i + 1) % 4];
        faces.push({ points: [a.base, b.base, b.top, a.top], fill: normals[i][0] > 0 ? tone.side : tone.front });
    }
    faces.push({ points: corners.map(point => point.top), fill: tone.top });
    return { entry, tone, faces, depth: y, base: project(metrics, x, y), top: project(metrics, x, y, height) };
}

function drawColumn(ctx, shape, metrics, selected) {
    const { scale } = metrics;
    if (selected) {
        ellipse(ctx, shape.base.x, shape.base.y + .5 * scale, Math.max(5, shape.entry.width * .65 * scale), Math.max(3, shape.entry.depth * .48 * scale), "#fff5e5", shape.tone.front, Math.max(1.6, scale * 2));
    }
    for (const face of shape.faces) {
        polygon(ctx, face.points, face.fill, selected ? "#fff" : (scale >= 0.55 ? "rgba(255,255,255,.28)" : null), selected ? Math.max(.8, scale * 1.2) : Math.max(.35, scale * .65));
    }
}

function drawCenter(ctx, { cx, cy, scale }) {
    const rx = INNER_RADIUS * scale, ry = rx * TILT;
    const lift = 9 * scale;
    ellipse(ctx, cx, cy + lift, rx, ry, "#1260c8", "#0d429c", Math.max(.8, scale));
    ellipse(ctx, cx, cy, rx, ry, "#b7d8fa", "#fafdff", Math.max(.8, scale * 2));
    const fill = gradient(ctx, cx, cy - ry, cx, cy + ry, [[0, "#fff"], [1, "#eaf0fc"]]);
    ellipse(ctx, cx, cy - lift * .55, rx * .92, ry * .91, fill, "#dae8fa", Math.max(.8, scale));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#132d60";
    const font = Math.max(10, 22 * scale);
    ctx.font = `750 ${font}px system-ui, sans-serif`;
    ctx.fillText("Estado", cx, cy - font * .73);
    ctx.fillText("de sala", cx, cy + font * .25);
}

function fitText(ctx, value, maxWidth) {
    if (ctx.measureText(value).width <= maxWidth) return value;
    const characters = Array.from(value);
    while (characters.length && ctx.measureText(characters.join("") + "…").width > maxWidth) characters.pop();
    return characters.join("") + "…";
}

function placeLabels(labels, top, bottom, desiredGap) {
    labels.sort((a, b) => a.desiredY - b.desiredY);
    const gap = Math.min(desiredGap, (bottom - top) / Math.max(1, labels.length - 1));
    labels.forEach((label, i) => {
        label.y = Math.max(clamp(label.desiredY, top, bottom), i ? labels[i - 1].y + gap : top);
    });
    for (let i = labels.length - 1; i >= 0; i--) {
        labels[i].y = Math.min(labels[i].y, i === labels.length - 1 ? bottom : labels[i + 1].y - gap);
    }
}

function drawZoneLabels(ctx, metrics, zones, angle, selectedZone, hits) {
    const { scale, width, height, cx } = metrics;
    const margin = 6;
    const font = Math.max(10, 16 * scale), smallFont = Math.max(9, 12.5 * scale);
    const labelGap = font + smallFont + 8;
    const sides = [[], []];
    for (const zone of zones) {
        const a = zone.angle + angle;
        const side = Math.cos(a) >= 0 ? 1 : -1;
        const anchor = atRadius(metrics, OUTER_RADIUS + 2, a);
        const desired = atRadius(metrics, OUTER_RADIUS + 40, a);
        sides[side === 1 ? 1 : 0].push({ zone, side, anchor, desiredY: desired.y - (Math.sin(a) < 0 ? 14 * scale : 0) });
    }
    for (const labels of sides) {
        placeLabels(labels, font + 6, height - smallFont - 8, labelGap);
        for (const label of labels) {
            const { zone, anchor, side, y } = label;
            const active = allZones(selectedZone) || zone.name === String(selectedZone);
            const maxWidth = Math.min(width * .24, Math.max(49, 130 * scale));
            ctx.font = `750 ${font}px system-ui, sans-serif`;
            const title = fitText(ctx, zone.name, maxWidth);
            const titleWidth = ctx.measureText(title).width;
            ctx.font = `500 ${smallFont}px system-ui, sans-serif`;
            const count = width < 520 ? `${zone.count} máq.` : `${zone.count} ${zone.count === 1 ? "máquina" : "máquinas"}`;
            const textWidth = Math.max(titleWidth, ctx.measureText(count).width);
            const idealX = anchor.x + side * Math.max(14, 25 * scale);
            const x = side === 1 ? clamp(idealX, cx + 4, width - margin - textWidth) : clamp(idealX, margin + textWidth, cx - 4);
            ctx.strokeStyle = active ? "#41658d" : "#a0adbd";
            ctx.lineWidth = Math.max(.7, scale);
            ctx.beginPath();
            ctx.moveTo(anchor.x, anchor.y);
            ctx.lineTo(x - side * 12 * scale, y);
            ctx.lineTo(x - side * 4, y);
            ctx.stroke();
            ellipse(ctx, anchor.x, anchor.y, Math.max(1.8, 2.6 * scale), Math.max(1.8, 2.6 * scale), active ? "#2b507d" : "#a0adbd");
            ctx.textAlign = side === 1 ? "left" : "right";
            ctx.textBaseline = "bottom";
            ctx.font = `750 ${font}px system-ui, sans-serif`;
            ctx.fillStyle = active ? "#19365f" : "#657791";
            ctx.fillText(title, x, y);
            ctx.textBaseline = "top";
            ctx.font = `500 ${smallFont}px system-ui, sans-serif`;
            ctx.fillText(count, x, y + 2);
            hits.push({ type: "zone", value: zone.name, rect: { x: side === 1 ? x - 4 : x - textWidth - 4, y: y - font - 3, width: textWidth + 8, height: labelGap } });
        }
    }
}

function drawSelection(ctx, metrics, selected, hits) {
    if (!selected) return;
    const { scale, width } = metrics;
    const font = Math.max(12, 16 * scale);
    ctx.font = `750 ${font}px system-ui, sans-serif`;
    const label = fitText(ctx, String(selected.entry.machine.name || selected.entry.machine.id), width * .48);
    const boxWidth = ctx.measureText(label).width + 20;
    const boxHeight = font + 12;
    const x = clamp(selected.top.x + 12 * scale, 4, width - boxWidth - 5);
    const y = Math.max(4, selected.top.y - boxHeight - 8 * scale);
    ctx.save();
    ctx.shadowColor = "rgba(34, 59, 91, .22)";
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    polygon(ctx, [{ x: selected.top.x, y: selected.top.y }, { x: x + 4, y: y + boxHeight - 4 }, { x: x + 15, y: y + boxHeight - 4 }], "white", selected.tone.front, 1.2);
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = selected.tone.front;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(x, y, boxWidth, boxHeight, 6); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#18365f";
    ctx.fillText(label, x + 10, y + boxHeight / 2);
    hits.push({ type: "machine", value: selected.entry.machine, rect: { x, y, width: boxWidth, height: boxHeight } });
}

function containsPoint(points, x, y) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i], b = points[j];
        if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

const machineLabel = machine => `${machine.name || machine.id} · ${riskTone(machine).label}${Number(machine.alertCount) > 0 ? ` · ${machine.alertCount} ${Number(machine.alertCount) === 1 ? "alerta" : "alertas"}` : ""}`;

export default class RoomRiskMap {
    constructor(container, { onSelect = () => {}, onZoneSelect = () => {} } = {}) {
        this.container = container;
        this.document = container.ownerDocument;
        this.window = this.document.defaultView;
        this.onSelect = onSelect;
        this.onZoneSelect = onZoneSelect;
        this.layout = buildRiskLayout();
        this.visible = [];
        this.angle = 0;
        this.zoom = 1;
        this.zone = null;
        this.onlyAlerts = false;
        this.selectedId = null;
        this.focusAnimation = null;
        this.media = this.window.matchMedia?.("(prefers-reduced-motion: reduce)");
        this.playing = !this.media?.matches;
        this.frame = null;
        this.lastTime = null;
        this.lastPaint = 0;
        this.hits = [];
        this.pointerOver = false;
        this.createControls();
        this.tick = time => this.animate(time);
        // El dibujo modifica la altura del canvas. Observar y comparar sólo el
        // ancho útil (y DPR) evita reaccionar a la altura que acabamos de escribir.
        this.resizeFrame = createFrameResize(this.window, () => {
            const width = this.stage.clientWidth;
            return width > 0 ? `${width}:${this.window.devicePixelRatio || 1}` : null;
        }, () => this.draw());
        this.resize = () => this.resizeFrame.schedule();
        this.visibility = () => this.document.hidden ? this.stopFrame() : this.requestFrame();
        this.motionPreference = event => {
            if (event.matches) {
                this.pause();
                this.draw();
            }
        };
        this.window.addEventListener("resize", this.resize);
        this.document.addEventListener("visibilitychange", this.visibility);
        this.media?.addEventListener?.("change", this.motionPreference);
        if (this.window.ResizeObserver) {
            this.observer = new this.window.ResizeObserver(this.resize);
            this.observer.observe(this.stage);
        }
    }

    createControls() {
        const create = (tag, className, text) => {
            const element = this.document.createElement(tag);
            if (className) element.className = className;
            if (text) element.textContent = text;
            return element;
        };
        const button = (label, action, className = "") => {
            const element = create("button", `room-risk-map__button ${className}`.trim(), label);
            element.type = "button";
            element.addEventListener("click", action);
            return element;
        };
        this.root = create("div", "room-risk-map");
        const toolbar = create("div", "room-risk-map__toolbar");
        this.rotationButton = button("Pausar", () => {
            if (this.playing) this.pause();
            else { this.playing = true; this.updateControls(); this.requestFrame(); }
        });
        this.rotationButton.setAttribute("aria-label", "Rotación automática");
        this.rotationLabel = create("label", "room-risk-map__rotation", "Giro manual");
        this.rotationInput = create("input", "room-risk-map__range");
        this.rotationInput.type = "range"; this.rotationInput.min = "0"; this.rotationInput.max = "360"; this.rotationInput.step = "1";
        this.rotationInput.addEventListener("input", () => this.setAngle(Number(this.rotationInput.value) * Math.PI / 180));
        this.rotationLabel.append(this.rotationInput);
        const zoom = create("div", "room-risk-map__zoom");
        this.zoomOut = button("−", () => this.setZoom(this.zoom - 0.1), "room-risk-map__square");
        this.zoomOut.setAttribute("aria-label", "Alejar mapa");
        this.zoomIn = button("+", () => this.setZoom(this.zoom + 0.1), "room-risk-map__square");
        this.zoomIn.setAttribute("aria-label", "Acercar mapa");
        this.zoomValue = create("span", "room-risk-map__zoom-value", "100%");
        zoom.append(this.zoomOut, this.zoomValue, this.zoomIn);

        const selectLabel = create("label", "room-risk-map__machine-picker", "Ir a máquina");
        this.machineSelect = create("select", "room-risk-map__select");
        this.machineSelect.addEventListener("change", () => {
            const entry = this.layout.byId.get(this.machineSelect.value);
            if (entry) this.selectMachine(entry.machine);
        });
        selectLabel.append(this.machineSelect);
        toolbar.append(this.rotationButton, this.rotationLabel, zoom, selectLabel);
        this.stage = create("div", "room-risk-map__stage");
        this.canvas = create("canvas", "room-risk-map__canvas");
        this.canvas.tabIndex = 0;
        this.canvas.setAttribute("role", "img");
        this.canvas.setAttribute("aria-label", "Mapa radial de riesgos de la sala");
        this.canvas.textContent = "Usa el selector de máquina y los controles de giro para consultar el mapa.";
        this.tooltip = create("div", "room-risk-map__tooltip");
        this.tooltip.setAttribute("role", "tooltip"); this.tooltip.hidden = true;
        this.stage.append(this.canvas, this.tooltip);
        this.empty = create("p", "room-risk-map__empty");
        this.empty.setAttribute("role", "status"); this.empty.hidden = true;
        this.summary = create("p", "room-risk-map__sr-only");
        this.summary.setAttribute("role", "status");
        this.root.append(toolbar, this.stage, this.empty, this.summary);
        this.container.append(this.root);
        this.context = this.canvas.getContext("2d");
        this.canvas.addEventListener("pointerenter", () => {
            this.pointerOver = true;
            if (!this.focusAnimation) this.stopFrame();
        });
        this.canvas.addEventListener("pointerleave", () => {
            this.pointerOver = false;
            this.tooltip.hidden = true;
            this.requestFrame();
        });
        this.canvas.addEventListener("pointermove", event => this.pointerMove(event));
        this.canvas.addEventListener("click", event => {
            const hit = this.hitAt(event);
            if (hit?.type === "machine") this.selectMachine(hit.value);
            else if (hit?.type === "zone") this.onZoneSelect(hit.value);
        });
        this.canvas.addEventListener("keydown", event => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") this.setAngle(this.angle + (event.key === "ArrowLeft" ? -.17 : .17));
            else if (event.key === "+" || event.key === "=") this.setZoom(this.zoom + .1);
            else if (event.key === "-") this.setZoom(this.zoom - .1);
            else return;
            event.preventDefault();
        });
        this.updateControls();
    }

    render({ machines = [], selectedMachineId = this.selectedId, zone = this.zone, onlyAlerts = this.onlyAlerts } = {}) {
        const selected = keyOf(selectedMachineId);
        const previous = this.selectedId;
        this.layout = buildRiskLayout(machines);
        this.selectedId = this.layout.byId.has(selected) ? selected : null;
        this.zone = zone;
        this.onlyAlerts = Boolean(onlyAlerts);
        this.visible = this.layout.entries.filter(entry => (allZones(zone) || entry.zone === String(zone)) && (!onlyAlerts || machineHasAlert(entry.machine)));
        this.root.dataset.machineCount = String(this.layout.entries.length);
        this.root.dataset.visibleMachineCount = String(this.visible.length);
        this.root.dataset.zoneCount = String(this.layout.zones.length);
        this.updatePicker();
        this.stage.hidden = !this.layout.entries.length || !this.context;
        this.empty.hidden = !!this.visible.length && !!this.context;
        const emptyMessage = !this.context ? "El mapa visual no está disponible. Consulta las máquinas desde el selector." :
            this.layout.entries.length ? "No hay máquinas que coincidan con los filtros." : "No hay máquinas registradas en la sala.";
        if (this.empty.textContent !== emptyMessage) this.empty.textContent = emptyMessage;
        const summary = `${this.visible.length} de ${this.layout.entries.length} máquinas visibles. ${this.layout.zones.map(item => `${item.name}: ${item.count}`).join(". ")}`;
        if (this.summary.textContent !== summary) this.summary.textContent = summary;
        this.canvas.setAttribute("aria-label", `Mapa radial de riesgos de la sala. ${summary}. Usa el selector de máquina para consultar una columna, o las flechas para girar.`);
        if (this.selectedId && previous !== this.selectedId) this.focusMachine(this.selectedId);
        else {
            if (!this.selectedId) this.focusAnimation = null;
            this.draw();
        }
        this.updateControls();
        this.requestFrame();
    }

    updatePicker() {
        const groups = new Map();
        for (const entry of this.visible) {
            if (!groups.has(entry.zone)) groups.set(entry.zone, []);
            groups.get(entry.zone).push([entry.key, machineLabel(entry.machine)]);
        }
        const signature = JSON.stringify([...groups]);
        if (signature !== this.pickerSignature) {
            this.pickerSignature = signature;
            const placeholder = this.document.createElement("option");
            placeholder.value = ""; placeholder.textContent = "Seleccionar";
            const children = [placeholder];
            for (const [zone, items] of groups) {
                const group = this.document.createElement("optgroup"); group.label = zone;
                for (const [id, name] of items) {
                    const option = this.document.createElement("option"); option.value = id; option.textContent = name;
                    group.append(option);
                }
                children.push(group);
            }
            this.machineSelect.replaceChildren(...children);
        }
        const value = this.visible.some(entry => entry.key === this.selectedId) ? this.selectedId : "";
        this.machineSelect.value = value;
        this.machineSelect.disabled = !this.visible.length;
    }

    updateControls() {
        this.rotationButton.textContent = this.playing ? "❚❚ Pausar" : "▶ Girar";
        this.rotationButton.setAttribute("aria-pressed", String(this.playing));
        this.rotationButton.disabled = !this.layout.entries.length;
        this.rotationInput.disabled = !this.layout.entries.length;
        this.rotationInput.value = String(Math.round(angleDegrees(this.angle)));
        this.zoomValue.textContent = `${Math.round(this.zoom * 100)}%`;
        this.zoomOut.disabled = !this.layout.entries.length || this.zoom <= .8;
        this.zoomIn.disabled = !this.layout.entries.length || this.zoom >= 1.2;
    }

    selectMachine(machine) {
        this.focusMachine(machine.id);
        this.onSelect(machine);
    }

    focusMachine(id) {
        const entry = this.layout.byId.get(keyOf(id));
        if (!entry) return false;
        this.selectedId = entry.key;
        this.playing = false;
        this.tooltip.hidden = true;
        const target = Math.PI / 3 - entry.angle;
        const delta = Math.atan2(Math.sin(target - this.angle), Math.cos(target - this.angle));
        if (this.media?.matches || Math.abs(delta) < .01) {
            this.focusAnimation = null;
            this.angle = target;
            this.draw();
        } else if (!this.focusAnimation || Math.abs(this.focusAnimation.target - (this.angle + delta)) > .01) {
            this.focusAnimation = { from: this.angle, target: this.angle + delta, start: null };
            this.draw();
            this.requestFrame();
        }
        this.updatePicker();
        this.updateControls();
        return true;
    }

    pause() {
        this.playing = false;
        this.focusAnimation = null;
        this.stopFrame();
        this.updateControls();
    }

    setAngle(angle) {
        this.pause();
        this.angle = angle;
        this.updateControls();
        this.draw();
    }

    setZoom(zoom) {
        this.zoom = clamp(Math.round(zoom * 10) / 10, .8, 1.2);
        this.updateControls();
        this.draw();
    }

    requestFrame() {
        if (this.frame != null || this.document.hidden || !this.context || !this.window.requestAnimationFrame || !this.visible.length ||
            !(this.focusAnimation || (this.playing && !this.pointerOver))) return;
        this.frame = this.window.requestAnimationFrame(this.tick);
    }

    stopFrame() {
        if (this.frame != null) this.window.cancelAnimationFrame(this.frame);
        this.frame = null;
        this.lastTime = null;
    }

    animate(time) {
        this.frame = null;
        let finished = false;
        if (this.focusAnimation) {
            const focus = this.focusAnimation;
            focus.start ??= time;
            const progress = clamp((time - focus.start) / 480, 0, 1);
            const easing = progress * progress * (3 - 2 * progress);
            this.angle = focus.from + (focus.target - focus.from) * easing;
            if (progress === 1) { this.focusAnimation = null; finished = true; }
        } else if (this.playing && !this.pointerOver && this.lastTime != null) {
            this.angle = (this.angle + Math.min(time - this.lastTime, 100) * FULL_TURN / 140000) % FULL_TURN;
        }
        this.lastTime = time;
        if (finished || time - this.lastPaint >= 32) {
            this.lastPaint = time;
            this.rotationInput.value = String(Math.round(angleDegrees(this.angle)));
            this.draw();
        }
        if (this.focusAnimation || (this.playing && !this.pointerOver)) this.requestFrame();
        else this.lastTime = null;
    }

    getMetrics() {
        const width = Math.max(240, Math.round(this.stage.clientWidth || this.container.clientWidth || 950));
        const labelStep = width < 520 ? 25 : 34;
        const height = Math.max(245, Math.round(width * (.65 + (this.zoom - 1) * .55)), this.layout.maxSideLabels * labelStep + 34);
        const scale = Math.min(width / 980, height / 600) * this.zoom * (width < 520 ? .94 : 1);
        const dpr = Math.min(2, this.window.devicePixelRatio || 1);
        // Ajusta las dimensiones sólo cuando cambie el ancho o el zoom, evitando el parpadeo al rotar.
        if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
            this.canvas.width = Math.round(width * dpr);
            this.canvas.height = Math.round(height * dpr);
            this.canvas.style.height = `${height}px`;
        }
        return { width, height, scale, cx: width / 2, cy: height * .54, dpr };
    }

    draw() {
        const ctx = this.context;
        if (!ctx) return;
        const metrics = this.getMetrics();
        this.metrics = metrics;
        const { width, height, dpr } = metrics;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        this.hits = [];
        if (!this.layout.entries.length) return;
        drawPlatform(ctx, metrics, this.layout.zones, this.angle, this.zone);
        const columns = this.visible.map(entry => columnShape(entry, this.angle, metrics)).sort((a, b) => a.depth - b.depth);
        let selected = null;
        let drewCenter = false;
        const center = () => {
            drawCenter(ctx, metrics);
            this.hits.push({ type: "center", ellipse: { x: metrics.cx, y: metrics.cy, rx: INNER_RADIUS * metrics.scale, ry: INNER_RADIUS * TILT * metrics.scale } });
            drewCenter = true;
        };
        for (const column of columns) {
            if (!drewCenter && column.depth >= 0) center();
            const active = column.entry.key === this.selectedId;
            if (active) selected = column;
            drawColumn(ctx, column, metrics, active);
            this.hits.push({ type: "machine", value: column.entry.machine, shapes: column.faces.map(face => face.points) });
        }
        if (!drewCenter) center();
        drawZoneLabels(ctx, metrics, this.layout.zones, this.angle, this.zone, this.hits);
        drawSelection(ctx, metrics, selected, this.hits);
    }

    hitAt(event) {
        const bounds = this.canvas.getBoundingClientRect();
        const metrics = this.metrics;
        if (!metrics || !bounds.width || !bounds.height) return null;
        const x = (event.clientX - bounds.left) * metrics.width / bounds.width;
        const y = (event.clientY - bounds.top) * metrics.height / bounds.height;
        for (let i = this.hits.length - 1; i >= 0; i--) {
            const hit = this.hits[i];
            if (hit.rect && x >= hit.rect.x && y >= hit.rect.y && x <= hit.rect.x + hit.rect.width && y <= hit.rect.y + hit.rect.height) return hit;
            if (hit.ellipse && ((x - hit.ellipse.x) / hit.ellipse.rx) ** 2 + ((y - hit.ellipse.y) / hit.ellipse.ry) ** 2 <= 1) return null;
            if (hit.shapes?.some(points => containsPoint(points, x, y))) return hit;
        }
        const dx = (x - metrics.cx) / metrics.scale, dy = (y - metrics.cy) / (metrics.scale * TILT);
        const radius = Math.hypot(dx, dy);
        if (radius >= INNER_RADIUS && radius <= OUTER_RADIUS && this.layout.zones.length) {
            const start = this.layout.zones[0].start;
            const angle = ((Math.atan2(dy, dx) - this.angle - start) % FULL_TURN + FULL_TURN) % FULL_TURN + start;
            const zone = this.layout.zones.find(item => angle >= item.start && angle < item.end);
            if (zone) return { type: "zone", value: zone.name };
        }
        return null;
    }

    pointerMove(event) {
        const target = this.hitAt(event);
        this.canvas.style.cursor = target ? "pointer" : "default";
        if (!target || event.pointerType === "touch") {
            this.tooltip.hidden = true;
            return;
        }
        if (target.type === "zone") {
            const zone = this.layout.zones.find(item => item.name === target.value);
            this.tooltip.textContent = `${zone.name} · ${zone.count} ${zone.count === 1 ? "máquina" : "máquinas"}`;
        } else {
            this.tooltip.textContent = `${machineLabel(target.value)} · ${zoneName(target.value)}`;
        }
        this.tooltip.hidden = false;
        const bounds = this.stage.getBoundingClientRect();
        this.tooltip.style.left = `${clamp(event.clientX - bounds.left + 12, 4, Math.max(4, bounds.width - this.tooltip.offsetWidth - 4))}px`;
        this.tooltip.style.top = `${clamp(event.clientY - bounds.top + 15, 4, Math.max(4, bounds.height - this.tooltip.offsetHeight - 4))}px`;
    }

    destroy() {
        this.playing = false; this.focusAnimation = null;
        this.stopFrame();
        this.observer?.disconnect();
        this.resizeFrame.dispose();
        this.window.removeEventListener("resize", this.resize);
        this.document.removeEventListener("visibilitychange", this.visibility);
        this.media?.removeEventListener?.("change", this.motionPreference);
        this.root.remove();
    }
}
