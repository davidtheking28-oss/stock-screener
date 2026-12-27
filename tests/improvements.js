(async () => {
  const checks = [];
  const scripts=[...document.scripts].map(script=>script.getAttribute('src')||'');
  const localAuth=scripts.includes('vendor/supabase-2.117.2.min.js');
  const localCharts=scripts.includes('vendor/lightweight-charts-4.2.0.js');
  checks.push({name:'startup SDK is bundled locally and usable',pass:localAuth && typeof window.supabase?.createClient==='function'});
  checks.push({name:'chart dependency is bundled locally and usable',pass:localCharts && typeof window.LightweightCharts?.createChart==='function'});

  const check = (name, value) => checks.push({ name, pass: !!value, detail: value ? '' : 'regression reproduced' });
  const originalUser = _currentUser;
  const originalGeneration = typeof _accountGeneration === 'number' ? _accountGeneration : null;
  if (typeof _accountContext === 'function') {
    _currentUser = { id: 'synthetic-A' };
    const account = _accountContext();
    check('account guard accepts original account', _accountCurrent(account));
    _setCurrentUser({ id: 'synthetic-B' });
    check('account guard rejects changed account', !_accountCurrent(account));
    _setCurrentUser({ id: 'synthetic-A' });
    check('account guard rejects A-B-A generation change', !_accountCurrent(account));
    _setCurrentUser(null);
    check('account guard rejects signout', !_accountCurrent(account));
    _currentUser = originalUser;
    _accountGeneration = originalGeneration;
  } else check('account-generation guard exists', false);

  for (const fn of [checkAndSaveHistory, loadUserData]) {
    let release;
    let current = 'synthetic-A';
    const wait = new Promise(resolve => { release = resolve; });
    const writes = [];
    let reconciled = false;
    const chain = { eq: () => chain, maybeSingle: () => wait, then: (a,b) => wait.then(a,b) };
    const sb = { from: () => ({ select: () => chain, upsert: async rows => { writes.push(rows); } }) };
    const ctx = () => ({ userId: 'synthetic-A', generation: 0 });
    const isCurrent = account => current === account.userId;
    // Evaluate the actual production function with synthetic boundaries, not
    // a copied implementation. Legacy code's global user sees the switch too.
    const fakeUser = { get id() { return current; } };
    const run = new Function('_sb','_accountContext','_accountCurrent','_currentUser',
      'activeScreener','_scanToken','firstSeenByTicker','newToday','watchlist','_fsKey','_reconcilePrefs',
      'return (' + fn.toString() + ');')
      (sb,ctx,isCurrent,fakeUser,'sepa',1,new Map(),new Set(),new Set(),(s,t)=>s+':'+t,()=>{reconciled=true;});
    const pending = fn === checkAndSaveHistory ? run(['SYNTHETIC']) : run();
    current = 'synthetic-B';
    release({data:[],error:null});
    let error = null;
    try { await pending; } catch(e) { error = e; }
    check(fn.name + ': delayed A response after B switch is discarded', !error && !writes.length && !reconciled);
  }

  if (typeof _galleryBarsFromValidated === 'function') {
    const now = Date.now();
    const bars = Array.from({length:250}, (_,i) => ({t:Math.floor(now/1000)-(249-i)*86400,o:100,h:101,l:99,c:100,v:1000}));
    _valBars.set('SYNTHETIC-CACHE',{bars,t:now,key:_closedSessionKey(now)});
    const reused = await _galleryBarsFromValidated('SYNTHETIC-CACHE',now);
    check('gallery reuses validated bars in a 90-day window', reused?.length===91 && reused[0].t===bars[159].t);
    check('gallery reuse does not trim source validation history', _valBars.get('SYNTHETIC-CACHE').bars.length===250);
    _valBars.set('SYNTHETIC-CACHE',{bars,t:now-31*60*1000,key:null});
    check('gallery rejects expired validation data', await _galleryBarsFromValidated('SYNTHETIC-CACHE',now)===null);
    _valBars.delete('SYNTHETIC-CACHE');
    check('gallery missing data preserves normal network fallback', await _galleryBarsFromValidated('SYNTHETIC-CACHE',now)===null);
    let release;
    const inFlight = new Promise(resolve=>{release=resolve;});
    _warmInflight.set('SYNTHETIC-CACHE',inFlight);
    const reusedPending = _galleryBarsFromValidated('SYNTHETIC-CACHE',now);
    _valBars.set('SYNTHETIC-CACHE',{bars,t:now,key:_closedSessionKey(now)});
    release();
    check('gallery shares in-flight validation instead of a second fetch', (await reusedPending)?.length===91);
    _warmInflight.delete('SYNTHETIC-CACHE'); _valBars.delete('SYNTHETIC-CACHE');
  } else check('gallery validation-cache reuse exists', false);
  {
    const get=_barsStore.get,batch=_fetchBars1yBatch;
    const tickers=Array.from({length:120},(_,i)=>'SYNTHETIC-EARLY-'+i);
    let releaseSlow;const slow=new Promise(resolve=>{releaseSlow=resolve;});
    const now=Date.now(),bars=Array.from({length:250},(_,i)=>({t:Math.floor(now/1000)-(249-i)*86400,o:100,h:101,l:99,c:100,v:1000}));
    let complete=false;
    try{
      _barsStore.get=async()=>null;
      _fetchBars1yBatch=async symbols=>{
        if(symbols.includes(tickers[60]))await slow;
        for(const sym of symbols)_valBars.set(sym,{bars,t:now,key:_closedSessionKey(now)});
      };
      const all=_fetchBars1yWarm(tickers).then(()=>{complete=true;});
      let ready=false;
      await Promise.race([_galleryBarsFromValidated(tickers[0],now).then(value=>{ready=!!value;}),new Promise(resolve=>setTimeout(resolve,100))]);
      check('first ready stock chart does not wait for unrelated slow batch',ready && !complete);
      releaseSlow();await all;
      check('early stock availability still completes every validation batch',complete && tickers.every(sym=>_valBars.has(sym)));
      check('early stock availability clears all in-flight ownership',tickers.every(sym=>!_warmInflight.has(sym)));
    }finally{releaseSlow();_barsStore.get=get;_fetchBars1yBatch=batch;tickers.forEach(sym=>_valBars.delete(sym));}
  }
  const abort = new AbortController(); abort.abort();
  for (const [name, action] of [
    ['warm batches',()=>_fetchBars1yWarm(['SYNTHETIC'],abort.signal)],
    ['exact validation',()=>validateExact([], 'sepa',null,abort.signal)]
  ]) {
    let rejected = false;
    try { await action(); } catch(e) { rejected=e.name==='AbortError'; }
    check(name + ': aborted work stops before starting',rejected);
  }
  const originalGet=_barsStore.get, originalBatch=_fetchBars1yBatch;
  const midAbort=new AbortController(); let calls=0, aborted=false;
  try {
    _barsStore.get=async()=>null;
    _fetchBars1yBatch=async()=>{calls++;midAbort.abort();};
    try { await _fetchBars1yWarm(Array.from({length:180},(_,i)=>'SYNTHETIC-'+i),midAbort.signal); }
    catch(e){aborted=e.name==='AbortError';}
    check('warm batches: cancellation prevents remaining chunks',aborted && calls===1);
  } finally { _barsStore.get=originalGet; _fetchBars1yBatch=originalBatch; }

      const factory=new Function('_scanQuery','_universeBody','return ('+fetchUniverse.toString()+')');
      let failed=false;try{await factory(async body=>{if(body.filter[0].right==='dr')throw Error('offline');return [{s:'SYNTHETIC'}];},_universeBody)();}catch{failed=true;}
      check('incomplete universe fails instead of ranking partial data',failed);
      const merged=await factory(async()=>[{s:'SYNTHETIC'}],_universeBody)();
      check('stock and ADR overlap is deduplicated',merged.length===1);
      check('partial validation is explicitly labelled',_validationNote({validation:{status:'approximate',asOf:null}}).includes('אימות חלקי'));
      check('verified price data includes date',_validationNote({validation:{status:'verified',asOf:1750000000}}).includes('נתוני מחיר עד'));
      check('unknown validation is not advertised as verified',_validationNote({})==='');
      check('screen switching remains outside collapsed criteria',!document.querySelector('.filter-body .screeners')&&!!document.querySelector('.filter-panel > .screeners'));
      const panel=document.querySelector('.filter-panel');panel.classList.add('open');document.querySelector('.advanced-filters').open=true;
      check('expanded criteria have no fixed clipping height',getComputedStyle(document.querySelector('.filter-body')).maxHeight==='none');
      check('login email field has usable height',parseFloat(getComputedStyle(document.querySelector('#authEmail')).minHeight)>=40);
      check('results panel has no email opt-in box',!document.querySelector('#emailOptIn')&&!document.querySelector('#emailOptRow'));
      check('footer links to the privacy policy',!!document.querySelector('footer a[href$="/trading-journal/privacy.html"]'));
      check('footer links to the terms of use',!!document.querySelector('footer a[href$="/trading-journal/terms.html"]'));

  {
    // Same literal as supabase/functions/ohlc/pack_test.ts.
    const realFetch=window.fetch, put=_barsStore.put; let sent=null;
    try{
      _barsStore.put=async()=>null;
      window.fetch=async(u,o)=>{ sent=JSON.parse(o.body); return new Response(JSON.stringify({results:[
        {symbol:'P1',p:{s:100,t:[1764772200,86400],c:[11441,-112],o:[-191,71],h:[48,221],l:[-219,-28],v:[24478300,100]}},
        {symbol:'P2',bars:[{t:1,o:1,h:2,l:0.5,c:1.5,v:3}]}]})); };
      await _fetchBars1yBatch(['SYN-P1','SYN-P2']);
      check('price batches ask for the packed format',sent.format==='packed');
      check('packed bars decode to exactly the plain bars',JSON.stringify(_valBars.get('SYN-P1')?.bars)===JSON.stringify([
        {t:1764772200,o:112.5,h:114.89,l:112.22,c:114.41,v:24478300},{t:1764858600,o:114,h:115.5,l:113.01,c:113.29,v:100}]));
      check('plain bars in a packed batch still work',_valBars.get('SYN-P2')?.bars[0].c===1.5);
    }finally{ window.fetch=realFetch; _barsStore.put=put; _valBars.delete('SYN-P1'); _valBars.delete('SYN-P2'); }
  }
  {
    const at=s=>Date.parse(s);
    check('universe: a copy from after Friday\'s close is good on Sunday',_universeFresh(at('2026-12-18T22:00:00Z'),at('2026-12-20T15:00:00Z')));
    check('universe: a copy from before the close is not',!_universeFresh(at('2026-12-18T20:00:00Z'),at('2026-12-20T15:00:00Z')));
    check('universe: a closed-market copy expires at the open',!_universeFresh(at('2026-12-18T22:00:00Z'),at('2026-12-21T15:00:00Z')));
    check('universe: 10 minutes old is fine mid-session, 20 is not',_universeFresh(at('2026-12-21T15:00:00Z'),at('2026-12-21T15:10:00Z')) && !_universeFresh(at('2026-12-21T15:00:00Z'),at('2026-12-21T15:20:00Z')));

    const get=_barsStore.get, put=_barsStore.put;
    let calls=0, stored=null, kept=null;
    // The real function, with only the download replaced.
    const make=()=>new Function('fetchUniverse','_barsStore','_universeFresh','COLUMNS','UNIVERSE_STORE_KEY',
      'let _rawUniverse=null,_rawTime=0,_rsMapMem=null,_universeInflight=null;return ('+_ensureUniverse.toString()+')')
      (async()=>{calls++;await new Promise(r=>setTimeout(r,20));return [{s:'NET'}];},
       {get:async()=>kept,put:(k,v)=>{stored=v;}},_universeFresh,COLUMNS,'k');
    let ensure=make();
    const both=await Promise.all([ensure(),ensure()]);
    check('universe: a scan during the background download joins it',calls===1 && both[0]===both[1]);
    check('universe: the download is kept on the device',stored?.data[0].s==='NET' && stored.cols===COLUMNS.join());
    kept={data:[{s:'KEPT'}],time:Date.now(),cols:COLUMNS.join()};
    calls=0; ensure=make();
    check('universe: a reload uses the kept copy without a download',(await ensure())[0].s==='KEPT' && calls===0);
    check('universe: an explicit rescan still downloads',(await ensure(true))[0].s==='NET' && calls===1);
    kept={...kept,cols:'other,columns'}; calls=0; ensure=make();
    check('universe: a kept copy with another column order is ignored',(await ensure())[0].s==='NET' && calls===1);
  }
  {
    const row=(t,x)=>({ticker:t,sym:'NASDAQ:'+t,name:t,close:100,rs:90,fromHighPct:-5,fromLowPct:50,perfY:60,perf3:30,perf6:40,eps:25,epsQoq:20,rev:20,roe:18,nm:15,earnIn:90,mc:2e9,sector:'Technology',ttPass:true,checks:{},...x});
    const keep=[allResults,results,mode,layout,activeScreener,$('resultsPanel').style.display];
    setScreener('sepa'); allResults=results=[row('SYNA',{eps:null}),row('SYNB',{earnIn:3})]; mode='screen';
    $('resultsPanel').style.display='block';
    layout='table'; _dataGen++; render();
    const cell=document.querySelector('#tableView td.c-eps');
    check('missing EPS growth has no arrow and no green',cell?.textContent==='—' && !cell.querySelector('.pos'));
    layout='gallery'; _dataGen++; render(); $('tableView').style.display='none'; $('galleryView').style.display='';
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const cards=[...document.querySelectorAll('.gcard')].slice(0,2);
    const gap=c=>c.querySelector('.gcard-chart').getBoundingClientRect().top-c.querySelector('.gcard-name').getBoundingClientRect().bottom;
    check('card without tags has no empty band above its chart',cards.length===2 && gap(results[0].earnIn>30?cards[0]:cards[1])>0 && (()=>{ $('galleryView').style.gridTemplateColumns='1fr'; const ok=gap(cards[0])<=20; $('galleryView').style.gridTemplateColumns=''; return ok; })());
    check('charts in one row stay aligned when only one card has tags',Math.abs(cards[0].querySelector('.gcard-chart').getBoundingClientRect().top-cards[1].querySelector('.gcard-chart').getBoundingClientRect().top)<1);
    [allResults,results,mode,layout]=keep; setScreener(keep[4]); $('resultsPanel').style.display=keep[5]; _dataGen++;
    check('scan results are announced, not shown over the rows',!/toast\('נמצאו/.test(scan.toString()) && scan.toString().includes("$('rowStatus')"));
    const cv=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    const lum=v=>{cv.fillStyle=getComputedStyle(document.documentElement).getPropertyValue(v);cv.fillRect(0,0,1,1);const f=[...cv.getImageData(0,0,1,1).data].slice(0,3).map(x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4;});return .2126*f[0]+.7152*f[1]+.0722*f[2];};
    const cr=(lum('--red')+.05)/(lum('--bg3')+.05);
    check('red figures reach 4.5:1 on the raised row background',cr>=4.5);
  }

  return checks;
})()
