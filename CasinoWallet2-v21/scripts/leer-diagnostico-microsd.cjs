"use strict";
// Lector mínimo, exclusivamente de sólo lectura, para los logs del montaje
// ext4 de una microSD propia que Windows no monta. No lee credenciales.
const fs=require("node:fs");
const [device,offsetArg,sizeArg]=process.argv.slice(2);
if(!/^\\\\\.\\PhysicalDrive[1-9]\d*$/i.test(device??"")) throw Error("Se requiere el disco físico USB verificado, nunca el disco de sistema.");
const partition=Number(offsetArg),partitionSize=Number(sizeArg);
if(!Number.isSafeInteger(partition)||partition<512||partition%512||!Number.isSafeInteger(partitionSize)||partitionSize<4096)throw Error("Partición inválida");
const fd=fs.openSync(device,"r");
try{
    const read=(position,length)=>{
        if(!Number.isSafeInteger(position)||position<0||length<0||position+length>partitionSize)throw Error("Lectura fuera de la partición");
        const aligned=Math.floor(position/512)*512,end=Math.ceil((position+length)/512)*512,buffer=Buffer.alloc(end-aligned);
        const count=fs.readSync(fd,buffer,0,buffer.length,partition+aligned);if(count!==buffer.length)throw Error("Lectura incompleta");
        return buffer.subarray(position-aligned,position-aligned+length);
    };
    const sb=read(1024,1024);if(sb.readUInt16LE(56)!==0xef53)throw Error("No es ext4");
    const blockSize=1024*(2**sb.readUInt32LE(24)),perGroup=sb.readUInt32LE(40),inodeSize=sb.readUInt16LE(88),descSize=Math.max(sb.readUInt16LE(254),32);
    if(![1024,2048,4096].includes(blockSize)||!perGroup||inodeSize<128||descSize>128)throw Error("Formato ext4 no admitido");
    const gdt=(blockSize===1024?2:1)*blockSize;
    const inode=n=>{if(!Number.isSafeInteger(n)||n<1)throw Error("Inode inválido");const group=Math.floor((n-1)/perGroup),index=(n-1)%perGroup,desc=read(gdt+group*descSize,descSize);const table=desc.readUInt32LE(8)+(descSize>=64?desc.readUInt32LE(40)*2**32:0);return read(table*blockSize+index*inodeSize,inodeSize);};
    const extents=(node,depth=0)=>{
        if(node.readUInt16LE(0)!==0xf30a||depth>5)throw Error("Extents no admitidos");
        const count=node.readUInt16LE(2),level=node.readUInt16LE(6);if(count>Math.floor((node.length-12)/12))throw Error("Extents inválidos");
        const out=[];for(let i=0;i<count;i++){const pos=12+i*12;if(level){const leaf=node.readUInt32LE(pos+4)+node.readUInt16LE(pos+8)*2**32;out.push(...extents(read(leaf*blockSize,blockSize),depth+1));}else{const length=node.readUInt16LE(pos+4),start=node.readUInt32LE(pos+8)+node.readUInt16LE(pos+6)*2**32;out.push({logical:node.readUInt32LE(pos),length:length>32768?length-32768:length,start,unwritten:length>32768});}}
        return out;
    };
    const bytes=(n,max=2*1024*1024)=>{const info=inode(n),size=info.readUInt32LE(4)+(info.readUInt32LE(108)*2**32);if(size>max)throw Error("Archivo demasiado grande para diagnóstico");const out=Buffer.alloc(size);for(const extent of extents(info.subarray(40,100))){const pos=extent.logical*blockSize,len=Math.min(extent.length*blockSize,size-pos);if(len>0&&!extent.unwritten)read(extent.start*blockSize,len).copy(out,pos);}return out;};
    const lookup=(dir,name)=>{const data=bytes(dir);for(let i=0;i+8<=data.length;){const n=data.readUInt32LE(i),len=data.readUInt16LE(i+4),size=data[i+6];if(len<8||i+len>data.length||size>len-8)break;if(n&&data.subarray(i+8,i+8+size).toString()===name)return n;i+=len;}return null;};
    const allowed=["/home/casino/.local/state/casinowallet-perifericos/pantalla.log","/opt/casino-node/data/configuracion-pantalla.json","/opt/casino-node/data/calibration-request.json","/opt/casino-node/data/display-calibration.json","/etc/polkit-1/rules.d/10-casinowallet-rfid-1000.rules","/home/casino/.config/labwc/rc.xml","/etc/xdg/labwc/rc.xml","/var/log/cloud-init-output.log","/var/lib/casino-node-perifericos-rc4-p1","/opt/casino-node/scripts/labwc_calibration.py","/opt/casino-node/gateway/provisioning/hardware.service.js","/opt/casino-node/gateway/provisioning/provisioning.service.js"];
    for(const file of allowed){try{let n=2;for(const part of file.split("/").filter(Boolean)){n=lookup(n,part);if(!n)break;}if(!n){console.log(`${file}: no existe`);continue;}console.log(file+":");if(file.startsWith("/var/lib/")){console.log("Existe");continue;}const content=bytes(n);if(/\.(py|js)$/.test(file)){console.log("SHA256: "+require("node:crypto").createHash("sha256").update(content).digest("hex"));continue;}const log=content.toString("utf8");if(file.endsWith("rc.xml")){console.log("Raiz XML: "+(log.replace(/<\?xml[^>]*\?>/g,"").replace(/<!--[\s\S]*?-->/g,"").match(/<([\w:-]+)(?:\s|>)/)?.[1]??"desconocida"));console.log("Secciones libinput: "+(log.match(/<libinput(?:\s|>)/g)||[]).length);}else console.log(log.split(/\r?\n/).filter(line=>!/(?:GATEWAY_SHARED_SECRET|JWT_SECRET|passwd|password|authorization:\s*bearer)/i.test(line)&&(!file.endsWith("cloud-init-output.log")||/casino-parche|perifericos|Archivo local diferente|Instalacion previa|credencial no coincide|runcmd|scripts-user|Cloud-init.*finished/i.test(line))).slice(-35).join("\n"));}catch(error){console.log(`${file}: ${error.message}`);}}
}finally{fs.closeSync(fd);}
