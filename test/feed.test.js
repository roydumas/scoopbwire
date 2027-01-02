import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('../public/feed.js',import.meta.url),'utf8');
test('sport selection filters teams and clears an incompatible selection',()=>{
 const nba={value:'Brooklyn Nets',dataset:{sport:'NBA'}}, nfl={value:'Carolina Panthers',dataset:{sport:'NFL'}}, all={value:'',dataset:{}};
 const team={options:[all,nba,nfl],value:'Brooklyn Nets',get selectedOptions(){return this.options.filter(o=>o.value===this.value)}};
 let change;const sport={value:'NBA',addEventListener(type,handler){change=handler}};
 const form={querySelector(s){return s.includes('sport')?sport:team}};
 const document={querySelector(s){return s==='.filters'?form:null},querySelectorAll(){return []}};
 vm.runInNewContext(script,{document,window:{}});
 assert.equal(nba.disabled,false);assert.equal(nfl.disabled,true);
 sport.value='NFL';change();assert.equal(nba.disabled,true);assert.equal(nfl.disabled,false);assert.equal(team.value,'');
});
test('scroll appends the next page and handles the end of the feed',async()=>{
 const appended=[];const next={href:'http://localhost/?page=2',remove(){this.removed=true}};const status={textContent:'',classList:{add(){},remove(){}}};
 const feed={append(story){appended.push(story)}};
 const pagination={hidden:false,before(){},querySelector(s){return s==='.next-page'?next:status}};
 const document={createElement(){return {setAttribute(){}}},querySelector(s){return s==='.feed'?feed:s==='.pagination'?pagination:null},querySelectorAll(s){return s==='.video-choice'?[]:[{dataset:{articleId:'25'}}]}};
 let intersect;class Observer {constructor(cb){intersect=cb}observe(){}unobserve(){}disconnect(){}}
 class DOMParser {parseFromString(){return {querySelectorAll(){return [{dataset:{articleId:'24'}}]},querySelector(){return null}}}}
 vm.runInNewContext(script,{document,window:{IntersectionObserver:Observer},IntersectionObserver:Observer,DOMParser,fetch:async()=>({ok:true,text:async()=>'<html></html>'})});
 assert.equal(pagination.hidden,true);intersect([{isIntersecting:true}]);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(appended.length,1);assert.equal(appended[0].dataset.articleId,'24');assert.equal(next.removed,true);assert.match(status.textContent,/end of this feed/);
});

test('video playlist selects a video in the embedded player',()=>{
 let click;const player={src:'',title:''}, title={textContent:''};
 const choice={dataset:{videoId:'cVQ8U46rMCI',videoTitle:'Zach LaVine'},addEventListener(_,handler){click=handler},classList:{add(){},remove(){}},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}};
 const document={querySelector(s){return s==='#video-player'?player:s==='#video-title'?title:null},querySelectorAll(s){return s==='.video-choice'?[choice]:[]}};
 vm.runInNewContext(script,{document,window:{}});let prevented=false;click({preventDefault(){prevented=true}});
 assert.equal(prevented,true);assert.equal(player.src,'https://www.youtube-nocookie.com/embed/cVQ8U46rMCI');assert.equal(title.textContent,'Zach LaVine');assert.equal(choice['aria-current'],'true');
});

test('automatic loading failure restores pagination for retry',async()=>{
 const next={href:'http://localhost/?page=2'},classes=new Set();const status={textContent:'',classList:{add(c){classes.add(c)},remove(c){classes.delete(c)}}};
 const feed={},pagination={hidden:false,before(){},querySelector(s){return s==='.next-page'?next:status}};
 const document={createElement(){return {setAttribute(){}}},querySelector(s){return s==='.feed'?feed:s==='.pagination'?pagination:null},querySelectorAll(){return []}};
 let intersect;class Observer{constructor(cb){intersect=cb}observe(){}disconnect(){}}
 vm.runInNewContext(script,{document,window:{IntersectionObserver:Observer},IntersectionObserver:Observer,fetch:async()=>{throw Error('offline')}});
 assert.equal(pagination.hidden,true);intersect([{isIntersecting:true}]);await new Promise(resolve=>setImmediate(resolve));assert.equal(pagination.hidden,false);assert.match(status.textContent,/Use the link/);assert.equal(classes.has('feed-live-status'),false);
});
