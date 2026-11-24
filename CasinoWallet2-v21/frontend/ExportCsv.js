import FileDownload from "./FileDownload.js";
import { fieldLabel } from "./ReportFields.js";

/* Exporta las columnas explícitas del reporte. Escapa comillas y evita que
   Excel interprete un texto del cliente como una fórmula. No recalcula dinero. */
class ExportCsv {
    constructor() {
        this.download = new FileDownload();
    }
    formatCell(value) {
        let text = value == null ? "" : String(value);
        if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
            text = "'" + text;
        }
        return '"' + text.replaceAll('"', '""') + '"';
    }
    export(name, columns, rows) {
        const headers = columns.map((column) => {
            return this.formatCell(column.title || fieldLabel(column.key));
        });
        const lines = [headers.join(",")];
        for (const row of rows) {
            const cells = columns.map((column) => {
                const value = column.value
                    ? column.value(row)
                    : row[column.key];
                return this.formatCell(value);
            });
            lines.push(cells.join(","));
        }
        this.download.save(
            name,
            "\uFEFF" + lines.join("\r\n"),
            "text/csv;charset=utf-8",
        );
    }
}
export default ExportCsv;
