const test = require("node:test");
const assert = require("node:assert/strict");

function fakeWindow() {
    let next = 0;
    const queued = new Map();
    return {
        window: {
            requestAnimationFrame(callback) { const id = ++next; queued.set(id, callback); return id; },
            cancelAnimationFrame(id) { queued.delete(id); },
        },
        get pending() { return queued.size; },
        frame() { const callbacks = [...queued.values()]; queued.clear(); callbacks.forEach(callback => callback()); },
    };
}

test("redimensionamiento se ejecuta fuera del observer y agrupa notificaciones del mismo frame", async () => {
    const { createFrameResize } = await import("../FrameResize.js");
    const clock = fakeWindow();
    let width = 800, calls = 0;
    const resize = createFrameResize(clock.window, () => `${width}:1`, () => calls++);
    resize.schedule(); resize.schedule(); resize.schedule();
    assert.equal(calls, 0);
    assert.equal(clock.pending, 1);
    clock.frame(); assert.equal(calls, 1);
    resize.schedule(); clock.frame(); assert.equal(calls, 1);
    width = 500; resize.schedule(); resize.schedule(); clock.frame(); assert.equal(calls, 2);
    width = 700; resize.schedule(); clock.frame(); assert.equal(calls, 3);
    resize.dispose();
});

test("la altura propia del canvas no causa otro dibujo, DPR y regreso desde oculto sí", async () => {
    const { createFrameResize } = await import("../FrameResize.js");
    const clock = fakeWindow();
    let width = 800, height = 500, dpr = 1, calls = 0;
    const resize = createFrameResize(clock.window, () => width > 0 ? `${width}:${dpr}` : null, () => { calls++; height += 50; });
    resize.schedule(); clock.frame(); assert.equal(height, 550);
    resize.schedule(); clock.frame(); assert.equal(calls, 1); // sólo cambió height
    dpr = 2; resize.schedule(); clock.frame(); assert.equal(calls, 2);
    width = 0; resize.schedule(); clock.frame(); assert.equal(calls, 2);
    width = 800; resize.schedule(); clock.frame(); assert.equal(calls, 3);
    resize.dispose();
});

test("un render explícito fuerza un único frame y dispose cancela tareas pendientes", async () => {
    const { createFrameResize } = await import("../FrameResize.js");
    const clock = fakeWindow();
    let calls = 0;
    const resize = createFrameResize(clock.window, () => "same", () => calls++);
    resize.schedule(); clock.frame();
    resize.schedule(); resize.schedule(true); resize.schedule(true); clock.frame();
    assert.equal(calls, 2);
    resize.schedule(true); assert.equal(clock.pending, 1);
    resize.dispose(); assert.equal(clock.pending, 0);
    resize.schedule(true); clock.frame(); assert.equal(calls, 2);
});
