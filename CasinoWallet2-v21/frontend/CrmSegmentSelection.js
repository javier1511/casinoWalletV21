import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";

const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
};

const fullName = (client) => [client.nombre, client.primer_apellido, client.segundo_apellido].filter(Boolean).join(" ");

/* El padrón se conserva al cambiar filtros. Sólo se guarda cuando el operador
   confirma la lista con el botón de guardar o actualizar el segmento. */
export default class CrmSegmentSelection {
    constructor() {
        this.id = null;
        this.selected = new Map();
        this.results = [];
        this.rows = new Map();
        this.hasResults = false;
        this.pending = false;
        this.container = element("section", null, "crm__segment-panel");
        this.heading = element("h2", "Crear segmento CRM");
        this.count = element("p", "Realiza una búsqueda para elegir clientes.", "crm__segment-count");
        this.count.setAttribute("aria-live", "polite");
        this.nameInput = document.createElement("input");
        this.nameInput.id = "crmSegmentName";
        this.nameInput.maxLength = 100;
        this.nameInput.placeholder = "Ej. Clientes con depósito este mes";
        this.nameInput.autocomplete = "off";
        this.nameInput.addEventListener("input", () => this.update());
        const label = element("label", "Nombre del segmento");
        label.htmlFor = this.nameInput.id;
        const nameField = element("div", null, "crm__segment-name");
        nameField.append(label, this.nameInput);

        this.selectResults = this.makeButton("Seleccionar todos los resultados", () => {
            for (const client of this.results) this.selected.set(client.id, fullName(client));
            this.update();
        });
        this.removeResults = this.makeButton("Quitar resultados seleccionados", () => {
            for (const client of this.results) this.selected.delete(client.id);
            this.update();
        });
        this.clear = this.makeButton("Vaciar selección", () => {
            this.selected.clear();
            this.update();
        });
        this.save = this.makeButton("Guardar segmento", () => this.saveSegment());
        this.save.id = "saveCrmSegment";
        const actions = element("div", null, "crm__segment-actions");
        actions.append(this.selectResults, this.removeResults, this.clear, this.save);
        const links = element("div", null, "crm__segment-links");
        const segmentsLink = element("a", "Ver segmentos guardados");
        segmentsLink.href = "./segmentosCRM.html";
        const campaignsLink = element("a", "Ir a campañas");
        campaignsLink.href = "./campanas.html";
        links.append(segmentsLink, campaignsLink);
        this.preview = element("details", null, "crm__segment-preview");
        this.previewHeading = element("summary", "Revisar selección");
        this.memberList = element("ul", null, "crm__segment-members");
        this.preview.append(this.previewHeading, this.memberList);
        this.status = element("p", null, "loyalty-status");
        this.status.setAttribute("role", "status");
        this.container.append(this.heading,
            element("p", "Elige los clientes en la tabla. Puedes buscar de nuevo y conservar la selección de búsquedas anteriores. Los cambios de padrón aplicarán a evaluaciones posteriores."),
            nameField, this.count, actions, this.preview, this.status, links);
        this.update();
    }

    makeButton(text, action) {
        const button = element("button", text);
        button.type = "button";
        button.addEventListener("click", action);
        return button;
    }

    render(parent) {
        parent.appendChild(this.container);
    }

    async request(path, method = "GET", body) {
        const response = await apiFetch(`${API_URL}/loyalty/segments${path}`, {
            method,
            ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.message || "No fue posible consultar el segmento.");
        return result.data;
    }

    async load(id) {
        if (!id) return;
        this.pending = true;
        this.update();
        try {
            const segment = await this.request(`/${id}`);
            this.id = segment.id;
            this.nameInput.value = segment.name;
            const members = new Map((segment.members || []).map(client => [client.id, fullName(client)]));
            this.selected = new Map(segment.clientIds.map(clientId => [clientId, members.get(clientId) || ""]));
            this.heading.textContent = `Editar segmento #${segment.id}`;
            this.save.textContent = "Actualizar segmento";
        } catch (error) {
            this.showStatus(error.message, "error");
        } finally {
            this.pending = false;
            this.update();
        }
    }

    beginResults(clients) {
        this.results = clients;
        this.rows.clear();
        // La primera búsqueda ofrece el padrón completo; las siguientes sólo
        // actualizan resultados, para que el operador conserve su selección.
        if (!this.hasResults && !this.id && !this.pending && !this.selected.size) {
            for (const client of clients) this.selected.set(client.id, fullName(client));
        }
        this.hasResults = true;
        this.update();
    }

    renderClientControl(cell, client, row) {
        const label = element("label", null, "crm__client-selection");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.setAttribute("aria-label", `Seleccionar cliente ${client.id} ${fullName(client)}`);
        checkbox.checked = this.selected.has(client.id);
        checkbox.disabled = this.pending;
        checkbox.addEventListener("change", () => {
            if (checkbox.checked) this.selected.set(client.id, fullName(client));
            else this.selected.delete(client.id);
            this.update();
        });
        label.append(checkbox, element("span", cell.textContent));
        cell.dataset.exportValue = String(client.id);
        cell.replaceChildren(label);
        this.rows.set(client.id, { checkbox, row });
        row.classList.toggle("crm__row--selected", checkbox.checked);
    }

    update() {
        this.nameInput.disabled = this.pending;
        this.selectResults.disabled = this.pending || !this.results.length;
        this.removeResults.disabled = this.pending || !this.results.some(client => this.selected.has(client.id));
        this.clear.disabled = this.pending || !this.selected.size;
        this.save.disabled = this.pending || !this.nameInput.value.trim() || !this.selected.size;
        const count = this.selected.size;
        this.count.textContent = `${this.results.length} resultado(s) de la búsqueda · ${count} cliente(s) en el segmento`;
        this.previewHeading.textContent = `Revisar selección (${count})`;
        this.memberList.replaceChildren();
        for (const [id, name] of this.selected) {
            const item = element("li");
            const button = this.makeButton("Quitar", () => {
                this.selected.delete(id);
                this.update();
            });
            button.setAttribute("aria-label", `Quitar cliente ${id}`);
            button.disabled = this.pending;
            item.append(element("span", `#${id}${name ? ` · ${name}` : ""}`), button);
            this.memberList.append(item);
        }
        for (const [id, { checkbox, row }] of this.rows) {
            checkbox.checked = this.selected.has(id);
            checkbox.disabled = this.pending;
            row.classList.toggle("crm__row--selected", checkbox.checked);
        }
    }

    showStatus(message, state) {
        this.status.textContent = message;
        this.status.dataset.state = state;
    }

    async saveSegment() {
        if (this.pending || !this.nameInput.value.trim() || !this.selected.size) return;
        this.pending = true;
        this.update();
        try {
            const previousId = this.id;
            const saved = await this.request(previousId ? `/${previousId}` : "", previousId ? "PUT" : "POST", {
                name: this.nameInput.value.trim(),
                clientIds: [...this.selected.keys()],
            });
            this.id = saved.id;
            this.heading.textContent = `Editar segmento #${saved.id}`;
            this.save.textContent = "Actualizar segmento";
            const location = new URL(window.location.href);
            location.searchParams.set("segmentId", String(saved.id));
            history.replaceState(null, "", location);
            this.showStatus(`Segmento #${saved.id} ${previousId ? "actualizado" : "guardado"} correctamente con ${this.selected.size} cliente(s).`, "success");
        } catch (error) {
            this.showStatus(error.message, "error");
        } finally {
            this.pending = false;
            this.update();
        }
    }
}
