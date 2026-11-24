import Modal from "./AlertModal.js";

/* VALOR EXCEL: los identificadores conservan ceros iniciales;
   importes y cantidades son números, nunca fórmulas. Un dato
   pendiente permanece como texto y no se convierte en cero. */
export const excelCellValue = (value, type = "text") => {
    const text = String(value ?? "").trim();
    if (!text || !["money", "number"].includes(type)) {
        return text;
    }
    const normalized = text.replace(/MXN|\$|,/g, "").trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
        return text;
    }
    const amount = Number(normalized);
    if (Number.isFinite(amount)) {
        return amount;
    } else {
        return text;
    }
};
class ExportExcel {
    constructor({ id, text, className, fileName = "Reporte.xlsx" }) {
        this.fileName = fileName;
        this.button = document.createElement("button");
        this.button.type = "button";
        this.button.id = id;
        this.button.className = className;
        this.button.textContent = text;
        this.alert = null;
    }
    render(parent) {
        parent.appendChild(this.button);
    }

    /* Valida encabezados y celdas antes de descargar. Solo lee
  filas directas: los popups y detalles no son filas. */
    async export(headersSelector, containerSelector) {
        if (this.button.disabled) {
            return false;
        }
        this.button.disabled = true;
        try {
            const headings = [
                ...document.querySelectorAll(`${headersSelector} > *`),
            ];
            const container = document.querySelector(containerSelector);
            if (!headings.length || !container) {
                throw new Error("No se encontró la tabla del reporte.");
            }
            const rows = [...container.children].filter((row) => {
                return !row.matches(".report-detail,.ops-empty");
            });
            if (!rows.length) {
                throw new Error(
                    "Consulta un periodo con resultados antes de exportar.",
                );
            }
            const columns = headings.map((header) => {
                return {
                    title: header.dataset.title || header.textContent.trim(),
                    field: header.dataset.field || "",
                    type: header.dataset.type || "text",
                };
            });
            const data = rows.map((row, index) => {
                const cells = [...row.children].filter((cell) => {
                    return (
                        cell.tagName === "P" ||
                        cell.hasAttribute("data-export-cell")
                    );
                });
                if (cells.length !== columns.length) {
                    throw new Error(
                        `La fila ${index + 1} contiene ${cells.length} columnas; se esperaban ${columns.length}.`,
                    );
                }
                return cells.map((cell, position) => {
                    return excelCellValue(
                        cell.dataset.exportValue ?? cell.textContent,
                        columns[position].type,
                    );
                });
            });
            const { default: ExcelJS } = await import(
                /* webpackChunkName: "exportar-excel" */ "exceljs"
            );
            const workbook = new ExcelJS.Workbook();
            const worksheet = workbook.addWorksheet("Reporte");
            worksheet.columns = columns.map((column) => {
                return {
                    header: column.title,
                    width: Math.min(48, Math.max(18, column.title.length + 3)),
                };
            });
            worksheet.addRows(data);
            worksheet.getRow(1).font = {
                bold: true,
            };
            worksheet.getRow(1).alignment = {
                wrapText: true,
                vertical: "middle",
            };
            worksheet.getRow(1).height = 36;
            worksheet.views = [
                {
                    state: "frozen",
                    ySplit: 1,
                },
            ];
            worksheet.autoFilter = {
                from: {
                    row: 1,
                    column: 1,
                },
                to: {
                    row: 1,
                    column: columns.length,
                },
            };
            columns.forEach((column, index) => {
                if (column.type === "money") {
                    worksheet.getColumn(index + 1).numFmt =
                        '"$"#,##0.00;[Red]-"$"#,##0.00';
                }
                if (column.type === "number") {
                    worksheet.getColumn(index + 1).numFmt = "#,##0.##";
                }
            });
            const buffer = await workbook.xlsx.writeBuffer();
            const url = URL.createObjectURL(
                new Blob([buffer], {
                    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                }),
            );
            const anchor = document.createElement("a");
            anchor.href = url;
            const dates = JSON.parse(container.dataset.reportDates || "[]");
            const name =
                this.fileName === "datos.xlsx"
                    ? location.pathname
                          .split("/")
                          .pop()
                          .replace(/\.html$/, "")
                    : this.fileName.replace(/\.xlsx$/i, "");
            anchor.download = `${name}${dates.length ? "_" + dates.join("_") : ""}.xlsx`;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => {
                return URL.revokeObjectURL(url);
            }, 30000);
            return true;
        } catch (error) {
            this.alert ??= new Modal();
            this.alert.open(
                error.message || "No fue posible exportar el reporte.",
            );
            return false;
        } finally {
            this.button.disabled = false;
        }
    }
}
export default ExportExcel;
