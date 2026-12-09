"use strict";
const fs=require("node:fs"),path=require("node:path"),{createHash,randomUUID}=require("node:crypto");
const {readCredential}=require("./preparar-microsd.cjs");
const hash=v=>createHash("sha256").update(v).digest("hex");
const args=process.argv.slice(2),apply=args.includes("--aplicar"),at=args.indexOf("--bootfs");
try{
    if(at<0||!args[at+1])throw Error("Indica --bootfs D:\\");
    const root=fs.realpathSync(args[at+1]);
    if(process.platform==="win32"&&(!/^[A-Z]:\\$/i.test(root)||root.toUpperCase()===(process.env.SystemDrive||"C:").toUpperCase()+"\\"))throw Error("Selecciona sólo bootfs.");
    const cred=readCredential(path.join(root,"casino-node.env"),{acceptedVersions:["2.0.0-rc.4"]});if(cred.deviceId!=="raspberry-casino-003")throw Error("No corresponde a la Raspberry 003.");
    const previous=path.join(root,"casino-parche-perifericos","new"),newFolder=path.join(root,"casino-parche-perifericos-p2"),statusFile=path.join(root,"casino-ip-estado.sh"),status=fs.readFileSync(statusFile,"utf8"),updated=fs.readFileSync(path.join(__dirname,"casino-ip-estado.sh"),"utf8").replace(/\r\n/g,"\n");
    if(hash(Buffer.from(status.replace(/\r\n/g,"\n")))!=="90fda1f782a3ce161eb858c0ea780e9717b56d806f38515740615f3ee1b6c9fe")throw Error("Pantalla P1 no reconocida.");
    if(fs.existsSync(newFolder)||fs.existsSync(statusFile+".antes-rfid-p2"))throw Error("Existe un parche P2 previo; no se sobrescribe.");
    const files={"gateway/provisioning/hardware.service.js":"49cfa260d82f0fa297126b7dfbf9e608bdfd422783503f00c91e42caeeb9adb3","gateway/provisioning/provisioning.service.js":"ae408b185bf8a2a3d37ff8609f44b87f2c95b9e8d2b1d77816617d4d0a1b856d"};
    const sums=[];for(const [file,expected] of Object.entries(files)){const a=fs.readFileSync(path.join(previous,file)),b=fs.readFileSync(path.join(__dirname,"..","casino-node",file));if(hash(a)!==expected||a.equals(b))throw Error("Archivos P1/P2 no reconocidos: "+file);sums.push(hash(b)+"  "+file);}
    if(apply){
        fs.mkdirSync(newFolder);
        for(const file of Object.keys(files))for(const [kind,source] of [["old",previous],["new",path.join(__dirname,"..","casino-node")]]){const destination=path.join(newFolder,kind,file);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(source,file),destination);}
        fs.writeFileSync(path.join(newFolder,"SHA256SUMS"),sums.join("\n")+"\n");
        const script=fs.readFileSync(path.join(__dirname,"casino-parche-perifericos-usuario.sh"),"utf8").replace(/\r\n/g,"\n").replace("patch=/boot/firmware/casino-parche-perifericos","patch=/boot/firmware/casino-parche-perifericos-p2").replace(".perifericos-rc4-p1",".perifericos-rc4-p2").replace("scripts/labwc_calibration.py ","");
        fs.writeFileSync(path.join(newFolder,"aplicar-usuario.sh"),script);
        fs.writeFileSync(statusFile+".antes-rfid-p2",status,{flag:"wx"});const staging=statusFile+`.${randomUUID()}.tmp`;fs.writeFileSync(staging,updated,{flag:"wx"});fs.renameSync(staging,statusFile);
        if(fs.readFileSync(statusFile,"utf8")!==updated)throw Error("No se pudo verificar la pantalla.");
    }
    console.log(JSON.stringify({deviceId:cred.deviceId,files:Object.keys(files),apply,verified:true}));
}catch(error){console.error(error.message);process.exitCode=1;}
