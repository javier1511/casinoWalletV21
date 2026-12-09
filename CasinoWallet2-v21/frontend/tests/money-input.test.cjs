const test = require("node:test");
const assert = require("node:assert/strict");
const money = import("../MoneyInput.js");

test("captura centavos con punto o coma y conserva dos decimales", async () => {
    const { parseMoneyInput } = await money;
    for (const [value,cents,normalized] of [["0.01",1,"0.01"],["92,5",9250,"92.50"],[",5",50,"0.50"],["00012.05",1205,"12.05"],["19.",1900,"19.00"],["",0,""]]) {
        assert.deepEqual(parseMoneyInput(value),{cents,amount:cents/100,normalized});
    }
    for (const invalid of ["-0.01","1.001","1,234","1e3","NaN","Infinity","12.34.56","999999999999999999999"]) assert.equal(parseMoneyInput(invalid),null);
});

test("sumar carteras conserva centavos exactos y rechaza importes inválidos", async () => {
    const { sumMoneyInputs } = await money;
    assert.equal(sumMoneyInputs([{value:"0.10"},{value:"0,20"},{value:"0"}]),0.3);
    assert.equal(sumMoneyInputs([{value:"12.51"},{value:"0.08"},{value:""}]),12.59);
    assert.throws(()=>sumMoneyInputs([{value:"0.001"}]),/dos decimales/);
});

test("configuración monetaria permite el teclado decimal y normaliza al perder foco", async () => {
    const { configureMoneyInput } = await money;
    const input = Object.assign(new EventTarget(),{dataset:{},value:"12,5"});
    configureMoneyInput(input);
    assert.equal(input.dataset.calculatorDecimal,"true");
    assert.equal(input.inputMode,"decimal");
    input.dispatchEvent(new Event("blur"));
    assert.equal(input.value,"12.50");
    input.value="12.555";
    input.dispatchEvent(new Event("blur"));
    assert.equal(input.value,"12.555");
});

test("calculadora permite centavos en un campo contado, evita el tercer decimal y confirma dos", async () => {
    const { default: Calculator } = await import("../Calculator.js");
    const previousDocument = global.document;
    const previousWindow = global.window;
    global.document = { addEventListener(){}, querySelectorAll(){return [];} };
    global.window = { matchMedia(){return {matches:false};} };
    try {
        const display={textContent:""};
        const button=Object.assign(new EventTarget(),{dataset:{value:"."},getAttribute(){return ".";},hidden:true});
        let closed=false;
        const calculator=new Calculator(display,[button],null,null,{close(){closed=true;},popup:{classList:{contains:()=>true}},activeClass:"active"});
        const input=Object.assign(new EventTarget(),{dataset:{calculatorDecimal:"true"},value:"0.00"});
        let changed=0;
        input.addEventListener("change",()=>changed++);
        calculator.setActiveInput(input);
        assert.equal(button.hidden,false);
        for(const digit of ["0",".","2","5","9"])calculator.appendValue(digit);
        assert.equal(calculator.currentValue,"0.25");
        calculator.commit();
        assert.equal(input.value,"0.25");
        assert.equal(closed,true);
        assert.equal(changed,1);
        input.value="10.00";
        calculator.setActiveInput(input);
        calculator.handleKeyPress({key:",",preventDefault(){}});
        calculator.appendValue("5");
        calculator.commit();
        assert.equal(input.value,"10.50");
    } finally {
        global.document=previousDocument;
        global.window=previousWindow;
    }
});
