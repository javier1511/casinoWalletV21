/* Trabajador de prueba: sólo admite SQLite aislada y activa el guard del proyecto. */
if(process.env.CASINO_FINANCIAL_TEST!=='1')throw Error('QA_ISOLATED_DATABASE_REQUIRED');
const {default:db}=await import('../src/database/db.js');
const {registerPromotionWagerProgress}=await import('../src/promotions/promotionWagerProgress.service.js');
const {reserveLockedLoad}=await import('../src/promotions/replay/promotionReplay.service.js');
let response;
try{
    const [operation,id]=process.argv.slice(2);
    if(operation==='progress')response=registerPromotionWagerProgress({sessionId:9,promotionId:1,attributedAmount:20,principalAmount:0,lockedAmount:20,coinInEnd:12000,accountingValue:0.01,evidenceSource:'VERIFIED_METER_ATTRIBUTION'});
    else if(operation==='reserve')response=db.transaction(()=>reserveLockedLoad({session:db.prepare('SELECT * FROM machine_sessions WHERE id=9').get(),loadId:Number(id),amount:40})).immediate();
    else throw Error('UNKNOWN_TEST');
    response={ok:true,result:response};
}catch(error){response={ok:false,code:error.code,message:error.message};}
finally{db.close();}
console.log('QA_RESULT:'+JSON.stringify(response));
