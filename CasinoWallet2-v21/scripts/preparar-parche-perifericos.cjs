"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {createHash,randomUUID}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const {readCredential,appendFirstBoot,configuredAccount}=require("./preparar-microsd.cjs");
const home=path.resolve(__dirname,"..");
const files=["scripts/labwc_calibration.py","gateway/provisioning/hardware.service.js","gateway/provisioning/provisioning.service.js"];
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const args=process.argv.slice(2),apply=args.includes("--aplicar"),at=args.indexOf("--bootfs");
try{
    if(at<0||!args[at+1])throw Error("Indica --bootfs D:\\");
    const root=fs.realpathSync(args[at+1]);
    if(process.platform==="win32"&&(!/^[A-Z]:\\$/i.test(root)||root.toUpperCase()===(process.env.SystemDrive||"C:").toUpperCase()+"\\"))throw Error("Selecciona sólo bootfs.");
    const credential=readCredential(path.join(root,"casino-node.env"),{acceptedVersions:["2.0.0-rc.4"]});
    if(credential.deviceId!=="raspberry-casino-003")throw Error("El parche actual es exclusivo de la Raspberry 003 verificada.");
    const userFile=path.join(root,"user-data"),metaFile=path.join(root,"meta-data"),user=fs.readFileSync(userFile,"utf8"),meta=fs.readFileSync(metaFile,"utf8");
    if(!configuredAccount(user,"casino")||!user.includes("# END CASINOWALLET FIRSTBOOT")||appendFirstBoot(user,"casino")!==user)throw Error("Configuración de tarjeta no reconocida.");
    if(user.includes("# CASINO PARCHE PERIFERICOS RC4 P1"))throw Error("El parche ya fue preparado.");
    const key=meta.match(/^(instance[-_]id)\s*:[^\r\n]*$/m);
    if(!key)throw Error("Identificador cloud-init no reconocido.");
    const folder=path.join(root,"casino-parche-perifericos");
    if(fs.existsSync(folder)||fs.existsSync(userFile+".antes-parche-perifericos")||fs.existsSync(metaFile+".antes-parche-perifericos"))throw Error("Ya existe otra revisión de periféricos; no se sobrescribe.");
    const archive=path.join(home,"casino-node-v2.0.0-rc.4.zip");
    if(hash(fs.readFileSync(archive))!=="adb3c1d4e82390a49a9e289a135ab83d59e7c291e383afa41f6d583369822d4d")throw Error("Paquete RC4 no reconocido.");
    const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"casino-perifericos-"));
    try{
        const result=spawnSync(process.platform==="win32"?"tar.exe":"tar",["-xf",archive,"-C",temporary],{encoding:"utf8"});if(result.status!==0)throw Error("No se pudo extraer el paquete original.");
        const original=path.join(temporary,"casino-node"),replacement=path.join(home,"casino-node"),sums=[];
        for(const file of files){
            const old=fs.readFileSync(path.join(original,file)),card=fs.readFileSync(path.join(root,"casino-node",file)),next=fs.readFileSync(path.join(replacement,file));
            if(!old.equals(card))throw Error("El archivo original de la tarjeta es diferente: "+file);
            if(old.equals(next))throw Error("No hay corrección en "+file);
            sums.push(hash(next)+"  "+file);
        }
        if(!apply){console.log(JSON.stringify({deviceId:credential.deviceId,ip:credential.ip,files,apply:false}));process.exitCode=0;}
        else{
            fs.mkdirSync(folder);
            for(const file of files)for(const [label,source] of [["old",original],["new",replacement]]){const dest=path.join(folder,label,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(source,file),dest);}
            fs.writeFileSync(path.join(folder,"SHA256SUMS"),sums.join("\n")+"\n");
            fs.writeFileSync(path.join(folder,"instalar.sh"),fs.readFileSync(path.join(__dirname,"casino-parche-perifericos.sh"),"utf8").replace(/\r\n/g,"\n"));
            const updated=user.replace(/^([ \t]*)# END CASINOWALLET FIRSTBOOT[ \t]*$/m,(line,indent)=>line+"\n"+indent+"# CASINO PARCHE PERIFERICOS RC4 P1\n"+indent+`- ${JSON.stringify(["/usr/bin/bash","/boot/firmware/casino-parche-perifericos/instalar.sh"])}`);
            if(updated===user)throw Error("No se pudo añadir el paso de mantenimiento.");
            const nextMeta=meta.replace(/^(instance[-_]id)\s*:[^\r\n]*/m,(_line,name)=>`${name}: casino-perifericos-${randomUUID()}`);
            fs.writeFileSync(userFile+".antes-parche-perifericos",user,{flag:"wx"});fs.writeFileSync(metaFile+".antes-parche-perifericos",meta,{flag:"wx"});
            for(const [file,content] of [[userFile,updated],[metaFile,nextMeta]]){const staging=file+`.${randomUUID()}.tmp`;fs.writeFileSync(staging,content,{flag:"wx"});fs.renameSync(staging,file);if(fs.readFileSync(file,"utf8")!==content)throw Error("No se pudo verificar el parche.");}
            console.log(JSON.stringify({deviceId:credential.deviceId,ip:credential.ip,files,apply:true,verified:true}));
        }
    }finally{if(path.dirname(temporary)===os.tmpdir()&&path.basename(temporary).startsWith("casino-perifericos-"))fs.rmSync(temporary,{recursive:true,force:true});}
}catch(error){console.error(error.message);process.exitCode=1;}
