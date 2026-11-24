/* =========================================================
   REGISTRO DE COBERTURA COMBINATORIA
   Ejecuta todos los casos de una matriz aunque alguno falle.
   Conserva cantidades y contraejemplos; no toca datos operativos.
========================================================= */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
export function createAudit(name) {
    const report = { name, cases: 0, passed: 0, failed: 0, groups: {}, failures: [], startedAt: new Date().toISOString() };
    function record(group, details, error) {
        report.cases++;
        const item = report.groups[group] ||= {cases:0, passed:0, failed:0};
        item.cases++;
        if (!error) { report.passed++; item.passed++; }
        else {
            report.failed++; item.failed++;
            if (report.failures.length < 100) report.failures.push({group,details,message:error.message,stack:error.stack});
        }
    }
    return {
        report,
        check(group, details, callback) {
            try { callback(); record(group, details); } catch(error) { record(group, details, error); }
        },
        async checkAsync(group, details, callback) {
            try { await callback(); record(group, details); } catch(error) { record(group, details, error); }
        },
        assertGroup(group) { assert.equal(report.groups[group]?.failed || 0, 0, JSON.stringify(report.failures.filter(x=>x.group===group).slice(0,3))); },
        save() {
            report.finishedAt = new Date().toISOString();
            const directory = process.env.QA_OUT || path.resolve('qa-results');
            fs.mkdirSync(directory, {recursive:true});
            fs.writeFileSync(path.join(directory, name+'.json'), JSON.stringify(report,null,2));
        }
    };
}
