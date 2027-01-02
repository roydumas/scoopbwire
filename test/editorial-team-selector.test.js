import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
test('review team selector filters by sport and clears incompatible checks',()=>{
 let change;const sport={value:'NBA',addEventListener:(name,fn)=>{change=fn}},empty={hidden:false,textContent:''};
 const nbaInput={disabled:false,checked:true},nflInput={disabled:false,checked:false};
 const groups=[{dataset:{teamSport:'NBA'},hidden:false,querySelectorAll:()=>[nbaInput]},{dataset:{teamSport:'NFL'},hidden:false,querySelectorAll:()=>[nflInput]}];
 const document={getElementById:id=>id==='sport'?sport:empty,querySelectorAll:()=>groups};
 vm.runInNewContext(readFileSync(new URL('../public/editorial-review.js',import.meta.url),'utf8'),{document});
 assert.equal(groups[0].hidden,false);assert.equal(groups[1].hidden,true);assert.equal(nflInput.disabled,true);
 sport.value='NFL';change();assert.equal(groups[0].hidden,true);assert.equal(nbaInput.checked,false);assert.equal(nflInput.disabled,false);assert.equal(empty.hidden,true);
 sport.value='MMA';change();assert.equal(empty.hidden,false);assert.match(empty.textContent,/No teams/);
});
