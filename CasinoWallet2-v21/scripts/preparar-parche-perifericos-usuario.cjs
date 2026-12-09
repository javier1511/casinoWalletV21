"use strict";
const fs=require("node:fs"),path=require("node:path"),{createHash,randomUUID}=require("node:crypto");
const {readCredential}=require("./preparar-microsd.cjs");
const args=process.argv.slice(2),apply=args.includes("--aplicar"),at=args.indexOf("--bootfs");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
try{
    if(at<0||!args[at+1])throw Error("Indica --bootfs D:\\");
    const root=fs.realpathSync(args[at+1]);
    if(process.platform==="win32"&&(!/^[A-Z]:\\$/i.test(root)||root.toUpperCase()===(process.env.SystemDrive||"C:").toUpperCase()+"\\"))throw Error("Selecciona sólo bootfs.");
    const credential=readCredential(path.join(root,"casino-node.env"),{acceptedVersions:["2.0.0-rc.4"]});
    if(credential.deviceId!=="raspberry-casino-003")throw Error("No corresponde a la Raspberry verificada.");
    const folder=path.join(root,"casino-parche-perifericos"),statusFile=path.join(root,"casino-ip-estado.sh");
    const original=fs.readFileSync(statusFile,"utf8"),current=fs.readFileSync(path.join(__dirname,"casino-ip-estado.sh"),"utf8").replace(/\r\n/g,"\n");
    if(hash(Buffer.from(original.replace(/\r\n/g,"\n")))!=="a95dbaaa9c3993616efffba26ae1aceba816e27f28a174087715a9cd86ee5fd8" && original!==current)throw Error("La pantalla existente no coincide con la versión revisada.");
    const installer=fs.readFileSync(path.join(__dirname,"casino-parche-perifericos-usuario.sh"),"utf8").replace(/\r\n/g,"\n");
    const target=path.join(folder,"aplicar-usuario.sh");
    if(fs.existsSync(target)&&fs.readFileSync(target,"utf8")!==installer)throw Error("Existe otra actualización; se conserva.");
    for(const file of ["scripts/labwc_calibration.py","gateway/provisioning/hardware.service.js","gateway/provisioning/provisioning.service.js"]){const actual=fs.readFileSync(path.join(folder,"new",file)),expected=fs.readFileSync(path.join(__dirname,"..","casino-node",file));if(!actual.equals(expected))throw Error("El parche ya preparado no coincide: "+file);}
    const userFile=path.join(root,"user-data"),user=fs.readFileSync(userFile,"utf8"),backup=userFile+".antes-parche-perifericos";
    const before=fs.readFileSync(backup,"utf8");
    const normalized=s=>s.replace(/\r\n/g,"\n");
    const stripped=normalized(user).replace(/^\s*# CASINO PARCHE PERIFERICOS RC4 P1\n[ \t]*- \["\/usr\/bin\/bash","\/boot\/firmware\/casino-parche-perifericos\/instalar\.sh"\]\n?/m,"\n");
    if(stripped.trimEnd()!==normalized(before).trimEnd()&&normalized(user)!==normalized(before))throw Error("Configuración de arranque distinta. No se modifica.");
    if(apply){
        if(!fs.existsSync(target))fs.writeFileSync(target,installer,{flag:"wx"});
        if(original!==current){const previous=statusFile+".antes-parche-usuario";if(fs.existsSync(previous))throw Error("Ya existe un respaldo distinto de estado.");fs.writeFileSync(previous,original,{flag:"wx"});const temp=statusFile+`.${randomUUID()}.tmp`;fs.writeFileSync(temp,current,{flag:"wx"});fs.renameSync(temp,statusFile);}
        if(user!==before){const temp=userFile+`.${randomUUID()}.tmp`;fs.writeFileSync(temp,before,{flag:"wx"});fs.renameSync(temp,userFile);}
        if(fs.readFileSync(statusFile,"utf8")!==current||fs.readFileSync(target,"utf8")!==installer||fs.readFileSync(userFile,"utf8")!==before)throw Error("No se pudo verificar el cambio.");
    }
    console.log(JSON.stringify({deviceId:credential.deviceId,apply,method:"sesion grafica cuenta casino",verified:true}));
}catch(error){console.error(error.message);process.exitCode=1;}
