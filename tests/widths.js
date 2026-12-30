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
  return checks;
})()
