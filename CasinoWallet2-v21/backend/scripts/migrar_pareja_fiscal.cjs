"use strict";

// Migración fiscal explícita de la pareja seleccionada, siempre por copia.
// Ejecutar con el backend detenido. --prepare no cambia el selector; --activate
// exige que la pareja original permanezca intacta y la copia esté verificada.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");
const dotenv = require("dotenv");
const backend = path.resolve(__dirname,"..");
const root = path.resolve(backend,"..");
const dataRoot = fs.realpathSync(path.join(root,"data"));
const selection = path.join(backend,"database.config.json");
const importAt = filename => import(pathToFileURL(filename).href);
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const meta = (db,key) => db.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(key);
const integrity = db => db.pragma("integrity_check",{simple:true}) === "ok" && db.pragma("foreign_key_check").length === 0;
const check = (condition,message) => { if(!condition) throw new Error(message); };
const walEmpty = file => !fs.existsSync(file+"-wal") || fs.statSync(file+"-wal").size === 0;
const selected = () => {
    const raw=fs.readFileSync(selection,"utf8"), parsed=JSON.parse(raw);
    check(parsed.schemaVersion===20,"Selector inválido");
    const file=fs.realpathSync(path.resolve(backend,parsed.path));
    check(file.startsWith(dataRoot+path.sep),"Origen fuera de data");
    return {raw,file,audit:fs.realpathSync(file+".audit.sqlite")};
};
const targetDir = value => {
    const target=path.resolve(value);
    check(path.dirname(target)===dataRoot && path.basename(target).startsWith("migracion-fiscal-"),"Indica un directorio migracion-fiscal-... nuevo dentro de data");
    return target;
};
const currentRevisions = async () => {
    const {readSchema,readAuditSchema,schemaRevision}=await importAt(path.join(backend,"src/database/schemaDefinition.js"));
    return {schemaRevision:schemaRevision(readSchema()),auditSchemaRevision:schemaRevision(readAuditSchema())};
};
const sameRevisions=(a,b)=>a.schemaRevision===b.schemaRevision&&a.auditSchemaRevision===b.auditSchemaRevision;

async function publishAuditCopy(directory,target,instance) {
    // Abrir la copia con configuración propia. No copiar .env ni iniciar
    // HTTP, cierres automáticos, promociones o trabajadores de operación.
    const runtime=fs.mkdtempSync(path.join(directory,"runtime-"));
    fs.cpSync(path.join(backend,"src"),path.join(runtime,"src"),{recursive:true});
    fs.copyFileSync(path.join(backend,"package.json"),path.join(runtime,"package.json"));
    fs.symlinkSync(path.join(backend,"node_modules"),path.join(runtime,"node_modules"),process.platform==="win32"?"junction":"dir");
    fs.writeFileSync(path.join(runtime,"database.config.json"),JSON.stringify({schemaVersion:20,path:target})+"\n",{flag:"wx",mode:0o600});
    dotenv.config({path:path.join(backend,".env"),quiet:true});
    check(process.env.CASINO_FINANCIAL_TEST!=="1" && process.env.CASINO_ALLOW_CREATE_DB!=="1","No se puede migrar una pareja operativa en modo de prueba");
    const db=(await importAt(path.join(runtime,"src/database/db.js"))).default;
    try {
        check(meta(db,"instance_id")===instance,"La publicación no abrió la copia autorizada");
        const {runAuditSync}=await importAt(path.join(runtime,"src/audit/auditSyncRunner.js"));
        const result=await runAuditSync(null,{automatic:true});
        check(result.sourceInstanceId===instance,"Publicación B de otra instancia");
        return result;
    } finally {db.close();}
}

async function prepare(directory) {
    directory=targetDir(directory);
    check(!fs.existsSync(directory),"El destino ya existe; no se sobrescribe");
    const source=selected();
    check(walEmpty(source.file)&&walEmpty(source.audit),"Detén el backend y verifica que ambas bases estén en reposo");
    const sourceHashes=[hash(source.file),hash(source.audit)];
    const target=path.join(directory,"casino_v20.sqlite"),auditTarget=target+".audit.sqlite";
    const {migrateFiscalConfigurationRevision,FISCAL_CONFIGURATION_REVISIONS}=await importAt(path.join(backend,"src/database/migrations/fiscalConfigurationRevision.js"));
    check(sameRevisions(await currentRevisions(),FISCAL_CONFIGURATION_REVISIONS.to),"El esquema cambió nuevamente; revisar revisión antes de migrar");
    let a,b,c,d;
    try {
        a=new Database(source.file,{readonly:true,fileMustExist:true});b=new Database(source.audit,{readonly:true,fileMustExist:true});
        const instance=meta(a,"instance_id");
        check(instance===b.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get(),"A/B no son pareja");
        check(integrity(a)&&integrity(b),"Origen no íntegro");
        const versions=[a,b].map(db=>db.pragma("data_version",{simple:true}));
        fs.mkdirSync(directory,{mode:0o700});
        const incomplete=path.join(directory,"PREPARACION_INCOMPLETA.txt");
        fs.writeFileSync(incomplete,"No seleccionar: migración no verificada.\n",{flag:"wx",mode:0o600});
        await a.backup(target); await b.backup(auditTarget);
        check([a,b].every((db,i)=>db.pragma("data_version",{simple:true})===versions[i]),"El origen cambió durante la copia");
        a.close();a=null;b.close();b=null;
        c=new Database(target,{fileMustExist:true});d=new Database(auditTarget,{fileMustExist:true});
        const migration=migrateFiscalConfigurationRevision(c,d);
        const {initializeDatabase}=await importAt(path.join(backend,"src/database/initializeDatabase.js"));
        initializeDatabase(c);
        check(meta(c,"instance_id")===instance && integrity(c) && integrity(d),"Copia migrada no íntegra");
        c.close();c=null;d.close();d=null;
        const auditPublication=await publishAuditCopy(directory,target,instance);
        c=new Database(target,{readonly:true,fileMustExist:true});d=new Database(auditTarget,{readonly:true,fileMustExist:true});
        const auditProfile=d.prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton=1").pluck().get();
        check(auditProfile===12&&integrity(c)&&integrity(d),"Perfil B o integridad incorrectos tras publicación");
        check(meta(c,"instance_id")===instance && d.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get()===instance,"Identidad no conservada");
        check(sameRevisions(await currentRevisions(),migration.to),"El esquema cambió durante la preparación");
        check(selected().raw===source.raw && [hash(source.file),hash(source.audit)].every((value,i)=>value===sourceHashes[i])&&walEmpty(source.file)&&walEmpty(source.audit),"El origen o selector cambió; copia no aprobada");
        const report={estado:"PREPARADA_NO_ACTIVADA",createdAt:new Date().toISOString(),instance,source:{...source,hashes:sourceHashes},target,auditTarget,migration,auditPublication,auditProfile};
        fs.writeFileSync(path.join(directory,"preparacion.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
        fs.unlinkSync(incomplete);
        return {estado:report.estado,instance,target,auditTarget,migration:report.migration,auditProfile,auditPublication};
    } finally {for(const db of [a,b,c,d])if(db?.open)db.close();}
}

async function activate(directory) {
    directory=targetDir(directory);
    check(!fs.existsSync(path.join(directory,"PREPARACION_INCOMPLETA.txt")),"No activar una preparación incompleta");
    const report=JSON.parse(fs.readFileSync(path.join(directory,"preparacion.json"),"utf8"));
    check(report.estado==="PREPARADA_NO_ACTIVADA","La copia no fue preparada");
    const source=selected();
    check(source.raw===report.source.raw&&source.file===report.source.file&&source.audit===report.source.audit&&walEmpty(source.file)&&walEmpty(source.audit),"El selector u origen cambió después de preparar");
    check([hash(source.file),hash(source.audit)].every((value,i)=>value===report.source.hashes[i]),"Origen modificado después de preparar");
    const target=fs.realpathSync(path.join(directory,"casino_v20.sqlite")),auditTarget=fs.realpathSync(target+".audit.sqlite");
    check(target===report.target&&auditTarget===report.auditTarget&&sameRevisions(await currentRevisions(),report.migration.to),"Destino o revisión no coincide");
    const a=new Database(target,{readonly:true,fileMustExist:true}),b=new Database(auditTarget,{readonly:true,fileMustExist:true});
    try {
        check(integrity(a)&&integrity(b)&&meta(a,"instance_id")===report.instance&&meta(a,"schema_revision")===report.migration.to.schemaRevision&&meta(a,"audit_schema_revision")===report.migration.to.auditSchemaRevision,"Copia A no coincide");
        check(b.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get()===report.instance&&b.prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton=1").pluck().get()===12,"Copia B no coincide");
    } finally {a.close();b.close();}
    const stamp=new Date().toISOString().replace(/[:.]/g,"-");
    const backup=selection+"."+stamp+".bak";
    fs.copyFileSync(selection,backup,fs.constants.COPYFILE_EXCL);
    const next=selection+".migracion-"+stamp+".tmp";
    fs.writeFileSync(next,JSON.stringify({schemaVersion:20,path:path.relative(backend,target).split(path.sep).join("/")},null,4)+"\n",{flag:"wx",mode:0o600});
    fs.renameSync(next,selection);
    const result={estado:"ACTIVADA",instance:report.instance,target,auditTarget,respaldoSelector:backup,origenConservado:source.file,fecha:new Date().toISOString()};
    fs.writeFileSync(path.join(directory,"activacion.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
    return result;
}

const [action,directory,...extra]=process.argv.slice(2);
if(!directory||extra.length||!["--prepare","--activate"].includes(action)) {
    console.error("Uso (backend detenido): node backend/scripts/migrar_pareja_fiscal.cjs --prepare|--activate data/migracion-fiscal-...");process.exitCode=1;
}else (action==="--prepare"?prepare(directory):activate(directory)).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error("MIGRACIÓN NO APROBADA:",error.message);process.exitCode=1;});
