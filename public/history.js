const timerHistory=(()=>{
  const KEY='at-private-household'
  const localLimit=200
  const normCode=value=>value.trim().toLowerCase().replace(/[-\s]/g,'')
  let home,rows=[],more=false,loaded=false,syncError='',syncing=null,requestId=0,clock=false,mail=false,sms=false
  let emailPref={mode:'everyone',sources:[]},householdMembers=[]
  let board=[],boardReady=false,boardError='',boardVersion=0,boardRequest=null,linked=false,skew=0
  const signalled=new Set()
  const homeTime=()=>Date.now()+skew
  const remoteCycles=()=>board.filter(item=>!state.homeQueue?.[item.id]&&!Object.values(state.cycles).some(c=>c.shared===item.id))
    .map(item=>({key:item.appliance,by:item.member,label:item.preset,start:item.started,end:item.due,shared:item.id,remote:true}))
  const connected=()=>!!home
  const safe=s=>esc(s||'')
  const authToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
  const onIOS=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
  const storeHome=value=>{
    home=value
    write(KEY,value?JSON.stringify(value):'')
    if(onIOS())document.cookie='__Host-atHistory='+(home?encodeURIComponent(JSON.stringify(home)):'')+'; Max-Age='+(home?31536000:0)+'; Path=/; Secure; SameSite=Lax'
  }
  function init(){
    try{
      const cookie=onIOS()&&document.cookie.match(/(?:^|; )__Host-atHistory=([^;]+)/)?.[1]
      const value=JSON.parse(read(KEY)||(cookie?decodeURIComponent(cookie):'null'))
      if(value&&MEMBERS.includes(value.member)&&/^[a-f0-9]{64}$/.test(value.session)){
        home=value
        identity=home.member
      }
    }catch{}
    $('#historyButton').onclick=panel
    $('#joinHousehold').onclick=()=>join()
    $('#reloadBoard').onclick=()=>reconnect(true)
    $('#boardAlerts').onclick=()=>home?.notify?alerts.panel():account()
    if(home)reconnect()
    window.addEventListener('online',()=>reconnect(true))
    window.addEventListener('offline',()=>{boardError='Offline. Household updates are paused.';summary()})
    window.addEventListener('pageshow',e=>{if(e.persisted)reconnect(true)})
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)reconnect()})
    navigator.serviceWorker?.addEventListener('message',e=>{
      const clicked=e.data?.type==='show-board'
      if(clicked){modal.close();window.scrollTo(0,0)}
      if(home&&(clicked||e.data?.household))reconnect(true)
    })
    window.addEventListener('storage',e=>{
      if(e.key===KEY && (JSON.parse(e.newValue||'null')?.session||null)!==(home?.session||null))location.reload()
    })
    setInterval(()=>{if(home&&!document.hidden&&navigator.onLine!==false)reconnect()},5000)
    setInterval(()=>{if(!document.hidden&&$('#historyList')){
      if(home&&rows.length<=50)refresh()
      else drawList()
    }},20000)
  }
  function summary(){
    $('#historySummary').textContent=home?(syncError?'Sync needs attention':pending().length?'Saving household activity…':'Private household · '+home.member):
      'This phone · Join a household'
    $('#privacyNote').textContent=home?'Everyone in the household can mark a finished timer emptied.':'Join with your private invitation to share timers and alerts.'
    $('#joinNotice').hidden=!!home
    $('#boardNotice').hidden=!home
    if(!home)return
    $('#boardState').textContent=boardError?'Updates paused':!boardReady?'Checking household timers…':pending().length?'Sharing changes…':'Household timers'
    $('#boardAlerts').hidden=!boardReady||!!(linked&&home.notify)
    $('#boardAlerts').textContent=home.notify?'Enable alerts':'Household alerts off'
    const hint=boardError||syncError||(pending().length?'Changes are waiting to sync. Other phones may still show the previous timer.':
      boardReady&&!clock?'Background check is off. Keep a household dashboard open for finish alerts.':'')
    $('#boardNote').textContent=hint
    $('#boardNote').hidden=!hint
    $('#boardNote').classList.toggle('error',!!(boardError||syncError))
  }
  function disconnect(){
    requestId++
    boardVersion++;board=[];boardReady=false;boardError='';skew=0;signalled.clear()
    storeHome(null)
    rows=[];more=false;loaded=false;syncError=''
    delete state.homeQueue
    for(const c of Object.values(state.cycles))delete c.shared
    write(K,JSON.stringify(state))
    identity=read('at-identity')||'Household'
    if(!MEMBERS.includes(identity))identity='Household'
    modal.close()
    render()
  }
  async function api(action,data={},auth=home){
    const ctl=new AbortController()
    const t=setTimeout(()=>ctl.abort(),15000)
    let response
    try{
      response=await fetch('/api/home/'+action,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
        keepalive:action==='save',signal:ctl.signal,
        body:JSON.stringify({session:auth?.session,device:alerts.deviceId(),...data})})
    }catch{throw Error('Can’t sync right now. Check your connection and try again.')}
    finally{clearTimeout(t)}
    const result=await response.json().catch(()=>null)
    if(!response.ok||!result){
      if(response.status===401&&auth===home&&action!=='join'){
        disconnect()
        warn('Please reopen your private invitation to connect this phone.')
      }
      throw Object.assign(Error(result?.error||'Household timers could not sync. Try again.'),{code:response.status})
    }
    return result
  }
  function record(k,c,kind,reserving=false){
    const ending=kind==='emptied'||kind==='cancelled'
    const preset=nameFor(k,Math.round(((c.originalDue||c.end)-c.start)/60000))
    if(kind==='start'&&home){c.shared=crypto.randomUUID();c.originalDue=c.end}
    const item={
      id:c.shared||crypto.randomUUID(),appliance:Object.hasOwn(BASE,k)?k:'sticker',
      preset:Object.hasOwn(BASE,k)?preset:'Custom',started:c.start,due:c.end,member:c.by,
      revision:c.revision=(c.revision||0)+1,
      outcome:ending?kind:null,closed:ending?Math.max(c.start,c.shared?homeTime():Date.now()):null,closedBy:ending?identity:null
    }
    if(home&&c.shared){
      boardVersion++
      if(reserving)return item
      if(ending)board=board.filter(r=>r.id!==item.id)
      state.homeQueue||={}
      state.homeQueue[item.id]=item
    }else if(ending){
      state.archive=[item,...(state.archive||[])].slice(0,localLimit)
    }
  }
  const pending=()=>Object.values(state.homeQueue||{})
  async function reserve(k,c){
    const current=home
    await flush()
    if(!home||current!==home)return false
    const item=record(k,c,'start',true)
    try{
      await api('save',{item})
    }catch(e){
      if(current!==home)return false
      if(e.code===409||e.code===403||e.code===400){
        await readBoard(true)
        const busy=board.find(r=>r.appliance===k)
        toast(busy?busy.member+' is already using this appliance. Timer unchanged.':e.message)
        return false
      }
      // Keep offline countdowns, but do not claim they have reached other phones.
      if(board.some(r=>r.appliance===k)){toast('This appliance was busy when last checked.');return false}
      state.homeQueue||={}
      state.homeQueue[item.id]=item
      boardError='Timer saved on this phone. Reconnect to share it with the household.'
    }
    return current===home
  }
  function flush(){
    if(!home||!pending().length)return Promise.resolve()
    if(syncing)return syncing
    const current=home
    syncing=(async()=>{
      while(current===home && pending().length){
        const item=pending()[0]
        try{await api('save',{item})}
        catch(e){
          if(e.code!==409&&e.code!==403)throw e
          const local=state.cycles[item.appliance]
          if(local?.shared===item.id){
            delete state.cycles[item.appliance]
            alerts.sync()
          }
          delete state.homeQueue[item.id]
          write(K,JSON.stringify(state))
          toast(e.message);render()
          continue
        }
        if(current!==home)return
        if(state.homeQueue?.[item.id]?.revision===item.revision){
          delete state.homeQueue[item.id]
          write(K,JSON.stringify(state))
        }
      }
      syncError=''
    })().catch(e=>{syncError=e.message}).finally(()=>{
      syncing=null;summary();drawList()
      if(home&&!pending().length)readBoard(true)
    })
    return syncing
  }
  async function reconnect(force=false){
    if(!home)return
    if(pending().length)await flush()
    if(home)await readBoard(force)
  }
  function readBoard(force=false){
    if(!home)return Promise.resolve()
    if(boardRequest&&!force)return boardRequest
    const version=++boardVersion
    const start=Date.now()
    const task=api('board').then(result=>{
      if(!home||version!==boardVersion)return
      if(result.member!==home.member){disconnect();return}
      const before=board
      const wasReady=boardReady
      const offset=result.now-(Date.now()+start)/2
      skew=Math.round(offset)
      board=result.items.filter(r=>(Object.hasOwn(BASE,r.appliance)||r.appliance==='sticker')&&!state.homeQueue?.[r.id])
      linked=result.linked;clock=result.clock;home.notify=result.notify
      if(result.emailPreference)emailPref=result.emailPreference
      if(Array.isArray(result.members))householdMembers=result.members
      boardReady=true;boardError=''
      let changed=false
      for(const [key,c] of Object.entries(state.cycles)){
        if(!c.shared||state.homeQueue?.[c.shared])continue
        const current=board.find(r=>r.id===c.shared)
        if(!current){delete state.cycles[key];changed=true}
        else if(current.revision>c.revision){
          c.end=current.due;c.revision=current.revision;c.notified=false;changed=true
        }
      }
      if(changed){write(K,JSON.stringify(state));alerts.sync()}
      const updated=JSON.stringify(before)!==JSON.stringify(board)
      if(wasReady&&updated){
        for(const c of remoteCycles())if(!before.some(x=>x.id===c.shared)&&c.end>homeTime())
          toast(c.by+' started '+(BASE[c.key]?.name||'an appliance').toLowerCase())
      }
      const finishedNow=checkRemote()
      if(changed||updated||finishedNow||!wasReady)render()
      if(updated&&$('#historyList')&&rows.length<=50)refresh()
    }).catch(e=>{
      if(home&&version===boardVersion){
        boardError='Unable to check the household. Timers may be out of date.'
        if(!boardReady)render()
      }
    }).finally(()=>{if(boardRequest===task)boardRequest=null;summary()})
    boardRequest=task
    return task
  }
  async function notifyDue(c,retries=3){
    const current=home
    if(!current||!c.shared)return
    let delay
    try{delay=(await api('due',{id:c.shared})).retryAfter}
    catch{delay=5000}
    // Some phones reach zero a fraction of a second before the server does.
    if(delay&&delay<600000&&retries>0)setTimeout(()=>{
      if(current===home)notifyDue(c,retries-1)
    },delay+250)
  }
  function checkRemote(){
    if(!home)return false
    let changed=false
    for(const c of remoteCycles()){
      const key=c.shared+'-'+c.end
      if(c.end>homeTime()||signalled.has(key))continue
      signalled.add(key)
      changed=true
      if(homeTime()-c.end<600000){
        toast(c.by+'’s '+(BASE[c.key]?.name||'appliance').toLowerCase()+' is ready'+(c.key==='freezer'?' · Move it to the fridge':''))
        notifyDue(c)
      }
    }
    return changed
  }
  async function emptyShared(id){
    try{
      await api('empty',{id})
      toast('Updated for everyone')
      await readBoard(true)
      if($('#historyList'))await refresh()
    }catch(e){
      toast(e.message)
      if(e.code===409)await readBoard(true)
      if($('#historyList')){syncError=e.message;drawList()}
    }
  }
  async function refresh(next=false){
    if(!home)return
    const seq=++requestId
    try{
      const result=await api('list',next?{cursor:rows.at(-1)}:{})
      if(seq!==requestId||!home)return
      if(home.member!==result.member){disconnect();return}
      home.notify=result.notify
      if(result.emailPreference)emailPref=result.emailPreference
      if(Array.isArray(result.members))householdMembers=result.members
      clock=result.clock;mail=result.mail;sms=result.sms
      if(!pending().length)syncError=''
      if(next)rows=rows.concat(result.items)
      else rows=result.items
      loaded=true;more=result.more
    }catch(e){if(seq===requestId)syncError=e.message}
    finally{summary();drawList()}
  }
  function list(){
    const items=new Map()
    if(home){
      for(const item of [...rows,...pending()])items.set(item.id,item)
    }else{
      for(const item of state.archive||[])items.set(item.id,item)
      for(const [k,c] of Object.entries(state.cycles)){
        if(!c.shared&&Object.hasOwn(defs(),k))items.set(k,{appliance:k,member:c.by,started:c.start,due:c.end,preset:c.label})
      }
    }
    return [...items.values()].sort((a,b)=>b.started-a.started)
  }
  const name=item=>BASE[item.appliance]?.name||'Appliance'
  const isReady=item=>!item.outcome&&item.due<=(home?homeTime():Date.now())
  const status=item=>item.outcome==='cancelled'?'Cancelled':item.outcome==='emptied'?(item.appliance==='freezer'?'Moved to fridge':'Emptied'):
    isReady(item)?(item.appliance==='freezer'?'Move to fridge':'Ready to empty'):'Running'
  const stamp=ms=>new Date(ms).toLocaleString([],{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
  const shortDate=(ms,start)=>new Date(ms).toDateString()===new Date(start).toDateString()?time(ms):stamp(ms)
  function lines(item){
    const result=['Started by '+item.member+' · '+stamp(item.started)]
    if(!item.closed||item.closed>=item.due){
      result.push((item.due<=(home?homeTime():Date.now())?'Finished':'Ends')+' · '+shortDate(item.due,item.started))
    }
    if(item.closed)result.push(status(item)+' by '+item.closedBy+' · '+shortDate(item.closed,item.started))
    return result
  }
  function title(item){
    return name(item)+(item.preset&&item.preset!==name(item)?' · '+item.preset:'')+' · '+Math.round((item.due-item.started)/60000)+' min'
  }
  function drawList(){
    if(!$('#historyList')||!modal.open)return
    const items=list()
    $('#logNotice').textContent=syncError||(home&&!loaded?'Checking household history…':home&&pending().length?'Waiting to sync changes…':'')
    $('#logNotice').hidden=!$('#logNotice').textContent
    $('#shareHistory').disabled=!items.length
    $('#moreHistory').hidden=!home||!more
    $('#historyList').innerHTML=items.map((item,i)=>{
      const ready=isReady(item)
      return '<article class="entry"><div class="entry-heading"><img width="43" height="43" alt="" src="/'+(Object.hasOwn(BASE,item.appliance)?item.appliance:'icon')+'.svg">'+
        '<div><h3>'+safe(title(item))+'</h3><span class="event-label '+(ready?'waiting':'')+'">'+status(item)+'</span></div></div>'+
        '<div class="timeline">'+lines(item).map(line=>'<p>'+safe(line)+'</p>').join('')+'</div>'+
        '<div class="entry-actions">'+(home&&ready?'<button class="soft" data-empty="'+i+'">'+(item.appliance==='freezer'?'Moved to fridge':'Mark emptied')+'</button>':'')+
        '<button class="outline" data-share="'+i+'" aria-label="Share '+safe(name(item))+' timer">Share</button></div></article>'
    }).join('')||'<p class="message">'+(home?'New timers from connected phones will appear here.':'New timers will appear here. Earlier erased timers can’t be recovered.')+'</p>'
    for(const btn of modal.querySelectorAll('[data-share]'))btn.onclick=()=>share([items[Number(btn.dataset.share)]])
    for(const btn of modal.querySelectorAll('[data-empty]'))btn.onclick=async()=>{
      const item=items[Number(btn.dataset.empty)]
      btn.disabled=true
      try{
        await flush()
        if(pending().length)throw Error('Connect to the internet to mark a shared timer emptied.')
        await emptyShared(item.id)
      }catch(e){syncError=e.message;drawList()}
    }
  }
  function panel(){
    showModal('Timer history','<div id="historyView" class="stack">'+
      (home?'<button id="homeAction" class="option"><span>Household · '+safe(home.member)+'</span><small>Settings</small></button>':
        '<div class="join-prompt"><p>Only timers on this phone are shown. Use your invitation to see the household list.</p><button id="homeAction" class="soft">Join household</button></div>')+
      '<div class="row log-tools"><button id="shareHistory" class="primary">Share history</button>'+
      (home?'<button id="reloadLog" class="outline">Refresh</button>':'')+'</div>'+
      '<p class="message" id="logNotice" role="status" hidden></p><div id="historyList"></div><button id="moreHistory" class="outline" hidden>Show older timers</button></div>')
    $('#homeAction').onclick=()=>home?account():join()
    $('#shareHistory').onclick=()=>share(list())
    $('#moreHistory').onclick=()=>refresh(true)
    if(home)$('#reloadLog').onclick=()=>{reconnect(true);refresh()}
    drawList()
    if(home){reconnect();refresh()}
  }
  function share(items){
    const heading=items.length===1?'Laundry Timer':'Laundry Timer · '+items.length+' timers'
    const report=heading+'\n\n'+items.map(item=>[title(item),...lines(item)].join('\n')).join('\n\n')
    const email='mailto:?subject='+encodeURIComponent(heading)+'&body='+encodeURIComponent(report.replaceAll('\n','\r\n'))
    const native=typeof navigator.share==='function'
    showModal('Share history','<p>Review '+(items.length===1?'this timer':items.length+' displayed timers')+' and choose who gets a copy.</p>'+
      '<textarea readonly aria-label="History to share" id="shareText"></textarea>'+
      '<button class="primary" id="shareTextButton">'+(native?'Share by text or email':'Copy for text or email')+'</button>'+
      '<div class="row log-tools"><button class="outline" id="emailHistory">Email draft</button><button class="soft" id="copyHistory">Copy</button></div>'+
      '<p class="message" role="status" id="shareResult" hidden></p><button id="backLog">Back to history</button>')
    $('#shareText').value=report
    const note=t=>{$('#shareResult').hidden=false;$('#shareResult').textContent=t}
    const copy=async()=>{
      try{await navigator.clipboard.writeText(report);note('Copied. Paste it into Messages or your email app.')}
      catch{$('#shareText').select();note('Choose Copy, then paste into Messages or email.')}
    }
    $('#copyHistory').onclick=copy
    $('#shareTextButton').onclick=async()=>{
      if(!native)return copy()
      try{await navigator.share({text:report})}
      catch(e){if(e.name!=='AbortError')note('Sharing is unavailable. Tap Copy to paste into Messages or email.')}
    }
    $('#emailHistory').onclick=()=>{if(email.length>1900)return copy();location.href=email}
    $('#backLog').onclick=panel
  }
  function join(code=''){
    if(home)return account()
    showModal('Join household','<p>Use your personal code from the invitation email. Your new timers, name and activity will be visible to the household.</p>'+
      '<form id="joinForm"><label>Invitation code<input id="joinCode" type="password" required autocomplete="off" maxlength="60" spellcheck="false"></label>'+
      '<label class="check-row"><input id="groupPush" type="checkbox" checked>Receive household start and finish notifications on this phone</label>'+
      '<p class="detail">All household members can see who started each timer. With alerts enabled, this phone can receive everyone’s starts and finishes.</p>'+
      '<p class="message error" id="joinError" role="alert" hidden></p><button class="primary" type="submit">Join household</button></form>')
    $('#joinCode').value=code
    $('#joinForm').onsubmit=async e=>{
      e.preventDefault()
      const button=$('#joinForm button')
      const value=normCode($('#joinCode').value)
      const session=authToken()
      const notify=$('#groupPush').checked
      button.disabled=true
      try{
        const result=await api('join',{code:value,notify},{session})
        if(result.emailPreference)emailPref=result.emailPreference
        if(Array.isArray(result.members))householdMembers=result.members
        storeHome({member:result.member,session,notify})
        identity=result.member
        write('at-identity',identity)
        render()
        await Promise.all([readBoard(true),refresh()])
        if(home)account()
      }catch(e){
        if($('#joinError')){$('#joinError').hidden=false;$('#joinError').textContent=e.message}
      }finally{button.disabled=false}
    }
  }
  function account(){
    if(!home)return
    refresh()
    const memberNames=householdMembers.length?householdMembers:MEMBERS.filter(m=>m!=='Household')
    const modeOption=(value,label)=>'<option value="'+value+'"'+(emailPref.mode===value?' selected':'')+'>'+label+'</option>'
    showModal('My household','<p>Connected as <strong>'+safe(home.member)+'</strong>. Your private invite links this browser to the household.</p>'+
      '<label class="check-row"><input id="groupPush" type="checkbox" '+(home.notify?'checked':'')+'>Receive household start and finish alerts on this phone</label>'+
      '<fieldset class="email-prefs"><legend>Email notifications</legend>'+
      '<label>Send me timer emails for<select id="emailMode">'+
      modeOption('everyone','Everyone’s timers')+modeOption('own','Only timers I set')+
      modeOption('selected','Selected people’s timers')+modeOption('none','No timer emails')+'</select></label>'+
      '<div id="emailSources"'+(emailPref.mode==='selected'?'':' hidden')+'>'+
      memberNames.map(m=>'<label class="check-row"><input type="checkbox" data-email-source="'+safe(m)+'"'+
        (emailPref.sources?.includes(m)?' checked':'')+'>'+safe(m)+(m===home.member?' (me)':'')+'</label>').join('')+
      '</div><p class="detail">Email only. Phone alerts and completion texts are separate.</p></fieldset>'+
      '<button id="pushSettings" class="soft">'+(alerts.connected()?'Notification settings':'Enable notifications')+'</button>'+
      '<dl><div><dt>Background check</dt><dd>'+(clock?'Active':'Pending')+'</dd></div><div><dt>Group email</dt><dd>'+(mail?'Connected':'Pending')+'</dd></div>'+
      '<div><dt>Completion texts</dt><dd>'+(sms==='error'?'Check SMSGate':sms?'Connected':'Pending')+'</dd></div></dl>'+
      (home.member==='Owner'?'<button id="smsSettings" class="outline">'+(sms?'Manage completion texts':'Set up completion texts')+'</button>':'')+
      '<p id="homeError" class="message error" role="status" hidden></p><button id="backLog" class="primary">View history</button><button id="leaveHome">Disconnect this phone</button>')
    const fail=e=>{if($('#homeError')){$('#homeError').textContent=e.message;$('#homeError').hidden=false}}
    $('#groupPush').onchange=async e=>{
      const input=e.target
      input.disabled=true
      try{await api('preferences',{notify:input.checked});home.notify=input.checked;storeHome(home);summary()}
      catch(e){input.checked=!input.checked;fail(e)}
      finally{input.disabled=false}
    }
    const saveEmailPref=async()=>{
      const prev=emailPref
      const mode=$('#emailMode').value
      let sources=[...modal.querySelectorAll('[data-email-source]:checked')].map(input=>input.dataset.emailSource)
      if(mode==='selected'&&!sources.length)sources=[home.member]
      $('#emailSources').hidden=mode!=='selected'
      for(const input of modal.querySelectorAll('[data-email-source]'))input.checked=sources.includes(input.dataset.emailSource)
      emailPref={mode,sources:mode==='selected'?sources:[]}
      try{
        const result=await api('preferences',{emailPreference:emailPref})
        if(result.emailPreference)emailPref=result.emailPreference
      }catch(e){emailPref=prev;fail(e);account()}
    }
    $('#emailMode').onchange=saveEmailPref
    for(const input of modal.querySelectorAll('[data-email-source]'))input.onchange=saveEmailPref
    $('#pushSettings').onclick=()=>alerts.panel()
    if($('#smsSettings'))$('#smsSettings').onclick=()=>smsSetup()
    $('#backLog').onclick=panel
    $('#leaveHome').onclick=async()=>{
      try{
        await flush()
        if(pending().length||Object.values(state.cycles).some(c=>c.shared))throw Error('Finish or cancel your shared timers and let them sync before disconnecting.')
        if(!confirm('Disconnect this browser? The household keeps the shared history. You can rejoin with your invitation.'))return
        await api('leave')
        disconnect()
      }catch(e){fail(e)}
    }
  }
  function smsSetup(){
    showModal('Completion texts','<p>Use your Android phone to send a text to all four household numbers when a timer finishes. No start texts.</p>'+
      '<ol class="steps"><li>Install <a href="https://docs.sms-gate.app/installation/" target="_blank" rel="noopener noreferrer">SMSGate for Android</a> and allow it to send SMS.</li>'+
      '<li>Enable Cloud Server, tap Start Service and sign up. Keep the phone online and the service running.</li>'+
      '<li>Enter the Cloud Server credentials from SMSGate. Use a separate account with just this phone.</li></ol>'+
      '<form id="smsForm" autocomplete="off"><label>SMSGate username<input required name="user" autocapitalize="none" autocomplete="off" spellcheck="false"></label>'+
      '<label>SMSGate password<input required name="secret" type="password" autocomplete="off"></label>'+
      '<p class="detail">The Site encrypts saved credentials. SMSGate processes the four numbers and alert text. Carrier charges may apply. Closed-app timers need the Google background check.</p>'+
      '<p class="message error" id="smsError" role="alert" hidden></p><button type="submit" class="primary">'+(sms?'Reconnect phone':'Connect phone')+'</button></form>'+
      (sms?'<button id="offSMS" class="danger">Stop completion texts</button>':'')+'<button id="backAccount">Back to household</button>')
    const form=$('#smsForm')
    const change=async data=>{
      const button=form.querySelector('button')
      button.disabled=true
      try{
        await api('gateway',data)
        sms=data.disconnect?false:'connected'
        form.reset()
        if($('#smsForm')&&home)account()
      }catch(e){if($('#smsError')){$('#smsError').hidden=false;$('#smsError').textContent=e.message}}
      finally{button.disabled=false}
    }
    form.onsubmit=e=>{e.preventDefault();change({username:form.elements.user.value.trim(),password:form.elements.secret.value})}
    if(sms)$('#offSMS').onclick=()=>change({disconnect:true})
    $('#backAccount').onclick=account
  }
  function finished(c){
    if(home && c.shared)notifyDue(c)
    drawList()
  }
  return {init,record,summary,connected,panel,account,join,flush,finished,remoteCycles,checkRemote,
    homeTime,reserve,emptyShared,readBoard,loading:()=>!!home&&!boardReady&&!boardError}
})()
