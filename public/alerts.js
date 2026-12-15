const alerts=(()=>{
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
  const safariLink=ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches
  const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,'0')).join('')
  const permission=()=>('Notification' in window?Notification.permission:'unavailable')
  const active=()=>$('#diagnostics') && modal.open
  const hasSW='serviceWorker' in navigator
  let registration,ready,device,scope,config,subscription,linked=false,busy=false
  let workerStatus=hasSW?'Starting…':'Unavailable',pushStatus='Not connected',error='',feedback='',receipt,report
  let chain=Promise.resolve(),lastSync=0,revision=0
  const storageKey='at-push-device'
  function identify(){
    // iOS 17.2+ copies cookies when an app is added to the Home Screen, but not localStorage.
    const paired=ios && document.cookie.match(/(?:^|; )__Host-timerDevice=([0-9a-f]{64})(?:;|$)/)?.[1]
    device=paired||read(storageKey)||random(32)
    write(storageKey,device)
    if(ios)document.cookie='__Host-timerDevice='+device+'; Path=/; Max-Age=31536000; SameSite=Lax; Secure'
    scope=read('at-timer-source') || random(8)
    write('at-timer-source',scope)
  }
  const tag=(k,c)=>'finish-'+scope+'-'+k+'-'+c.start+'-'+c.end
  const stamp=ms=>new Date(ms).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})
  function readable(e){
    if(e.name==='NotAllowedError')return 'Notifications are blocked. Allow them in your phone or browser settings.'
    if(e.name==='AbortError'||e.name==='TimeoutError')return 'The request timed out. Check your connection and try again.'
    if(e instanceof TypeError && /fetch|network|load failed/i.test(e.message))return 'Can’t reach the notification server. Check your internet connection.'
    return e.message||'Could not complete this action. Try again.'
  }
  function fail(e){error=readable(e);draw()}
  async function request(path,data){
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),18000)
    try{
      const r=await fetch('/api/'+path,{cache:'no-store',signal:controller.signal,keepalive:path==='timers',
        ...(data?{method:'POST',body:JSON.stringify({device,...data}),headers:{'Content-Type':'application/json'}}:{})})
      const out=await r.json().catch(()=>null)
      if(!r.ok||!out){
        if(out?.report)report=out.report
        const e=Error(out?.error||'Unexpected response from the notification server ('+r.status+').')
        e.code=r.status
        throw e
      }
      return out
    }finally{clearTimeout(timer)}
  }
  function draw(){
    const allowed=permission()==='granted'
    $('#noticeSummary').textContent=error?'Check notification settings':linked?
      (config?.clock?'Start and finish alerts connected':'Connected · Background check pending'):
      allowed?'On while open · Set up push alerts':safariLink?'Add to Home Screen for alerts':'Set up start and finish alerts'
    if(!active())return
    const set=(id,value)=>$(id).textContent=value
    set('#perm',safariLink?'Home Screen required':({default:'Not requested',denied:'Blocked',granted:'Allowed',unavailable:'Unavailable'}[permission()]))
    set('#swState',workerStatus)
    set('#pushState',pushStatus)
    set('#clockState',!config?(error?'Unavailable':'Checking…'):config.clock?'Active':'Not active')
    set('#lastSent',report?(report.ok?'Accepted · ':'Failed · ')+stamp(report.time):'No test sent yet')
    set('#received',receipt?receipt.title+' · '+stamp(receipt.time):'No push received here yet')
    const help=safariLink?(linked?'This browser is linked to your Home Screen app. Check received alerts in the app. Manage scanned timers in this browser.':
      'On iPhone or iPad, use Share → Add to Home Screen. Open the new app and tap Enable alerts. On iOS 17.2 or later, add it from the browser you use for QR scans.'):
      permission()==='denied'?'Notifications are blocked. Allow them in browser or phone settings, then reopen this screen.':
      !hasSW||permission()==='unavailable'||!('PushManager' in window)?'This browser doesn’t support push here. Try Chrome on Android or a Home Screen app on iPhone with iOS 16.4 or later.':
      (timerHistory.connected()?'Enable alerts to hear about everyone’s timers. Tests go to this phone only. ':'Join the household to get everyone’s alerts. ')+
      'Run a 30-second test and close the app when prompted.'
    set('#notifyHelp',help)
    $('#clockHint').hidden=!config||config.clock
    $('#enable').hidden=safariLink||permission()==='denied'||permission()==='unavailable'||!hasSW
    set('#enable',linked?'Reconnect alerts':'Enable alerts')
    for(const btn of $('#diagnostics').querySelectorAll('button'))btn.disabled=busy||(btn.hasAttribute('data-test')&&!linked)
    $('#disconnect').hidden=!linked||safariLink
    const previous=report && !report.ok && !feedback && !busy ? 'Last attempt failed. '+report.message : ''
    $('#result').hidden=!feedback&&!error&&!previous
    $('#result').classList.toggle('error',!!(error||previous))
    set('#result',error||feedback||previous)
  }
  async function setup(){
    if(!hasSW)return null
    try{
      await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
      const pending=navigator.serviceWorker.ready
      const slow=setTimeout(()=>{workerStatus='Still starting…';draw()},8000)
      try{
        registration=await Promise.race([pending,new Promise((_,reject)=>
          setTimeout(()=>reject(Error('The service worker is taking longer than expected. Check your connection.')),30000))])
      }catch(e){
        pending.then(reg=>{
          registration=reg;workerStatus='Ready';ready=Promise.resolve(reg)
          if(error===e.message)error=''
          refresh()
        })
        throw e
      }finally{clearTimeout(slow)}
      workerStatus='Ready'
      subscription=await registration.pushManager?.getSubscription()
      return registration
    }catch(e){workerStatus='Unavailable';fail(e);return null}
    finally{draw()}
  }
  function sync(startKey){
    if(!linked && !safariLink && permission()!=='granted')return
    const timers=Object.entries(state.cycles).filter(([,c])=>c.end>Date.now()).map(([k,c])=>({
      appliance:Object.hasOwn(BASE,k)?k:'sticker',due:c.end,tag:tag(k,c)
    }))
    const start=safariLink&&startKey?tag(startKey,state.cycles[startKey]):null
    revision=Math.max(revision+1,Date.now()*100)
    const data={scope,timers,start,revision}
    chain=chain.then(async()=>{
      if(!linked && read('at-push-active')==='yes')linked=true
      if(!linked && safariLink)await checkLink()
      if(!linked)return
      await request('timers',data)
      lastSync=Date.now()
    }).catch(fail)
    return chain
  }
  async function checkLink(){
    try{
      const result=await request('status',{})
      report=result.report
      if(report?.message?.startsWith('Could not reach the push service.'))report.message='Please run a new test.'
      linked=true
      write('at-push-active','yes')
      pushStatus=safariLink?'Linked to app':'Connected'
    }catch(e){
      linked=false
      pushStatus='Not connected'
      if(e.code!==404)throw e
      write('at-push-active','no')
    }
  }
  async function refresh(){
    if(busy)return
    try{
      await ready
      config=await request('config')
      if(window.caches && permission()==='granted'){
        const saved=await caches.match('/last-push')
        if(saved)receipt=await saved.json()
      }
      subscription=await registration?.pushManager?.getSubscription()
      if(safariLink || (permission()==='granted' && subscription)){
        await checkLink()
        if(linked && Date.now()-lastSync>30000)await sync()
      }else{
        linked=false
        pushStatus=registration?.pushManager?'Not subscribed':'Unavailable'
      }
    }catch(e){fail(e)}
    finally{draw()}
  }
  function init(){
    identify()
    ready=setup()
    navigator.serviceWorker?.addEventListener('message',e=>{
      if(e.data?.type==='received'){receipt=e.data;feedback='Push received on this phone.';error='';draw()}
    })
    refresh()
  }
  async function local(k,c,title,body,start){
    if(permission()!=='granted'||safariLink)return
    try{
      const reg=await ready
      const id=start?tag(k,c).replace('finish-','start-'):tag(k,c)
      if(!reg?.active){
        if(!ios)new Notification(title,{body,tag:id,icon:'/icon.svg'})
        return
      }
      const port=new MessageChannel()
      const timer=setTimeout(()=>port.port1.close(),10000)
      port.port1.onmessage=e=>{
        clearTimeout(timer);port.port1.close()
        if(e.data?.error)fail(Error(e.data.error))
        else if(!start && linked)sync()
      }
      reg.active.postMessage({type:'alert',message:{title,body,tag:id}},[port.port2])
    }catch(e){fail(e)}
  }
  async function enable(){
    const p=permission()==='granted'?'granted':await Notification.requestPermission()
    if(p!=='granted')throw Error('Notifications were not allowed. Check your phone settings.')
    const reg=await ready
    if(!reg?.pushManager)throw Error('Push is unavailable in this browser. Open the installed app or try another browser.')
    config=await request('config')
    const key=Uint8Array.from(atob(config.key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
    subscription=await reg.pushManager.getSubscription()
    const current=subscription?.options?.applicationServerKey
    if(subscription && current && String(new Uint8Array(current))!==String(key)){
      await subscription.unsubscribe()
      subscription=null
    }
    subscription ||= await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})
    await request('register',{subscription:subscription.toJSON()})
    linked=true
    write('at-push-active','yes')
    pushStatus='Connected'
    await sync()
    if(timerHistory.connected())timerHistory.readBoard(true)
    feedback='Connected. Send a test to check this phone.'
  }
  async function action(fn){
    if(busy)return
    busy=true;error='';feedback='';draw()
    try{await fn()}catch(e){fail(e)}
    finally{busy=false;draw()}
  }
  async function test(delayed){
    feedback=delayed?'Scheduling the test. Keep this screen open for a few seconds…':'Sending a test…'
    draw()
    const out=await request('test',{delayed})
    if(!delayed)report=out
    if(delayed){
      feedback='Close the app now. The alert is due at '+stamp(out.due)+'.'
      setTimeout(()=>{if(feedback.startsWith('Close the app'))feedback='';refresh()},Math.max(0,out.due-Date.now())+4500)
    }else if(!receipt||receipt.time<out.time-1000)feedback='The push service accepted the test. Check for an alert on this phone.'
  }
  function panel(){
    showModal('Notifications',
      '<div id="diagnostics" class="stack"><p id="notifyHelp"></p><dl>'+
      [['perm','Permission'],['swState','Service worker'],['pushState','Push subscription'],['clockState','Background check'],['lastSent','Last send'],['received','Last received']].map(([id,label])=>
        '<div><dt>'+label+'</dt><dd id="'+id+'"></dd></div>').join('')+'</dl>'+
      '<p class="message" id="clockHint">Background check is off. Keep a household dashboard open so it can trigger finish alerts. The 30-second test runs separately.</p>'+
      '<button class="primary" id="enable">Enable alerts</button>'+
      '<div class="actions"><button class="soft" data-test id="nowTest">Test now</button><button class="soft" data-test id="laterTest">Test in 30 sec</button></div>'+
      '<p role="status" class="message" id="result" hidden></p><button id="disconnect" class="outline">Turn off push alerts</button></div>')
    $('#enable').onclick=()=>action(enable)
    $('#nowTest').onclick=()=>action(()=>test(false))
    $('#laterTest').onclick=()=>action(()=>test(true))
    $('#disconnect').onclick=()=>action(async()=>{
      await request('remove',{})
      await subscription?.unsubscribe()
      subscription=null;linked=false;pushStatus='Not subscribed'
      write('at-push-active','no')
      feedback='Push is off. Your browser can still show alerts while this page is open.'
    })
    draw()
    refresh()
  }
  return {init,local,sync,panel,refresh,deviceId:()=>device,connected:()=>linked}
})()
