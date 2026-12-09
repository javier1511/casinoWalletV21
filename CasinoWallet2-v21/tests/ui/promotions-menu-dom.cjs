/* Carga la entrada del HTML real. API aislada; menú, formulario y modal reales. */
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../frontend');
const flush = () => new Promise(resolve => setImmediate(resolve));
(async () => {
    const dom = new JSDOM(fs.readFileSync(path.join(root, 'createPromotion.html'), 'utf8'), {url:'http://localhost/createPromotion.html', runScripts:'outside-only'});
    const window = dom.window;
    const document = window.document;
    window.localStorage.setItem('role','admin');
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    let calls = 0;
    let finish;
    window.testFetch = (url, options) => {
        if (url.endsWith('/days/operationDate')) {
            return Promise.resolve({ok:true,json:async()=>({business_date:'2026-11-05'})});
        }
        calls++;
        assert.equal(options.method, 'POST');
        const promotion = JSON.parse(options.body);
        assert.equal(promotion.amount, 100.25);
        assert.equal(promotion.template_only, true);
        assert.equal(promotion.status, 'draft');
        assert.equal(promotion.valid_from_date, '9999-12-31');
        assert.equal(promotion.valid_until_date, '9999-12-31');
        assert.equal(promotion.delivery_mode, 'rule_manual');
        return new Promise(resolve => { finish = resolve; });
    };
    const stubs = {
        'PageSession.js':'export {};',
        'RecoveryAlert.js':'export function attachRecoveryAlert() {}',
        'Auth.js':'export default class Auth { logout() {} }',
        'ApiFetch.js':'export const apiFetch = (...args) => globalThis.testFetch(...args);',
        'config.js':'export const API_URL = "http://localhost/api";'
    };
    const modules = new Map();
    const context = dom.getInternalVMContext();
    function load(filename) {
        if (modules.has(filename)) return modules.get(filename);
        const module = new vm.SourceTextModule(stubs[path.basename(filename)] ?? fs.readFileSync(filename,'utf8'), {
            context,
            identifier:filename,
            initializeImportMeta(meta) { meta.url = pathToFileURL(filename).href; }
        });
        modules.set(filename,module);
        return module;
    }
    const entry = document.querySelector('script[src="./createPromotion.js"]');
    assert.ok(entry, 'El HTML debe cargar la página');
    const module = load(path.resolve(root,entry.getAttribute('src')));
    await module.link((specifier, reference) => load(path.resolve(path.dirname(reference.identifier),specifier)));
    await module.evaluate();
    await flush();
    assert.match(document.querySelector('#promotion-operational-day').textContent,/2026-11-05/);
    const menu = document.querySelector('nav.menu');
    assert.ok(menu);
    assert.ok(menu.querySelector('[aria-current="page"]'));
    const groups = [...menu.querySelectorAll('.menu__group')];
    for (const group of groups) {
        const title = group.querySelector('.menu__title');
        const options = group.querySelector('.menu__options');
        const selected = Boolean(options.querySelector('[aria-current="page"]'));
        assert.equal(title.getAttribute('aria-expanded'), String(selected));
        assert.equal(options.inert, !selected);
        title.click();
        assert.equal(title.getAttribute('aria-expanded'), String(!selected));
        assert.equal(options.inert, selected);
        title.click();
        assert.equal(options.inert, !selected);
    }
    const toggle = document.querySelector('.mobile-menu-toggle');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));
    assert.equal(toggle.getAttribute('aria-expanded'),'false');
    toggle.click();
    document.body.dispatchEvent(new window.Event('pointerdown',{bubbles:true}));
    assert.equal(toggle.getAttribute('aria-expanded'),'false');
    const form=document.querySelector('#promotion-form');
    const submit = () => form.dispatchEvent(new window.Event('submit',{cancelable:true}));
    assert.equal(form.elements.valid_from_date,undefined);
    assert.equal(form.elements.valid_until_date,undefined);
    assert.equal(form.elements.name.value,'');
    assert.equal(form.elements.amount.value,'');
    submit(); await flush();
    assert.equal(calls,0);
    assert.ok(document.querySelector('.modal--active'));
    document.querySelector('.modal__button').click();
    function fill() {
        form.elements.name.value='Promoción de prueba';
        form.elements.amount.value='100.25';
        form.elements.description.value='Plantilla de beneficio';
    }
    fill(); submit(); submit();
    assert.equal(calls,1,'No duplica el envío');
    assert.equal(document.querySelector('#submit').disabled,true);
    finish({ok:true,json:async()=>({data:{promotion:{id:3,name:'Promoción de prueba'}}})}); await flush();
    assert.match(document.querySelector('.modal--active').textContent,/creada correctamente/);
    assert.match(document.querySelector('#page-status').textContent,/creada correctamente/);
    assert.equal(form.elements.name.value,'');
    assert.equal(form.elements.amount.value,'');
    assert.equal(form.elements.description.value,'');
    assert.equal(document.querySelector('#submit').disabled,false);
    assert.equal(document.querySelector('nav.menu'),menu);
    document.querySelector('.modal__button').click();
    fill(); submit();
    finish({ok:false,json:async()=>({message:'No se pudo guardar la promoción'})}); await flush();
    assert.match(document.querySelector('.modal--active').textContent,/No se pudo guardar/);
    assert.equal(form.elements.name.value,'Promoción de prueba');
    assert.equal(document.querySelector('#submit').disabled,false);
    assert.equal(document.querySelector('nav.menu'),menu);
    dom.window.close();
    console.log('OK: entrada HTML, menú, plantilla en borrador con vigencia en Campañas, validación, envío único, confirmación, error y conservación de datos.');
})().catch(error=>{console.error(error);process.exitCode=1;});
