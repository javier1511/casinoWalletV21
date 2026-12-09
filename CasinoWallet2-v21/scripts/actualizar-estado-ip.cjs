"use strict";
// Recuperación exclusiva de una microSD de laboratorio que ya inició sin una
// credencial. Vuelve a ejecutar su configuración original con el nuevo estado IP.
const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {appendFirstBoot,prepareMicrosd}=require("./preparar-microsd.cjs");

function updateIpStatus({bootfs,account="casino",apply=false,allowDirectory=false}) {
    const plan=prepareMicrosd({bootfs,account,allowDirectory});
    const root=plan.root;
    const userFile=path.join(root,"user-data"), metaFile=path.join(root,"meta-data");
    const user=fs.readFileSync(userFile,"utf8"), meta=fs.readFileSync(metaFile,"utf8");
    if(fs.existsSync(path.join(root,"casino-node.env"))) throw Error("La tarjeta ya tiene credencial. No se vuelve a ejecutar cloud-init.");
    if(!user.includes("# BEGIN CASINOWALLET FIRSTBOOT")) throw Error("No es una tarjeta de laboratorio previamente preparada.");
    const backupUser=userFile+".antes-estado-ip",backupMeta=metaFile+".antes-estado-ip";
    const upgraded=appendFirstBoot(user,account,{upgradeStatus:true});
    const instances=meta.split(/\r?\n/).filter(line=>/^instance[-_]id\s*:/.test(line));
    if(instances.length!==1 || !/^instance[-_]id\s*:\s*[^#\s]+\s*$/.test(instances[0])) throw Error("meta-data no tiene un instance-id simple reconocido; no se cambia.");
    const already=instances[0].includes("casino-ip-estado-");
    if(already){
        if(!fs.existsSync(backupUser)||!fs.existsSync(backupMeta)||upgraded!==user) throw Error("Estado de actualización inconsistente; se conservan los archivos.");
        return {...plan,apply,updated:true,already:true};
    }
    if(upgraded===user && !fs.existsSync(backupUser)) throw Error("La tarjeta ya incluye el estado IP inicial. No hace falta rearmar cloud-init.");
    if(fs.existsSync(backupUser) && appendFirstBoot(fs.readFileSync(backupUser,"utf8"),account,{upgradeStatus:true})!==upgraded) throw Error("Existe otro respaldo de user-data; no se sobrescribe.");
    if(fs.existsSync(backupMeta) && fs.readFileSync(backupMeta,"utf8")!==meta) throw Error("Existe otro respaldo de meta-data; no se sobrescribe.");
    if(!apply) return {...plan,apply,updated:false,reactivateCloudInit:true};
    prepareMicrosd({bootfs,account,allowDirectory,apply:true});
    const nextMeta=meta.replace(/^(instance[-_]id)\s*:[^\r\n]*/m,(_line,key)=>`${key}: casino-ip-estado-${randomUUID()}`);
    if(!fs.existsSync(backupUser)) fs.writeFileSync(backupUser,user,{flag:"wx"});
    if(!fs.existsSync(backupMeta)) fs.writeFileSync(backupMeta,meta,{flag:"wx"});
    for(const [file,content] of [[userFile,upgraded],[metaFile,nextMeta]]){
        const temporary=file+`.${randomUUID()}.tmp`;
        fs.writeFileSync(temporary,content,{flag:"wx"});
        fs.renameSync(temporary,file);
        if(fs.readFileSync(file,"utf8")!==content) throw Error("No se verificó la actualización.");
    }
    return {...plan,apply,updated:true,reactivateCloudInit:true};
}

if(require.main===module){
    try{
        const args=process.argv.slice(2),options={};
        while(args.length){const key=args.shift();if(key==="--aplicar") options.apply=true;else if(key==="--bootfs") options.bootfs=args.shift();else if(key==="--usuario") options.account=args.shift();else throw Error("Opción desconocida.");}
        if(!options.bootfs) throw Error("Uso: node scripts/actualizar-estado-ip.cjs --bootfs D:\\ --usuario casino [--aplicar]");
        console.log(JSON.stringify(updateIpStatus(options),null,2));
    }catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={updateIpStatus};
