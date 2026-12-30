(async()=>{
  const rows=Array.from({length:12},(_,i)=>({ticker:'SYNTH'+i,sym:'NASDAQ:SYNTH'+i,name:'Grid Dynamics Holdings International Corp '+i,close:100+i,rs:90,fromHighPct:-5,fromLowPct:50,perfY:60,perf3:30,perf6:40,eps:25,rev:20,roe:18,nm:15,earnIn:30,mc:2e9,sector:'Consumer Discretionary',sectorRank:1,sectorEtf:'XLY',ttPass:i%2===0,checks:{},validation:{status:'verified',asOf:1750000000}}));
  _currentUser={id:'synthetic-widths'};watchlist=new Set();document.getElementById('resultsPanel').style.display='block';
  sectorStrengthMap={'Healthcare':30,'Consumer Discretionary':20,'Energy':10};
  const checks=[];
  for(const key of ['sepa','finviz','growth','stage2','vcp','cleanbase']){
    setScreener(key);const list=key==='stage2'?rows.map(r=>({...r,also:['vcp','cleanbase','qulla','finviz','growth'],stage2:{kind:'near',type:'handle',weeks:9,depth:20,pivot:101,dist:-1}})):key==='vcp'||key==='cleanbase'?rows.map(r=>({...r,close:2045.6,eps:2289.7,rev:132.9,perfY:1175.1,vcp:{contractions:3,pivot:2101.55,distToPivot:-12.2,baseHigh:2412.25,distToBase:-20.9}})):rows;allResults=list;results=list;mode='screen';layout='table';if(typeof setLayout==='function')setLayout('table');render();document.getElementById('resultsPanel').style.display='block';
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const wrap=document.getElementById('tableView'),table=wrap.querySelector('table');
    checks.push({name:'table fits its container at '+innerWidth+'px / '+key,pass:wrap.getBoundingClientRect().width>300&&table.getBoundingClientRect().width<=wrap.getBoundingClientRect().width+1&&document.documentElement.scrollWidth<=innerWidth+1,detail:'table '+Math.round(table.getBoundingClientRect().width)+' wrap '+Math.round(wrap.getBoundingClientRect().width)});
  }
  const $=id=>document.getElementById(id),chip=$('breadthChip'),auth=$('authChip'),was=[chip.className,$('breadthLabel').textContent,$('statBar').innerHTML,auth.innerHTML,$('wlSyncStatus').textContent];
  chip.classList.add('show');$('breadthLabel').textContent='40% \u05de\u05e2\u05dc \u05de\u05de\u05d5\u05e6\u05e2 200';$('statBar').innerHTML='<b>149</b> \u05de\u05e0\u05d9\u05d5\u05ea \u05e2\u05d1\u05e8\u05d5 \xb7 \u05de\u05ea\u05d5\u05da <b>3,937</b> \u05e9\u05e0\u05e1\u05e8\u05e7\u05d5';
  $('wlSyncStatus').textContent='\u05e0\u05e9\u05de\u05e8 \u05d1\u05de\u05db\u05e9\u05d9\u05e8 \u05d1\u05dc\u05d1\u05d3 \u05d0\u05d9\u05df \u05e1\u05e0\u05db\u05e8\u05d5\u05df \u05dc\u05d7\u05e9\u05d1\u05d5\u05df';
  const bar=document.querySelector('.topbar');
  for(const [who,html] of [['signed out',was[3]],['signed in','<div class="auth-user"><span class="auth-email">synthetic.long.address@example.com</span><button class="btn-ghost">\u05d9\u05e6\u05d9\u05d0\u05d4</button></div>']]){
    auth.innerHTML=html;await new Promise(r=>requestAnimationFrame(r));
    const box=bar.getBoundingClientRect(),kids=[...bar.querySelectorAll(':scope > :not(.topbar-end), .topbar-end > *')].filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect()).sort((a,b)=>a.left-b.left);
    const bad=kids.some((k,i)=>k.top<box.top-1||k.bottom>box.bottom+1||k.left<box.left-1||k.right>box.right+1||(i&&k.left<kids[i-1].right-1));
    checks.push({name:'header: everything sits on one row at '+innerWidth+'px / '+who,pass:!bad&&chip.offsetHeight<=34&&chip.scrollWidth<=chip.clientWidth+1&&$('wlSyncStatus').offsetWidth>=60&&$('statBar').clientWidth>=50,detail:'chip '+chip.offsetHeight+' sync '+$('wlSyncStatus').offsetWidth+' stat '+$('statBar').clientWidth});
  }
  chip.className=was[0];$('breadthLabel').textContent=was[1];$('statBar').innerHTML=was[2];auth.innerHTML=was[3];$('wlSyncStatus').textContent=was[4];
  return checks;
})()
