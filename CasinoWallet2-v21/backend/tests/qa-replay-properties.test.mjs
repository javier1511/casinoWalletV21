/* =========================================================
   PRUEBAS GENERATIVAS REPRODUCIBLES DE LAS CINCO FUENTES
   Semilla fija. Se comparan apuestas/premios con un libro
   auxiliar independiente y se valida conservación en centavos.
========================================================= */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {createAudit} from './qa-support.mjs';
import {calculateReplayAttribution,validateReplayAllocation,REPLAY_SOURCES,emptySources,totalSources,toCents} from '../src/promotions/replay/promotionReplay.logic.js';
import {calculatePromotionWagerDelta} from '../src/promotions/promotionWagerProgress.logic.js';
const audit=createAudit('propiedades-carteras-wagering');
let seed=2601026;
function random(max){ seed=(1664525*seed+1013904223)>>>0;return seed%max; }
/* Libro de referencia: cada bolsa se consume en el orden descrito
   por la política; los premios se agregan después de la apuesta. */
function reference(loads,intervals){
    const p=emptySources(),w=emptySources(),bet=emptySources(),prize=emptySources();let last=null;
    for(let step=0;step<=intervals.length;step++){
        for(const load of loads.filter(x=>x.beforeInterval===step))p[load.source]+=load.amountCents;
        if(step===intervals.length)break;
        let pending=intervals[step].wageredCents;
        const bags=[];
        for(const source of REPLAY_SOURCES){bags.push([p,source]);if(source==='promotion_locked')bags.push([w,source]);}
        for(const source of ['balance','courtesy','promotion_withdrawable'])bags.push([w,source]);
        for(const [bag,source] of bags){const used=Math.min(bag[source],pending);bag[source]-=used;pending-=used;bet[source]+=used;if(used)last=source;}
        if(pending)throw Error('reference insolvent');
        if(intervals[step].wonCents){if(last===null)throw Error('reference no source');prize[last]+=intervals[step].wonCents;w[last==='promotion'?'promotion_locked':last]+=intervals[step].wonCents;}
    }
    return {wagered:bet,won:prize,ending:Object.fromEntries(REPLAY_SOURCES.map(x=>[x,p[x]+w[x]]))};
}
test('31 combinaciones de fondos × 50 trayectorias, con premios y cargas intermedias',()=>{
    for(let mask=1;mask<32;mask++)for(let variant=0;variant<50;variant++){
        const loads=REPLAY_SOURCES.flatMap((source,i)=>mask&(1<<i)?[{source,amountCents:1+random(20000),beforeInterval:0}]:[]);
        const intervals=[];let credit=loads.reduce((s,x)=>s+x.amountCents,0);
        for(let step=0;step<12;step++){
            if(step===4||step===8){const source=REPLAY_SOURCES[random(5)],amountCents=1+random(1000);loads.push({source,amountCents,beforeInterval:step});credit+=amountCents;}
            if(!credit){intervals.push({wageredCents:0,wonCents:0});continue;}
            const wageredCents=1+random(Math.min(credit,10000));const wonCents=random(4)===0?random(15000):0;
            intervals.push({wageredCents,wonCents});credit+=wonCents-wageredCents;
        }
        audit.check('trayectorias-generadas',{mask,variant,seed},()=>{
            const actual=calculateReplayAttribution({loads,intervals}),expected=reference(loads,intervals);
            assert.deepEqual(actual.wagered,expected.wagered);assert.deepEqual(actual.won,expected.won);assert.deepEqual(actual.ending,expected.ending);
            assert.equal(totalSources(actual.ending),credit);assert.equal(actual.eligibleWagered,actual.wagered.promotion+actual.wagered.promotion_locked);
            assert.deepEqual(validateReplayAllocation({loaded:actual.loaded,wagered:actual.wagered,won:actual.won,expectedReturned:credit}).ending,actual.ending);
        });
    }
    audit.assertGroup('trayectorias-generadas');
});
test('wagering incremental: límites, cumplimiento, reintentos y regresión',()=>{
    for(const requirement of [0,1,5,100,4445,10000])for(const status of ['active','completed','expired','cancelled'])for(const step of [0,1,5,1234,20000]){
        audit.check('wagering-deltas',{requirement,status,step},()=>{
            let prior=0,remaining=requirement,total=0;
            for(let i=0;i<5;i++){
                const next=prior+step;const result=calculatePromotionWagerDelta({previousAttributedCents:prior,newAttributedCents:next,remainingCents:remaining,promotionStatus:status});
                assert.equal(result.appliedCents,status==='active'?Math.min(step,remaining):0);
                remaining-=result.appliedCents;total+=result.appliedCents;prior=next;
                assert.equal(calculatePromotionWagerDelta({previousAttributedCents:prior,newAttributedCents:prior,remainingCents:remaining,promotionStatus:status}).appliedCents,0);
            }
            assert.equal(total,status==='active'?Math.min(requirement,step*5):0);
            if(prior)assert.throws(()=>calculatePromotionWagerDelta({previousAttributedCents:prior,newAttributedCents:prior-1,remainingCents:remaining,promotionStatus:status}),/REGRESSED/);
        });
    }
    audit.assertGroup('wagering-deltas');
});
test('rechaza dinero inválido, fuentes falsas, saldo insuficiente y devoluciones inventadas',()=>{
    for(const invalid of [NaN,Infinity,-Infinity,null,undefined,true,1.001,Number.MAX_SAFE_INTEGER])audit.check('dinero-invalido',{invalid},()=>assert.throws(()=>toCents(invalid)));
    for(const source of REPLAY_SOURCES){
        audit.check('insolvencia',{source},()=>assert.throws(()=>calculateReplayAttribution({loads:[{source,amountCents:100,beforeInterval:0}],intervals:[{wageredCents:101,wonCents:0}]}),/INSUFFICIENT/));
        const loaded=emptySources(),wagered=emptySources(),won=emptySources();loaded[source]=100;
        audit.check('no-inventar-retorno',{source},()=>assert.throws(()=>validateReplayAllocation({loaded,wagered,won,expectedReturned:101}),/CONSERVATION/));
    }
    audit.assertGroup('dinero-invalido');audit.assertGroup('insolvencia');audit.assertGroup('no-inventar-retorno');
});
after(()=>audit.save());
