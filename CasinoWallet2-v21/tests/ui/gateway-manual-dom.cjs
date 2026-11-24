const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
(async () => {
    const dom = new JSDOM("<!doctype html><main></main>");
    global.document = dom.window.document;
    const { default: GatewayMachineForm } = await import(pathToFileURL(path.resolve(__dirname, "../../frontend/GatewayMachineForm.js")));
    const form = new GatewayMachineForm({name:"technical-device-id"});
    form.render(document.querySelector("main"));
    assert.equal(form.form.checkValidity(),false);
    for (const [name,input] of Object.entries(form.inputs)) {
        assert.equal(input.value,"");
        assert.equal(input.required,name !== "model");
    }
    form.inputs.serial_number.value = "SERIE-001";
    form.inputs.zone.value = "A";
    form.inputs.manufacturer.value = "IGT";
    form.inputs.name.value = "Máquina 1";
    assert.equal(form.form.checkValidity(),true);
    assert.equal(form.getValues().model,null);
    assert.equal(document.querySelectorAll("dialog").length,5);
    const edited = new GatewayMachineForm({machine_name:"Capturado",name:"technical-device-id",zone:"B",serial_number:"S",manufacturer:"M",model:"Opcional"});
    assert.equal(edited.getValues().name,"Capturado");
    assert.equal(edited.getValues().model,"Opcional");
    console.log("Formulario DOM: campos vacíos, cuatro obligatorios, modelo opcional, ayuda popup y edición correctos.");
    dom.window.close();
})().catch(error => { console.error(error); process.exitCode=1; });
