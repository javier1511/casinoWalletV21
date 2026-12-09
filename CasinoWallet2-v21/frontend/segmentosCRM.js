import { api, loyaltyTable, node, button } from "./LoyaltyUi.js";

const list = document.querySelector("#segments");
const search = document.querySelector("#segmentSearch");
const details = document.querySelector("#segmentMembers");
const status = document.querySelector("#status");
let segments = [];

const editLink = (id) => node("a", "Editar padrón", { href: `./crm.html?segmentId=${id}` });

async function viewSegment(id) {
    try {
        const segment = await api(`/loyalty/segments/${id}`);
        const names = new Map((segment.members || []).map(client => [client.id, [client.nombre, client.primer_apellido, client.segundo_apellido].filter(Boolean).join(" ")]));
        const header = node("h2", `Padrón de ${segment.name}`, { id: "segmentMembersTitle" });
        details.replaceChildren(header, node("p", `${segment.clientIds.length} cliente(s) registrados.`), editLink(id),
            loyaltyTable(["ID de cliente", "Nombre completo"], segment.clientIds.map(clientId => [clientId, names.get(clientId) || "Cliente sin nombre disponible"])));
        details.hidden = false;
        details.scrollIntoView?.({ behavior: "smooth", block: "start" });
    } catch (error) {
        status.className = "loyalty-status";
        status.dataset.state = "error";
        status.textContent = error.message;
    }
}

function render() {
    const filter = search.value.trim().toLocaleLowerCase("es-MX");
    const visible = segments.filter(segment => !filter || String(segment.id).includes(filter) || segment.name.toLocaleLowerCase("es-MX").includes(filter));
    const rows = visible.map(segment => [segment.id, segment.name, segment.clients, segment.created_at, button("Ver clientes", () => viewSegment(segment.id)), editLink(segment.id)]);
    list.replaceChildren(node("p", `${visible.length} segmento(s) de ${segments.length}`), loyaltyTable(["ID", "Segmento", "Clientes", "Creado", "Padrón", "Editar"], rows));
}

search.addEventListener("input", render);
try {
    segments = await api("/loyalty/segments");
    render();
} catch (error) {
    status.className = "loyalty-status";
    status.dataset.state = "error";
    status.textContent = error.message;
}
