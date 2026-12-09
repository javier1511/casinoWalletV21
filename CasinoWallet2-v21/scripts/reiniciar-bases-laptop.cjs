"use strict";
// Reinicio local explícito: únicamente las bases operativas conocidas de
// CasinoWallet y del laboratorio 003. Conserva respaldos SQLite verificables.
const fs=require("node:fs");
const path=require("node:path");
const Database=require("../backend/node_modules/better-sqlite3");
const root=path.resolve(__dirname,".."),data=path.join(root,"data");
const config=JSON.parse(fs.readFileSync(path.join(root,"backend/database.config.json"),"utf8"));
if(config.schemaVersion!==20 || typeof config.path!=="string") throw Error("Selección de base no reconocida.");
const selected=path.resolve(root,"backend",config.path);
const lab=path.join(data,"provisioning-lab-003","data");
const roots=[selected,path.join(data,"casino_v20.sqlite"),path.join(data,"gateway-registry.sqlite"),path.join(lab,"casino-prueba.sqlite"),path.join(lab,"gateway-registry.sqlite")];
const inside=p=>path.resolve(p).startsWith(data+path.sep);
const files=[...new Set(roots.flatMap(p=>[p,p+".audit.sqlite"]))].filter(p=>fs.existsSync(p));
if(!inside(selected)||files.some(p=>!inside(p)||!fs.lstatSync(p).isFile()||!inside(fs.realpathSync(p)))) throw Error("Ruta de base fuera del espacio de trabajo; se detiene.");
const relative=p=>path.relative(data,p);
const apply=process.argv.includes("--aplicar");
const main=async()=>{
    console.log(JSON.stringify({selected:relative(selected),files:files.map(relative),apply},null,2));
    if(!apply) return;
    if(!files.length) throw Error("No se encontraron bases para reiniciar.");
    const backup=path.join(data,`respaldo-reinicio-${new Date().toISOString().replace(/[:.]/g,"-")}`);
    fs.mkdirSync(backup);
    for(const source of files){
        const destination=path.join(backup,relative(source));
        fs.mkdirSync(path.dirname(destination),{recursive:true});
        const original=new Database(source,{readonly:true,fileMustExist:true});
        try {await original.backup(destination);} finally {original.close();}
        const copy=new Database(destination,{readonly:true,fileMustExist:true});
        try {if(copy.pragma("quick_check",{simple:true})!=="ok") throw Error("Respaldo SQLite no válido: "+relative(source));} finally{copy.close();}
    }
    fs.writeFileSync(path.join(backup,"manifest.json"),JSON.stringify({files:files.map(relative),createdAt:new Date().toISOString()},null,2));
    // No se borra ningún dato hasta que TODOS los respaldos fueron verificados.
    for(const source of files){
        for(const p of [source,source+"-wal",source+"-shm",source+"-journal"]){
            if(fs.existsSync(p)){
                if(!inside(p)||!inside(fs.realpathSync(p))||!fs.lstatSync(p).isFile()) throw Error("Archivo auxiliar fuera de alcance.");
                fs.unlinkSync(p);
            }
        }
    }
    console.log(JSON.stringify({reset:true,backupsVerified:files.length,backup:relative(backup)},null,2));
};
main().catch(error=>{console.error(error.message);process.exitCode=1;});
