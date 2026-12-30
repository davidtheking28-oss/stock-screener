(async()=>{
  const rows=Array.from({length:12},(_,i)=>({ticker:'SYNTH'+i,sym:'NASDAQ:SYNTH'+i,name:'Synthetic company '+i,close:100+i,rs:90,fromHighPct:-5,fromLowPct:50,perfY:60,perf3:30,perf6:40,eps:25,rev:20,roe:18,nm:15,earnIn:90,mc:2e9,sector:'Consumer Discretionary',ttPass:true,checks:{}}));
  setScreener('cleanbase');allResults=rows;results=rows;mode='screen';layout='table';
  document.getElementById('filterPanel').classList.remove('open');document.getElementById('resultsPanel').style.display='block';_syncWlTopbarBtn();
  document.getElementById('scanBtn').style.display='';document.getElementById('scanTime').textContent='עודכן 25.12 14:57';
  buildSectorFilter();render();scrollTo(0,0);
  document.getElementById('sectorStrength').innerHTML='<button class="ss-chip"><span class="ss-name">Technology</span></button>';
  await new Promise(r=>setTimeout(r,400));
  const top=document.querySelector('#tableView tbody tr').getBoundingClientRect().top;
  const out=[{name:'phone: no sideways page scroll at '+innerWidth+'px',pass:document.documentElement.scrollWidth<=innerWidth,detail:'width '+document.documentElement.scrollWidth}];
  if(innerWidth===390){const bar=document.getElementById('statBar'),was=bar.innerHTML;bar.innerHTML='<span class="spinner"></span> מוריד <b>100%</b>';out.push({name:'phone: the scan counter fits in the header',pass:bar.scrollWidth<=bar.clientWidth+1,detail:bar.scrollWidth+' in '+bar.clientWidth});bar.innerHTML=was;}
  if(innerWidth===390)out.push({name:'phone: the first stock starts in the top half of the screen',pass:top>0&&top<=innerHeight/2,detail:'top '+Math.round(top)});
  if(innerWidth===390){const fp=document.getElementById('filterPanel'),was=fp.classList.contains('open'),k=activeScreener;setScreener('stage2');fp.classList.add('open');await new Promise(r=>setTimeout(r,400));const off=[...fp.querySelectorAll('.f-stage2 .field-combo')].filter(e=>e.offsetHeight===0||Math.abs(e.offsetHeight-e.querySelector('input').offsetHeight)>1).length;out.push({name:'phone: each criteria arrow sits inside its own box',pass:off===0,detail:off+' off'});fp.classList.toggle('open',was);setScreener(k);}
  return out;
})()
