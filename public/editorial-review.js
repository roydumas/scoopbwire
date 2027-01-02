(()=>{
 const sport=document.getElementById('sport'),groups=[...document.querySelectorAll('[data-team-sport]')],empty=document.getElementById('team-empty');
 if(!sport||!empty)return;
 function update(clear){let found=false;for(const group of groups){const show=group.dataset.teamSport===sport.value;group.hidden=!show;for(const input of group.querySelectorAll('input')){input.disabled=!show;if(clear&&!show)input.checked=false}if(show)found=true}empty.hidden=found;empty.textContent=sport.value?'No teams available for this sport.':'Choose a sport to see its teams.'}
 sport.addEventListener('change',()=>update(true));update(false);
})();
