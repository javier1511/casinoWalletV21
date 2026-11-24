/* Descarga contenido generado en el navegador y libera su URL temporal. */
class FileDownload {
    save(name, content, type = "application/json") {
        const url = URL.createObjectURL(
            new Blob([content], {
                type,
            }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => {
            return URL.revokeObjectURL(url);
        }, 30000);
    }
}
export default FileDownload;
