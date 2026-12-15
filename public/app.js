const $ = selector => document.querySelector(selector)
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icons = {
  play:'<path fill="currentColor" stroke="none" d="M5 4.5Q5 2 7.4 3.3L20 10.6q2 1.4 0 2.8L7.4 20.7Q5 22 5 19.5Z"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  close:'<path d="M6 6l12 12M6 18 18 6"/>',
  check:'<path d="m4 13 5 5L20 6"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/>',
  qr:'<path d="M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4m0 8v4a1 1 0 0 1-1 1h-4m-8 0H4a1 1 0 0 1-1-1v-4M7 7h3v3H7zm7 0h3v3h-3zM7 14h3v3H7zm7 0h.2m2.8 3h.2"/>',
  bell:'<path d="M18 9a6 6 0 0 0-12 0c0 5-2.3 5.6-2.3 7.1 0 .8.6 1.4 1.4 1.4h13.8c.8 0 1.4-.6 1.4-1.4C20.3 14.6 18 14 18 9ZM10 21q2 1.6 4 0M12 2v1"/>'
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>'
const MEMBERS=['Household','Owner','MemberTwo','Guest','MemberFour','MemberThree']
const BASE={
  washer:{name:'Washer',presets:[['Cold wash',37],['Warm wash',41],['Hot wash',57]]},
  dryer:{name:'Dryer',presets:[['More dry',60]]},
  dishwasher:{name:'Dishwasher',presets:[['Standard',115]]},
  freezer:{name:'Freezer drink',presets:[['Chill',15]]}
}
const DIRECT={
  'start/washer-cold':['washer',37,'Cold Wash','87VLYY'],
  'start/washer-warm':['washer',41,'Warm Wash','E4B9AC'],
  'start/washer-hot':['washer',57,'Hot Wash','N3PWGD'],
  'start/dryer':['dryer',60,'Dryer','XP4V81'],
  'start/dishwasher':['dishwasher',115,'Dishwasher','0B0KKM'],
  'start/drink':['freezer',15,'Drink Timer','AZ5WXR']
}
const K='appliance-timer-v1'
function warn(text){ $('#warning').textContent=text; $('#warning').hidden=!text }
function read(key){ try{return localStorage.getItem(key)}catch{return null} }
function write(key,value){
  try{ localStorage.setItem(key,value) }
  catch{warn('Storage is unavailable. Keep this page open so you don’t lose your timers.')}
}
function load(){
  let data
  try{data=JSON.parse(read(K))}catch{}
  if (!data || typeof data!=='object') data={}
  data.custom ||= {}
  data.cycles ||= {}
  return data
}
let state=load(), identity=read('at-identity') || MEMBERS[Number(document.cookie.match(/(?:^|; )timerMember=(\d)/)?.[1])] || MEMBERS[0]
if (!MEMBERS.includes(identity)) identity=MEMBERS[0]
function defs(){
  const defs={...BASE}
  for (const s of state.stickers||[]) {
    if (/^[a-zA-Z0-9_-]{1,36}$/.test(s.code)) defs['sticker-'+s.code]={name:s.name,presets:[[s.name,Number(s.minutes)]]}
  }
  return defs
}
const minutes = k => Math.max(1,Math.min(1440,Math.round(Number(state.custom[k])||defs()[k].presets[0][1])))
const nameFor = (k,n) => defs()[k].presets.find(p=>p[1]===n)?.[0] || 'Custom'
const time = t => new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
const modal=$('#modal')
let cleanup
function showModal(title,content,onClose){
  cleanup?.()
  cleanup=onClose
  $('#modal-title').textContent=title
  $('#content').innerHTML=content
  if (!modal.open) modal.showModal()
}
modal.onclose=()=>{cleanup?.();cleanup=null}
$('#close').onclick=()=>modal.close()
$('#close').innerHTML=icon('close')
modal.onclick=e=>{
  if(e.target!==modal)return
  const r=modal.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()
}
let toastTimer
function toast(text){
  clearTimeout(toastTimer)
  $('#toast').textContent=text
  $('#toast').hidden=false
  toastTimer=setTimeout(()=>$('#toast').hidden=true,2700)
}
function chooseMember(){
  if(timerHistory.connected())return timerHistory.account()
  showModal('Who’s using this phone?', '<p>We’ll remember your choice for new timers.</p>'+
    MEMBERS.map(m=>'<button class="option" data-member="'+m+'" aria-pressed="'+(identity===m)+'"><span>'+m+
      (m==='Owner'?' <small>· Admin</small>':m==='Household'?' <small>· No name</small>':'')+'</span>'+(identity===m?icon('check'):'')+'</button>').join(''))
  for(const button of modal.querySelectorAll('[data-member]')) button.onclick=()=>{
    identity=button.dataset.member
    write('at-identity',identity)
    document.cookie='timerMember='+MEMBERS.indexOf(identity)+'; Path=/; Max-Age=31536000; SameSite=Lax; Secure'
    modal.close()
    render()
    toast('Saved on this phone')
  }
}
$('#member').onclick=chooseMember
function editTimer(k){
  const a=defs()[k], current=minutes(k)
  showModal(a.name+' timer',(k==='dryer'?'<p>Permanent press · More dry</p>':'')+
    a.presets.map(([name,n])=>'<button class="option" aria-pressed="'+(n===current)+'" data-min="'+n+'">'+esc(name)+'<span>'+n+' min</span></button>').join('')+
    '<form><label>Custom minutes<input type="number" required min="1" max="1440" step="1" inputmode="numeric" value="'+current+'"></label><button class="primary">Save duration</button></form>')
  const save=n=>{
    state.custom[k]=n
    write(K,JSON.stringify(state))
    modal.close()
    render()
    $('#card-'+k+' .preset')?.focus({preventScroll:true})
  }
  for(const b of modal.querySelectorAll('[data-min]')) b.onclick=()=>save(Number(b.dataset.min))
  $('dialog form').onsubmit=e=>{e.preventDefault();save($('dialog input').valueAsNumber)}
}
const starting=new Set()
const clockFor=c=>c.shared?timerHistory.homeTime():Date.now()
function card(k,cycle){
  const a=defs()[k]||{name:'Appliance'},n=cycle?0:minutes(k),name=esc(a.name)
  const art='<img class="art" alt="" src="/'+(Object.hasOwn(BASE,k)?k:'icon')+'.svg">'
  const attr='id="card-'+(cycle?.remote?'shared-'+cycle.shared:k)+'" tabindex="-1" data-key="'+k+'"'
  if (!cycle) return '<article '+attr+' class="card quick">'+art+
    '<div class="appliance"><h3>'+name+'</h3><button class="preset" data-act="edit" aria-haspopup="dialog" aria-label="Change '+name+' duration, '+n+(n===1?' minute':' minutes')+'"><span>'+
    esc(nameFor(k,n))+' · '+n+' min</span>'+icon('down')+'</button></div>'+
    '<button class="primary start" data-act="start" aria-label="Start '+name+'" '+(starting.has(k)?'disabled>Checking…':('>'+icon('play')+'Start'))+'</button></article>'
  const running=cycle.end>clockFor(cycle),drink=k==='freezer'
  const preset=cycle.label&&cycle.label!==a.name&&cycle.label!=='Drink Timer'?' · '+esc(cycle.label):''
  const label='Started by <strong>'+esc(cycle.by)+'</strong>'+preset
  const localOnly=timerHistory.connected()&&!cycle.shared
  const badge=running?(drink?'Chilling':'Busy'):'Ready'
  const finish=drink?'Move the drink to the fridge.':'Ready to empty.'
  const times=' data-start="'+Number(cycle.start)+'" data-end="'+Number(cycle.end)+'"'+(cycle.shared?' data-event="'+esc(cycle.shared)+'"':'')
  const controls=cycle.remote&&running?'':'<div class="actions">'+
    (running?'<button class="soft" data-act="5">+5 min</button><button class="soft" data-act="15">+15 min</button>':'')+
    '<button class="'+(running?'outline':'primary')+'" data-act="'+(cycle.remote?'sharedEmpty':'empty')+'">'+icon('check')+(drink?'Moved to fridge':'Mark emptied')+'</button>'+
    (cycle.remote?'':'<button class="danger" data-act="cancel">Cancel</button>')+'</div>'
  return '<article '+attr+times+' class="card cycle '+(running?'running':'ready')+'">'+
    '<div class="cycle-info">'+art+'<div class="appliance"><h3>'+name+'</h3><p class="detail">'+label+'</p>'+
    (localOnly?'<small>Only on this phone</small>':'')+'</div><span class="occupancy">'+badge+'</span></div>'+
    (running?'<div class="cycle-time"><strong class="countdown" role="timer"></strong><span>Ends at '+time(cycle.end)+'</span></div><div class="progress"><i></i></div>':
      '<p class="finish-note"><strong>'+finish+'</strong> Finished at '+time(cycle.end)+'.</p>')+controls+'</article>'
}
function render(){
  $('#member').innerHTML='<span class="avatar" aria-hidden="true">'+(identity==='Household'?icon('user'):identity[0])+'</span>'+esc(identity)+icon('down')
  const keys=Object.keys(defs())
  const active=keys.filter(k=>state.cycles[k]).map(k=>({...state.cycles[k],key:k})).concat(timerHistory.remoteCycles())
    .sort((a,b)=>a.end-b.end)
  const running=[],ready=[]
  for(const c of active)(c.end>clockFor(c)?running:ready).push(c)
  const available=keys.filter(k=>!active.some(c=>c.key===k))
  function group(title,list,cls){
    return list.length?'<div class="section-bar '+cls+'"><h2>'+title+' <span class="count">'+list.length+'</span></h2></div><div class="grid">'+list.map(c=>card(c.key,c)).join('')+'</div>':''
  }
  $('#status').innerHTML=active.length?group(ready.every(c=>c.key==='freezer')?'Ready now':'Ready to empty',ready,'finished')+group('Running',running,''):timerHistory.loading()?'':
    '<section class="idle"><div><h2>No timers running</h2><p>Start a timer below or scan an appliance QR code.</p></div><img src="/basket.svg" width="260" height="150" alt=""></section>'
  $('#new-title').textContent=available.length?'Start a timer':'All appliances in use'
  $('#choices').innerHTML=available.map(k=>card(k)).join('')
  $('#available').hidden=timerHistory.loading()
  timerHistory.summary()
  updateClocks()
}
function updateClocks(){
  for(const el of document.querySelectorAll('.running')){
    const now=el.dataset.event?timerHistory.homeTime():Date.now()
    const c={start:Number(el.dataset.start),end:Number(el.dataset.end)}
    const secs=Math.max(0,Math.ceil((c.end-now)/1000))
    const pad=n=>String(n).padStart(2,'0')
    el.querySelector('.countdown').textContent=(secs>=3600?Math.floor(secs/3600)+':':'')+pad(Math.floor(secs/60)%60)+':'+pad(secs%60)
    el.querySelector('.progress i').style.width=(Math.min(1,Math.max(0,(now-c.start)/(c.end-c.start)))*100)+'%'
  }
}
function focusCard(k){
  const el=$('#card-'+k)||[...document.querySelectorAll('.cycle')].find(c=>c.dataset.key===k)
  if(!el)return
  el.focus({preventScroll:true})
  el.scrollIntoView({block:'nearest'})
}
function commit(startKey){
  write(K,JSON.stringify(state))
  render()
  alerts.sync(startKey)
  timerHistory.flush()
}
async function start(k,n,label){
  if(starting.has(k))return
  if(timerHistory.connected()&&state.cycles[k]?.shared)await timerHistory.readBoard(true)
  if (state.cycles[k]) {
    focusCard(k)
    toast(state.cycles[k].end>clockFor(state.cycles[k])?'Already running · time unchanged':k==='freezer'?'Mark the drink moved before starting again':'Mark emptied before starting again')
    return
  }
  const now=timerHistory.connected()?timerHistory.homeTime():Date.now()
  const cycle={by:identity,start:now,end:now+n*60000,label}
  if(timerHistory.connected()){
    starting.add(k)
    render()
    let accepted=false
    try{accepted=await timerHistory.reserve(k,cycle)}
    finally{starting.delete(k)}
    if(!accepted){render();focusCard(k);return}
  }
  state.cycles[k]=cycle
  state.custom[k]=n
  commit(k)
  focusCard(k)
  const name=defs()[k].name
  alerts.local(k,state.cycles[k],name+' started',identity+' · '+n+' min · Ends at '+time(state.cycles[k].end),true)
  toast(name+' started · '+n+' min')
  if(cycle.shared)timerHistory.readBoard(true)
}
$('main').addEventListener('click',e=>{
  const button=e.target.closest('[data-act]')
  if(!button)return
  const k=button.closest('[data-key]').dataset.key,act=button.dataset.act
  if(act==='sharedEmpty'){
    button.disabled=true
    timerHistory.emptyShared(button.closest('[data-event]').dataset.event).finally(()=>button.disabled=false)
    return
  }
  const cycle=state.cycles[k]
  if (act==='edit') return editTimer(k)
  if (act==='start') return start(k,minutes(k),nameFor(k,minutes(k)))
  if(!cycle)return
  if(act==='5' || act==='15'){
    if(cycle.end<=clockFor(cycle))return tick()
    cycle.end+=Number(act)*60000
    timerHistory.record(k,cycle,'extend')
    commit()
    toast('Added '+act+' minutes')
  }else if(act==='empty'||act==='cancel'){
    timerHistory.record(k,cycle,act==='empty'?'emptied':'cancelled')
    delete state.cycles[k]
    commit()
    toast(defs()[k].name+(act==='empty'?(k==='freezer'?' moved to fridge':' marked emptied'):' timer cancelled'))
  }
})
function route(){
  const key=location.hash.replace(/^#\/?/,'')
  if(!key)return
  // Consume the URL once. Reloading, extending or emptying must never start a second cycle.
  history.replaceState(null,'',location.pathname+location.search)
  if(key.startsWith('join/'))return timerHistory.join(key.slice(5))
  if(key==='history')return timerHistory.panel()
  if(Object.hasOwn(DIRECT,key))start(...DIRECT[key])
  else if(Object.hasOwn(defs(),key))timerHistory.readBoard().then(()=>focusCard(key))
}
function scan(){
  let stream,interval,closed=false,busy=false
  function stop(){
    closed=true
    clearInterval(interval)
    stream?.getTracks().forEach(t=>t.stop())
  }
  showModal('Scan an appliance QR','<video muted autoplay playsinline hidden></video><p id="camera">Allow camera access or enter a sticker code.</p>'+
    '<form><label>Sticker code or QR link<input autocomplete="off" required placeholder="e.g. AZ5WXR"></label><button class="primary">Start timer</button></form>',stop)
  function accept(raw){
    const path=String(raw).split('#/').at(-1).trim()
    const code=String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g,'')
    let item=Object.hasOwn(DIRECT,path)?DIRECT[path]:Object.values(DIRECT).find(d=>code.endsWith(d[3]))
    if(!item){
      const key=Object.keys(defs()).find(k=>k.startsWith('sticker-')&&code.endsWith(k.slice(8).toUpperCase()))
      if(key)item=[key,minutes(key),defs()[key].name]
    }
    if(!item){$('#camera').textContent='Sticker not recognized. Try an appliance QR or the printed code.';return}
    stop()
    modal.close()
    start(...item)
  }
  $('dialog form').onsubmit=e=>{e.preventDefault();accept($('dialog input').value)}
  ;(async()=>{
    try{
      const detector=new BarcodeDetector({formats:['qr_code']})
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
      if(closed)return stop()
      const video=$('video')
      video.srcObject=stream
      video.hidden=false
      await video.play()
      if(closed)return stop()
      $('#camera').textContent='Point the camera at the appliance QR to start.'
      interval=setInterval(async()=>{
        if(busy||!video.videoWidth)return
        busy=true
        try{
          const results=await detector.detect(video)
          if(!closed&&results.length)accept(results[0].rawValue)
        }catch{ if(!closed)$('#camera').textContent='Unable to read the code. Try manual entry.' }
        finally{busy=false}
      },400)
    }catch{
      if(!closed){stop();$('#camera').textContent='Use your phone’s Camera app to open the QR link, or enter the printed sticker code below.'}
    }
  })()
}
$('#scan').innerHTML=icon('qr')+'Scan QR'
$('#scan').onclick=scan
$('#bell').innerHTML=icon('bell')
$('#notifications').onclick=()=>alerts.panel()
function tick(){
  let any=false
  const remoteChanged=timerHistory.checkRemote()
  for(const [k,c] of Object.entries(state.cycles)){
    if(!Object.hasOwn(defs(),k)||c.end>clockFor(c)||c.notified)continue
    c.notified=true
    timerHistory.finished(c)
    any=true
    const name=defs()[k].name
    toast(name+' finished')
    if(clockFor(c)-c.end<600000) alerts.local(k,c,name+' finished',k==='freezer'?'Move the drink to the fridge now.':'Ready to empty.',false)
  }
  if(any){write(K,JSON.stringify(state));render()}
  else if(remoteChanged)render()
  else updateClocks()
}
window.addEventListener('storage',e=>{
  if(e.key===K){state=load();render()}
  if(e.key==='at-identity' && MEMBERS.includes(e.newValue)&&!timerHistory.connected()){identity=e.newValue;render()}
})
window.addEventListener('hashchange',route)
window.addEventListener('pageshow',e=>{if(e.persisted){state=load();render();tick();route()}})
document.addEventListener('visibilitychange',()=>{if(!document.hidden){tick();alerts.refresh()}})
window.addEventListener('online',()=>alerts.refresh())
alerts.init()
timerHistory.init()
render()
route()
tick()
setInterval(tick,1000)
