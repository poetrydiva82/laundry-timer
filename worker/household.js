const safePresets=['Cold wash','Warm wash','Hot wash','More dry','Standard','Chill','Custom']
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const cycleColumns='cycle_id AS id,member,appliance,preset,started,due,revision,outcome,closed,closed_by AS closedBy'
const readMembers=env=>JSON.parse(env.HOUSEHOLD_ACCESS || '{}')
const isCurrent=(members,s)=>s && Object.hasOwn(members,s.member) && members[s.member]===s.invite_digest

const emailModes=['none','own','selected','everyone']
function normalizeEmailPreference(value,members){
  if(typeof value==='string')value={mode:value}
  if(!value||typeof value!=='object'||!emailModes.includes(value.mode))return null
  const raw=value.sources===undefined?[]:value.sources
  if(!Array.isArray(raw)||raw.length>64)return null
  const sources=[]
  for(const name of raw){
    if(typeof name!=='string'||!Object.hasOwn(members,name))return null
    if(!sources.includes(name))sources.push(name)
  }
  return {mode:value.mode,sources:value.mode==='selected'?sources:[]}
}
function emailDefaults(env,members){
  let parsed={}
  try{parsed=JSON.parse(env.HOUSEHOLD_EMAIL_DEFAULTS||'{}')}catch{return {}}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {}
  const out={}
  for(const [member,value] of Object.entries(parsed)){
    const pref=Object.hasOwn(members,member)?normalizeEmailPreference(value,members):null
    if(pref)out[member]=pref
  }
  return out
}
async function storedEmailPreferences(db,members){
  try{
    const rows=await statement(db,'SELECT member,mode,sources FROM household_email_preferences').all()
    const out={}
    for(const row of rows.results){
      if(!Object.hasOwn(members,row.member))continue
      let sources=[]
      try{sources=JSON.parse(row.sources||'[]')}catch{sources=[]}
      const pref=normalizeEmailPreference({mode:row.mode,sources},members)
      if(pref)out[row.member]=pref
    }
    return out
  }catch{return {}}
}
async function emailPreferenceFor(env,db,member,members){
  const stored=await storedEmailPreferences(db,members)
  return stored[member]||emailDefaults(env,members)[member]||{mode:'everyone',sources:[]}
}
function wantsTimerEmail(pref,recipient,starter){
  if(pref.mode==='everyone')return true
  if(pref.mode==='own')return recipient===starter
  if(pref.mode==='selected')return pref.sources.includes(starter)
  return false
}
function readMailboxes(env){
  let parsed
  try{parsed=JSON.parse(env.HOUSEHOLD_MAILBOXES||'null')}catch{return {legacy:[],mapped:[]}}
  if(Array.isArray(parsed))return {legacy:parsed.filter(a=>typeof a==='string'&&a),mapped:[]}
  if(parsed&&typeof parsed==='object')return {legacy:[],mapped:Object.entries(parsed).filter(([,a])=>typeof a==='string'&&a)}
  return {legacy:[],mapped:[]}
}

async function householdAPI(env,ctx,action,device,data,vapid){
  const db=env.DB, now=Date.now()
  const members=readMembers(env)
  if(!env.HOUSEHOLD_ACCESS)return problem('Household setup is pending.',503)
  if(typeof data.session!=='string'||!/^[0-9a-f]{64}$/.test(data.session))return problem('Please join with your private invitation.',401)
  const sid=await hash(data.session)
  if(action==='join'){
    const code=String(data.code||'').toLowerCase().replace(/[\s-]/g,'')
    if(!/^[a-f0-9]{32}$/.test(code))return problem('Check the code from your invitation.',403)
    const digest=await hash(code)
    const member=Object.keys(members).find(name=>members[name]===digest)
    if(!member)return problem('This invitation is invalid or has been replaced.',403)
    await statement(db,'INSERT INTO household_sessions(session_id,member,invite_digest,device,joined,notify) VALUES(?,?,?,?,?,?) ON CONFLICT(device) DO UPDATE SET session_id=excluded.session_id,member=excluded.member,invite_digest=excluded.invite_digest,joined=excluded.joined,notify=excluded.notify',
      sid,member,digest,device,now,data.notify===true?1:0).run()
    return json({member,notify:data.notify===true,members:Object.keys(members),emailPreference:await emailPreferenceFor(env,db,member,members)})
  }
  const person=await statement(db,'SELECT * FROM household_sessions WHERE session_id=? AND device=?',sid,device).first()
  if(!isCurrent(members,person))return problem('This phone is no longer connected. Open your private invitation again.',401)
  if(action==='gateway'){
    if(person.member!=='Owner')return problem('Only the household owner can connect a phone.',403)
    return configureGateway(env,data,now)
  }
  if(action==='leave'){
    await statement(db,'DELETE FROM household_sessions WHERE session_id=? AND device=?',sid,device).run()
    return json({ok:true})
  }
  if(action==='preferences'){
    let emailPreference
    if(Object.hasOwn(data,'emailPreference')){
      emailPreference=normalizeEmailPreference(data.emailPreference,members)
      if(!emailPreference)return problem('Choose whose timers you want email notifications from.')
    }
    if(Object.hasOwn(data,'notify'))
      await statement(db,'UPDATE household_sessions SET notify=? WHERE session_id=?',data.notify===true?1:0,sid).run()
    if(emailPreference){
      try{
        await statement(db,'INSERT INTO household_email_preferences(member,mode,sources) VALUES(?,?,?) ON CONFLICT(member) DO UPDATE SET mode=excluded.mode,sources=excluded.sources',
          person.member,emailPreference.mode,JSON.stringify(emailPreference.sources)).run()
      }catch{return problem('Email preferences are not available yet. Please try again later.',503)}
    }
    return json({ok:true,emailPreference:emailPreference||await emailPreferenceFor(env,db,person.member,members)})
  }
  if(action==='board'){
    // The shared dashboard must include every unfinished or unemptied cycle regardless of history pagination.
    const [active,clock,sub]=await Promise.all([
      statement(db,'SELECT '+cycleColumns+', (source=? AND member=?) AS mine FROM household_cycles WHERE outcome IS NULL ORDER BY due,cycle_id',device,person.member).all(),
      statement(db,'SELECT at_ms FROM heartbeat WHERE name=?','clock').first(),
      statement(db,'SELECT 1 AS linked FROM devices WHERE id=?',device).first()
    ])
    return json({now,member:person.member,notify:!!person.notify,members:Object.keys(members),emailPreference:await emailPreferenceFor(env,db,person.member,members),linked:!!sub,clock:!!clock&&now-clock.at_ms<150000,
      items:active.results.map(row=>({...row,mine:!!row.mine}))})
  }
  if(action==='due'){
    // Any connected dashboard can wake delivery. The server checks the actual deadline and claims each alert once.
    const finished=await statement(db,'SELECT source,appliance,due FROM household_cycles WHERE cycle_id=? AND due>? AND (closed IS NULL OR closed>=due)',String(data.id),now-600000).first()
    if(finished?.due>now)return json({ok:true,retryAfter:finished.due-now})
    if(finished){
      ctx.waitUntil(dispatchHousehold(env,vapid,false))
      // Also wake the starting phone's own scheduled alert when a different phone reports the finish.
      if(finished.source!==device)ctx.waitUntil(deliverSource(db,vapid,finished))
    }
    return json({ok:true})
  }
  if(action==='list'){
    const cursor=data.cursor
    const hasCursor=cursor&&Number.isSafeInteger(cursor.started)&&uuidPattern.test(cursor.id)
    const stmt='SELECT '+cycleColumns+' FROM household_cycles '+
      (hasCursor?'WHERE (started,cycle_id)<(?,?) ':'')+'ORDER BY started DESC,cycle_id DESC LIMIT ?'
    const page=await statement(db,stmt,...(hasCursor?[cursor.started,cursor.id]:[]),51).all()
    const clock=await statement(db,'SELECT at_ms FROM heartbeat WHERE name=?','clock').first()
    const mail=await statement(db,'SELECT at_ms FROM heartbeat WHERE name=?','mail').first()
    const sms=await statement(db,'SELECT last_code FROM text_gateway WHERE owner=?','Owner').first()
    return json({member:person.member,notify:!!person.notify,members:Object.keys(members),emailPreference:await emailPreferenceFor(env,db,person.member,members),more:page.results.length>50,
      sms:!sms?false:sms.last_code===null||sms.last_code>=200&&sms.last_code<300?'connected':'error',
      items:page.results.slice(0,50),clock:!!clock&&now-clock.at_ms<150000,mail:!!mail&&now-mail.at_ms<150000})
  }
  if(action==='empty'){
    if(!uuidPattern.test(data.id))return problem('Select a finished timer.')
    const updated=await statement(db,
      "UPDATE household_cycles SET outcome='emptied',closed=?,closed_by=?,revision=revision+1 WHERE cycle_id=? AND due<=? AND outcome IS NULL RETURNING cycle_id",
      now,person.member,data.id,now).first()
    if(!updated)return problem('This timer has changed. Refresh history and try again.',409)
    ctx.waitUntil(dispatchHousehold(env,vapid,false))
    return json({ok:true})
  }
  if(action!=='save')return problem('Unknown history request.',404)
  const item=data.item||{}
  const {id,appliance,preset,started,due,revision,outcome=null,closed=null}=item
  if(!uuidPattern.test(id)||!Object.hasOwn(applianceNames,appliance)||!safePresets.includes(preset)||
    !Number.isSafeInteger(started)||!Number.isSafeInteger(due)||started<=0||started>now+300000||
    due-started<60000||due-started>7*86400000||!Number.isSafeInteger(revision)||revision<1||
    ![null,'cancelled','emptied'].includes(outcome)||
    (outcome===null?closed!==null:!Number.isSafeInteger(closed)||closed<started||closed>now+300000)){
    return problem('Check the timer details and your phone’s clock.')
  }
  // Check occupancy and save in one SQLite statement. A second phone cannot win the same start.
  // Closed snapshots may still arrive after an offline phone reconnects.
  const updated=await statement(db,
    'INSERT INTO household_cycles(cycle_id,source,member,appliance,preset,started,due,revision,outcome,closed,closed_by,saved) SELECT ?,?,?,?,?,?,?,?,?,?,?,? '+
    "WHERE ? IS NOT NULL OR ?='sticker' OR NOT EXISTS (SELECT 1 FROM household_cycles WHERE appliance=? AND outcome IS NULL AND cycle_id<>?) "+
    'ON CONFLICT(cycle_id) DO UPDATE SET due=excluded.due,revision=excluded.revision,outcome=excluded.outcome,closed=excluded.closed,closed_by=excluded.closed_by '+
    'WHERE source=excluded.source AND member=excluded.member AND started=excluded.started AND appliance=excluded.appliance AND due<=excluded.due AND revision<excluded.revision AND outcome IS NULL RETURNING cycle_id',
    id,device,person.member,appliance,preset,started,due,revision,outcome,closed,outcome?person.member:null,now,outcome,appliance,appliance,id).first()
  if(!updated){
    const existing=await statement(db,'SELECT source,member FROM household_cycles WHERE cycle_id=?',id).first()
    if(existing&&(existing.source!==device||existing.member!==person.member))return problem('Only the starting phone can edit this timer.',403)
    if(!existing)return problem('This appliance is already in use. The existing timer has been kept.',409)
  }
  if(updated)ctx.waitUntil(dispatchHousehold(env,vapid,false))
  return json({ok:true})
}

async function deliverSource(db,vapid,c){
  const jobs=await statement(db,'SELECT tag FROM alerts WHERE device=? AND appliance=? AND due=?',c.source,c.appliance,c.due).all()
  await Promise.all(jobs.results.map(job=>deliver(db,vapid,c.source,job.tag)))
}
function householdMessage(c,kind){
  const name=applianceNames[c.appliance]
  const start=kind==='start'
  const duration=Math.round((c.due-c.started)/60000)
  const drink=c.appliance==='freezer'
  return {
    title:c.member+'’s '+name.toLowerCase()+(start?' started':drink?' is ready':' finished'),
    body:start?duration+' min · '+(drink?'Drink chilling in the freezer.':name+' in use.'):
      (c.outcome==='emptied'?(drink?'Already moved to the fridge.':'Already marked emptied.'):drink?'Move the drink to the fridge now.':'Ready to empty.'),
    tag:'home-'+c.cycle_id+'-'+kind
  }
}

// Claims are per event and recipient. Recheck the current due time and outcome when claiming.
async function claimHome(db,c,kind,target,now){
  const due=kind==='finish'?c.due:c.started
  return statement(db,
    'INSERT INTO household_delivery(cycle_id,kind,target,attempt,lease_until) '+
    'SELECT cycle_id,?,?,1,? FROM household_cycles WHERE cycle_id=? AND revision=? AND (closed IS NULL OR closed>=?) '+
    'ON CONFLICT(cycle_id,kind,target) DO UPDATE SET attempt=attempt+1,lease_until=excluded.lease_until '+
    'WHERE sent_at IS NULL AND lease_until<? AND attempt<4 RETURNING attempt',
    kind,target,now+90000,c.cycle_id,c.revision,due,now).first()
}
async function householdPush(env,vapid,c,kind,to,now){
  const db=env.DB
  if(!await claimHome(db,c,kind,to.device,now))return
  const row=await statement(db,'SELECT s.member,s.invite_digest,d.subscription FROM household_sessions s JOIN devices d ON d.id=s.device WHERE s.session_id=? AND s.notify=1',to.session_id).first()
  if(!isCurrent(readMembers(env),row))return
  try{
    const res=await sendPush(JSON.parse(row.subscription),householdMessage(c,kind),vapid)
    if(res.ok)await statement(db,'UPDATE household_delivery SET sent_at=? WHERE cycle_id=? AND kind=? AND target=?',now,c.cycle_id,kind,to.device).run()
    else if(res.status===404||res.status===410)await statement(db,'DELETE FROM devices WHERE id=? AND subscription=?',to.device,row.subscription).run()
    else console.warn('Household push returned '+res.status)
    await res.body?.cancel().catch(()=>{})
  }catch{console.warn('Unable to send a household push.')}
}
async function dispatchHousehold(env,vapid,withMail){
  const db=env.DB,now=Date.now(),since=now-600000
  const notices=[]
  const mailboxes=withMail?readMailboxes(env):{legacy:[],mapped:[]}
  const mailCount=mailboxes.legacy.length+mailboxes.mapped.length
  if(mailCount)await statement(db,"INSERT INTO heartbeat(name,at_ms) VALUES('mail',?) ON CONFLICT(name) DO UPDATE SET at_ms=excluded.at_ms",now).run()
  // A start has already happened when it is saved, even if the originating clock runs slightly fast.
  const recent=await statement(db,'SELECT * FROM household_cycles WHERE (started BETWEEN ? AND ?) OR (due BETWEEN ? AND ?) ORDER BY started DESC LIMIT 24',since,now+300000,since,now).all()
  if(!recent.results.length)return notices
  const phones=await statement(db,'SELECT s.* FROM household_sessions s JOIN devices d ON d.id=s.device WHERE s.notify=?',1).all()
  const members=readMembers(env)
  const storedPrefs=mailboxes.mapped.length?await storedEmailPreferences(db,members):{}
  const defaultPrefs=mailboxes.mapped.length?emailDefaults(env,members):{}
  const gateway=await statement(db,'SELECT * FROM text_gateway WHERE owner=?','Owner').first()
  for(const c of recent.results){
    for(const kind of ['start','finish']){
      const at=kind==='start'?c.started:c.due
      if(at<since||kind==='finish'&&at>now||c.closed!==null&&c.closed<at)continue
      if(kind==='start'&&(c.saved>=c.due||c.closed!==null&&c.closed<c.due))continue
      // The initiating browser already receives its own start and finish alerts.
      const others=phones.results.filter(p=>isCurrent(members,p)&&p.device!==c.source&&p.joined<=at+2000)
      await Promise.all(others.map(to=>householdPush(env,vapid,c,kind,to,now)))
      if(gateway&&kind==='finish'&&at>=gateway.connected)await sendCompletionText(env,gateway,c,now)
      // Legacy unmapped mailbox arrays keep the old all-recipients behavior until
      // deployment converts HOUSEHOLD_MAILBOXES to a member-to-address object.
      const recipients=mailboxes.legacy.length?mailboxes.legacy:
        mailboxes.mapped.filter(([member])=>Object.hasOwn(members,member)&&
          wantsTimerEmail(storedPrefs[member]||defaultPrefs[member]||{mode:'everyone',sources:[]},member,c.member))
          .map(([,address])=>address)
      if(recipients.length && await claimHome(db,c,kind,'mail',now)){
        const msg=householdMessage(c,kind)
        notices.push({id:c.cycle_id,kind,at,recipients,subject:'Laundry Timer · '+msg.title,body:msg.body})
      }
    }
  }
  return notices
}
async function confirmMail(db,request,now){
  const data=await request.json()
  if(!Array.isArray(data.sent)||data.sent.length>48)return problem('Expected a delivery receipt.')
  const updates=data.sent.filter(r=>uuidPattern.test(r?.id)&&['start','finish'].includes(r?.kind)).map(r=>
    statement(db,"UPDATE household_delivery SET sent_at=? WHERE cycle_id=? AND kind=? AND target='mail' AND sent_at IS NULL",now,r.id,r.kind))
  if(updates.length)await db.batch(updates)
  return json({ok:true})
}

// Only a signed-in owner can link the Android sender. No browser supplies recipients or message text.
const gatewayBase='https://api.sms-gate.app/3rdparty/v1'
async function gatewayKey(env){
  return crypto.subtle.importKey('raw',decode(env.SMSGATE_STORAGE_KEY),'AES-GCM',false,['encrypt','decrypt'])
}
async function configureGateway(env,data,now){
  if(data.disconnect===true){
    await statement(env.DB,'DELETE FROM text_gateway WHERE owner=?','Owner').run()
    return json({ok:true})
  }
  if(!env.SMSGATE_STORAGE_KEY||!env.HOUSEHOLD_PHONES)return problem('The household texting service is not set up.',503)
  if(typeof data.username!=='string'||!data.username||data.username.length>128||/[:\s]/.test(data.username)||
    typeof data.password!=='string'||!data.password||data.password.length>256)return problem('Enter your SMSGate Cloud username and password.')
  const authorization='Basic '+btoa(String.fromCharCode(...bytes(data.username+':'+data.password)))
  let phones
  try{
    const response=await fetch(gatewayBase+'/devices',{headers:{Authorization:authorization},redirect:'manual',signal:AbortSignal.timeout(8000)})
    if(!response.ok)return problem('SMSGate could not confirm this account. Check the Cloud Server credentials.',400)
    phones=await response.json()
  }catch{return problem('Could not reach SMSGate. Try again later.',502)}
  if(!Array.isArray(phones)||!phones.length)return problem('Start the SMSGate Cloud Server on your Android first.')
  if(phones.length!==1||!phones[0].id)return problem('Connect an SMSGate account with only your sending phone linked.')
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},await gatewayKey(env),bytes(JSON.stringify({authorization,deviceId:phones[0].id})))
  await statement(env.DB,'INSERT OR REPLACE INTO text_gateway(owner,sealed,connected) VALUES(?,?,?)','Owner',encode(concat(iv,cipher)),now).run()
  return json({ok:true})
}
async function sendCompletionText(env,gateway,c,now){
  const db=env.DB
  if(!env.HOUSEHOLD_PHONES||!env.SMSGATE_STORAGE_KEY)return
  if(!await claimHome(db,c,'finish','sms',now))return
  const saved=await statement(db,'SELECT sealed FROM text_gateway WHERE owner=? AND connected=?','Owner',gateway.connected).first()
  if(!saved)return
  let result=0
  try{
    const blob=decode(saved.sealed)
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:blob.slice(0,12)},await gatewayKey(env),blob.slice(12))
    const account=JSON.parse(new TextDecoder().decode(clear))
    const phoneNumbers=JSON.parse(env.HOUSEHOLD_PHONES)
    const msg={id:c.cycle_id,deviceId:account.deviceId,phoneNumbers,
      textMessage:{text:'Laundry Timer: '+applianceNames[c.appliance]+' finished. Started by '+c.member+'.'+
        (c.appliance==='freezer'&&c.outcome!=='emptied'?' Move the drink to the fridge.':'')},
      ttl:Math.max(1,Math.ceil((c.due+600000-now)/1000))}
    const response=await fetch(gatewayBase+'/messages',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(9000),
      headers:{Authorization:account.authorization,'Content-Type':'application/json'},body:JSON.stringify(msg)})
    result=response.status
    await response.body?.cancel().catch(()=>{})
  }catch{ /* No raw gateway errors, credentials or phone numbers in logs. */ }
  const updates=[statement(db,'UPDATE text_gateway SET last_code=?,last_attempt=? WHERE owner=? AND connected=?',result,now,'Owner',gateway.connected)]
  if(result>=200&&result<300)updates.push(statement(db,"UPDATE household_delivery SET sent_at=? WHERE cycle_id=? AND kind='finish' AND target='sms'",now,c.cycle_id))
  await db.batch(updates)
}
