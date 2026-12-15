const applianceNames = {washer:'Washer',dryer:'Dryer',dishwasher:'Dishwasher',freezer:'Freezer drink',sticker:'Appliance'}
const hash = async value => encode(await crypto.subtle.digest('SHA-256',bytes(value)))
const statement = (db,sql,...params) => db.prepare(sql).bind(...params)
const json = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const problem = (error,status=400) => json({error},status)
const wait = ms => new Promise(resolve => setTimeout(resolve,ms))

function pushMessage(job) {
  const test = job.appliance === 'test'
  return {
    title:test?'Laundry Timer test':applianceNames[job.appliance]+' finished',
    body:test?(job.tag.startsWith('delay-')?'Your 30-second test arrived.':'Your immediate test arrived.'):
      job.appliance==='freezer'?'Move the drink to the fridge now.':'Ready to empty.',
    tag:job.tag,test
  }
}
function deliveryError(code,stage) {
  if (stage==='sign') return 'The server could not sign this alert. The site’s push key needs attention.'
  if (stage==='encrypt') return 'The server could not encrypt this alert. Reconnect alerts and try again.'
  if (stage==='timeout') return 'The push service took too long to respond. Try the test again in a minute.'
  if (code>=300 && code<400) return 'The push service redirected the request. Reconnect alerts to update the subscription.'
  if (code===404 || code===410) return 'This push subscription expired. Enable alerts again.'
  if (code===401 || code===403) return 'The push service rejected the signing key. Reconnect alerts on this device.'
  if (code===429) return 'Too many alerts. Please try again in a minute.'
  return code?'Push service returned '+code+'. Reconnect alerts and try again.':'The server could not contact the push service. Try again in a minute.'
}

// Claim atomically before delivery. An extension or cancellation removes the old tag.
async function deliver(db,vapid,device,tag) {
  const now=Date.now()
  const claim=await statement(db,
    'UPDATE alerts SET next_try=?,attempts=attempts+1 WHERE device=? AND tag=? AND next_try<=? AND due<=? RETURNING *',
    now+30000,device,tag,now,now).first()
  if (!claim) return null
  const row=await statement(db,'SELECT subscription FROM devices JOIN alerts ON id=device WHERE id=? AND tag=?',device,tag).first()
  if (!row) return null
  let code=0,stage
  try {
    const response=await sendPush(JSON.parse(row.subscription),pushMessage(claim),vapid)
    code=response.status
    if (response.body) await response.body.cancel().catch(()=>{})
  } catch (error) {
    stage=error.stage||'transport'
    console.error('Push failed at '+stage)
  }
  const ok=code>=200 && code<300
  const retry=!ok && (code===0 || code===429 || code>=500) && claim.attempts<3 && claim.appliance!=='test'
  const report={time:now,ok,message:ok?'Accepted by the push service.':deliveryError(code,stage)}
  const changes=[statement(db,'UPDATE devices SET last_report=? WHERE id=?',JSON.stringify(report),device)]
  if (!retry) changes.push(statement(db,'DELETE FROM alerts WHERE device=? AND tag=?',device,tag))
  if (code===404 || code===410) changes.push(statement(db,'DELETE FROM devices WHERE id=? AND subscription=?',device,row.subscription))
  await db.batch(changes)
  return report
}

async function sweep(db,vapid) {
  const now=Date.now()
  const acquired=await statement(db,
    "INSERT INTO heartbeat(name,at_ms) VALUES('sweep',?) ON CONFLICT(name) DO UPDATE SET at_ms=excluded.at_ms WHERE at_ms<? RETURNING at_ms",
    now,now-4000).first()
  if (!acquired) return
  const due=await statement(db,'SELECT device,tag FROM alerts WHERE next_try<=? AND due>=? ORDER BY next_try LIMIT 8',now,now-600000).all()
  await Promise.all(due.results.map(job=>deliver(db,vapid,job.device,job.tag)))
  await db.batch([
    statement(db,'DELETE FROM alerts WHERE due<?',now-600000),
    statement(db,'DELETE FROM devices WHERE seen<?',now-90*86400000)
  ])
}

async function syncTimers(db,id,data,now) {
  const timers=data.timers
  if (!Number.isSafeInteger(data.revision) || data.revision<1 || !Array.isArray(timers) || timers.length>24)
    return problem('Invalid timer update.')
  if (!/^[a-f0-9]{16}$/.test(data.scope)) return problem('Invalid timer source.')
  const jobs=[]
  for (const t of timers) {
    if (!Object.hasOwn(applianceNames,t.appliance) || !Number.isSafeInteger(t.due) ||
        t.due>now+7*86400000 || !/^[a-zA-Z0-9_-]{1,100}$/.test(t.tag) || !t.tag.startsWith('finish-'+data.scope+'-'))
      return problem('Check the timer duration and device clock.')
    if (t.due>now-2000) jobs.push(t)
  }
  const check='EXISTS (SELECT 1 FROM devices WHERE id=? AND revision=?)'
  const revision=data.revision
  const commands=[
    statement(db,'UPDATE devices SET revision=?,seen=? WHERE id=? AND revision<?',revision,now,id,revision),
    statement(db,'DELETE FROM alerts WHERE device=? AND tag GLOB ? AND '+check,id,'finish-'+data.scope+'-*',id,revision)
  ]
  for (const t of jobs) {
    commands.push(statement(db,'INSERT INTO alerts(device,tag,appliance,due,next_try) SELECT ?,?,?,?,? WHERE '+check,
      id,t.tag,t.appliance,t.due,t.due,id,revision))
  }
  await db.batch(commands)
  return json({ok:true})
}

async function api(request,url,env,ctx) {
  const db=env.DB
  if (!db || !env.PUSH_JWK) return problem('The notification server is not configured yet.',503)
  const vapid=JSON.parse(env.PUSH_JWK)
  const path=url.pathname
  const now=Date.now()
  if (path==='/api/config' && request.method==='GET') {
    const last=await statement(db,'SELECT at_ms FROM heartbeat WHERE name=?','clock').first()
    return json({key:publicKey(vapid),clock:!!last && now-last.at_ms<150000})
  }
  if (request.method!=='POST') return problem('Use POST.',405)
  if (path==='/api/clock') {
    const project=request.headers.get('X-Clock-Project')
    const key=request.headers.get('X-Clock-Key')
    if (!env.CLOCK_PROJECT || !project || !key || !/^[a-fA-F0-9-]{72}$/.test(key) ||
        await hash(project)!==await hash(env.CLOCK_PROJECT)) return problem('Clock authorization required.',403)
    const digest=await hash(key)
    await statement(db,'INSERT OR IGNORE INTO clock_binding(project,key_digest) VALUES(?,?)',project,digest).run()
    const bound=await statement(db,'SELECT key_digest FROM clock_binding WHERE project=?',project).first()
    if (bound?.key_digest!==digest) return problem('Clock authorization required.',403)
    if(request.headers.get('X-Clock-Mail')==='ack')return confirmMail(db,request,now)
    await statement(db,"INSERT INTO heartbeat(name,at_ms) VALUES('clock',?) ON CONFLICT(name) DO UPDATE SET at_ms=excluded.at_ms",now).run()
    await sweep(db,vapid)
    if (env.HOUSEHOLD_ACCESS) {
      const wantsMail=request.headers.get('X-Clock-Mail')==='v1'
      const notices=await dispatchHousehold(env,vapid,wantsMail)
      if(wantsMail)return json({ok:true,notices})
    }
    return json({ok:true})
  }
  const origin=request.headers.get('Origin')
  if (origin && origin!==url.origin) return problem('Open the app directly to manage alerts.',403)
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return problem('Expected a JSON request.',415)
  if (Number(request.headers.get('Content-Length'))>16000) return problem('Update is too large.',413)
  const raw=await request.text()
  if (raw.length>16000) return problem('Update is too large.',413)
  let data
  try { data=JSON.parse(raw) } catch { return problem('Invalid settings.') }
  if (typeof data?.device!=='string' || !/^[a-f0-9]{64}$/.test(data.device)) return problem('Reconnect alerts on this device.',401)
  const id=await hash(data.device)
  if(path.startsWith('/api/home/'))return householdAPI(env,ctx,path.slice(10),id,data,vapid)
  if (path==='/api/register') {
    const sub=data.subscription
    if (!await validSubscription(sub)) return problem('Unsupported or invalid browser push subscription. Try a current browser.')
    const sanitized={endpoint:sub.endpoint,keys:{p256dh:sub.keys.p256dh,auth:sub.keys.auth}}
    const identifier=await hash(sanitized.endpoint)
    const registered=await statement(db,
      'INSERT OR IGNORE INTO devices(id,endpoint_id,subscription,seen) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET endpoint_id=excluded.endpoint_id,subscription=excluded.subscription,seen=excluded.seen RETURNING id',
      id,identifier,JSON.stringify(sanitized),now).first()
    return registered?json({ok:true}):problem('Reconnect alerts after clearing your old subscription.',409)
  }
  if (path==='/api/remove') {
    await statement(db,'DELETE FROM devices WHERE id=?',id).run()
    return json({ok:true})
  }
  const device=await statement(db,'SELECT last_report FROM devices WHERE id=?',id).first()
  if (!device) return problem('This phone is not connected. Enable notifications again.',404)
  if (path==='/api/status') return json({report:JSON.parse(device.last_report)})
  if (path==='/api/timers') {
    const result=await syncTimers(db,id,data,now)
    const started=result.ok && data.timers.find(t=>t.tag===data.start && t.due>now)
    // Safari links can share an installed iOS app's push registration on the same phone.
    if (started) {
      const recipient=await statement(db,'SELECT subscription FROM devices JOIN alerts ON id=device WHERE id=? AND tag=?',id,started.tag).first()
      if (recipient) {
        try {
          const res=await sendPush(JSON.parse(recipient.subscription),{
            title:applianceNames[started.appliance]+' started',body:'Timer started in your browser.',
            tag:started.tag.replace('finish-','start-')
          },vapid)
          if (!res.ok) return problem(deliveryError(res.status),502)
        } catch (error) { return problem(deliveryError(0,error.stage),502) }
      }
    }
    ctx.waitUntil(sweep(db,vapid))
    return result
  }
  if (path==='/api/test') {
    const delayed=data.delayed===true
    const due=now+(delayed?30000:0)
    const tag=(delayed?'delay-':'test-')+crypto.randomUUID()
    const updated=await statement(db,'UPDATE devices SET last_test=? WHERE id=? AND last_test<? RETURNING id',now,id,now-5000).first()
    if (!updated) return problem('Please wait five seconds between tests.',429)
    await statement(db,"INSERT INTO alerts(device,tag,appliance,due,next_try) VALUES(?,?,'test',?,?)",id,tag,due,due).run()
    if (!delayed) {
      const report=await deliver(db,vapid,id,tag)
      if(report?.ok)return json(report)
      return json({error:report?.message||'Could not confirm the test. Check the last received alert.',report},502)
    }
    // Keep part of the 30s inside the request, leaving time for delivery in waitUntil.
    ctx.waitUntil(wait(Math.max(0,due-Date.now())).then(()=>deliver(db,vapid,id,tag)))
    await wait(8000)
    return json({due})
  }
  return problem('Unknown action.',404)
}

export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request,url,env,ctx) }
      catch { return problem(url.pathname.startsWith('/api/home/')?'History could not sync. Please try again.':'The notification server is unavailable. Please try again.',503) }
    }
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405})
    const path=url.pathname==='/'?'/index.html':url.pathname
    if (!Object.hasOwn(assets,path)) return new Response('Not found',{status:404})
    const [mime,content]=assets[path]
    return new Response(request.method==='HEAD'?null:content,{headers:{
      'Content-Type':mime+'; charset=utf-8','X-Content-Type-Options':'nosniff',
      'Cache-Control':'no-cache','Referrer-Policy':'no-referrer',
      ...(path==='/sw.js'?{'Service-Worker-Allowed':'/'}:{})
    }})
  }
}
