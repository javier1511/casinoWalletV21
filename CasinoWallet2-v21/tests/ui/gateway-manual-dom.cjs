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
    const managed = new GatewayMachineForm({provisioning:{suggestedMachineName:"IGT-SAS-TEST",report:{identity:{serialNumber:"SAS-TEST",manufacturer:"IGT",gameName:"Juego detectado"}}}});
    assert.equal(managed.getValues().serial_number,"SAS-TEST");
    assert.equal(managed.getValues().manufacturer,"IGT");
    assert.equal(managed.getValues().name, "");
    assert.equal(managed.inputs.name.value, "IGT-SAS-TEST (pendiente)");
    assert.equal(managed.inputs.name.readOnly, true);
    assert.equal(managed.inputs.name.required, false);
    assert.equal(managed.inputs.name.placeholder, "Se asignará automáticamente");
    assert.equal(managed.inputs.serial_number.readOnly, true);
    assert.equal(managed.getValues().zone,"");
    assert.equal(managed.form.checkValidity(),false);
    managed.inputs.zone.value = "A";
    assert.equal(managed.form.checkValidity(), true);
    const assigned = new GatewayMachineForm({ machine_name: "IGT-SAS-TEST", provisioning: { report: { identity: { serialNumber: "SAS-TEST", manufacturer: "IGT" } } } });
    assert.equal(assigned.getValues().name, "IGT-SAS-TEST");
    const draft = new GatewayMachineForm({ id: 2, provisioning: { report: null } });
    draft.inputs.zone.value = "B";
    draft.inputs.manufacturer.value = "Novomatic capturado";
    draft.inputs.manufacturer.dispatchEvent(new dom.window.Event("input"));
    const provisioning = {
        suggestedMachineName: "NOVOMATIC-000013E91879",
        requiresTransfer: true,
        report: { identity: { serialNumber: "000013E91879", manufacturer: "Novomatic", model: "Modelo detectado" } },
    };
    draft.updateGateway({ id: 2, provisioning });
    assert.equal(draft.inputs.name.value, "NOVOMATIC-000013E91879 (pendiente)");
    assert.equal(draft.inputs.serial_number.value, "000013E91879");
    assert.equal(draft.inputs.serial_number.readOnly, true);
    assert.equal(draft.inputs.manufacturer.value, "Novomatic capturado");
    assert.equal(draft.inputs.zone.value, "B");
    assert.equal(draft.inputs.model.value, "Modelo detectado");
    assert.equal(draft.saveButton.disabled, true);
    assert.equal(draft.transferInstruction.hidden, false);
    assert.match(draft.transferInstruction.textContent, /Aún no puede preparar el traslado/);
    draft.updateGateway({ id: 2, provisioning: { ...provisioning, report: { ...provisioning.report, transferSafe: true } } });
    assert.match(draft.transferInstruction.textContent, /Preparar traslado \(conservar historial\)/);
    assert.equal(draft.saveButton.disabled, true);
    draft.inputs.model.value = "";
    draft.inputs.model.dispatchEvent(new dom.window.Event("input"));
    draft.updateGateway({ id: 2, provisioning: { ...provisioning, requiresTransfer: false, transfer: { id: 1 } } });
    assert.equal(draft.inputs.model.value, "");
    assert.equal(draft.inputs.zone.value, "B");
    assert.equal(draft.inputs.manufacturer.value, "Novomatic capturado");
    assert.equal(draft.saveButton.disabled, false);
    assert.equal(draft.transferInstruction.hidden, true);
    draft.setSaving(true);
    draft.updateGateway({ id: 2, provisioning: { ...provisioning, requiresTransfer: false, transfer: { id: 1 } } });
    assert.equal(draft.saveButton.disabled, true);
    draft.setSaving(false);
    assert.equal(draft.saveButton.disabled, false);
    console.log("Formulario DOM: campos vacíos, cuatro obligatorios, modelo opcional, ayuda popup y edición correctos.");
    dom.window.close();
})().catch(error => { console.error(error); process.exitCode=1; });
