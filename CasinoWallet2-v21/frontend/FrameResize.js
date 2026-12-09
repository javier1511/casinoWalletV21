/* ResizeObserver se entrega durante el cálculo de layout. No modificar el
 * elemento observado desde ese callback: agrupar las notificaciones y pintar
 * en el siguiente frame, sólo cuando cambien sus dimensiones relevantes. */
export function createFrameResize(window, readKey, resize) {
    const request = typeof window.requestAnimationFrame === "function"
        ? callback => window.requestAnimationFrame(callback)
        : callback => window.setTimeout(callback, 0);
    const cancel = typeof window.cancelAnimationFrame === "function"
        ? id => window.cancelAnimationFrame(id)
        : id => window.clearTimeout(id);
    let frame = null;
    let previousKey = null;
    let forced = false;
    let disposed = false;
    const schedule = (force = false) => {
        if (disposed) return;
        forced ||= force === true;
        if (frame !== null) return;
        frame = request(() => {
            frame = null;
            if (disposed) return;
            const key = readKey();
            const shouldResize = forced || key !== previousKey;
            forced = false;
            previousKey = key;
            if (key !== null && shouldResize) resize();
        });
    };
    const dispose = () => {
        disposed = true;
        if (frame !== null) cancel(frame);
        frame = null;
    };
    return { schedule, dispose };
}
