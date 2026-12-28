import assert from 'node:assert/strict'
import { createECDH, createHash, randomBytes, randomUUID } from 'node:crypto'
import worker from '../dist/server/index.js'
import { setup } from './database.mjs'

export async function testHousehold() {
  const {env,sqlite}=setup()
  const hex=n=>randomBytes(n).toString('hex')
  const digest=s=>createHash('sha256').update(s).digest('base64url')
  const phone=member=>({
    member, code:hex(16), device:hex(32), session:hex(32),
    subscription:{
      endpoint:'https://fcm.googleapis.com/fcm/send/'+randomBytes(48).toString('base64url'),
      keys:{p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')}
    }
  })
  const phones=['Owner','June','May','August'].map(phone)
  const [a,b,c,d]=phones, stranger=phone('Visitor')
  const addresses=phones.map(p=>p.member.toLowerCase()+'@mail.example.test')
  env.HOUSEHOLD_ACCESS=JSON.stringify(Object.fromEntries(phones.map(p=>[p.member,digest(p.code)])))
  env.HOUSEHOLD_MAILBOXES=JSON.stringify(Object.fromEntries(phones.map((p,i)=>[p.member,addresses[i]])))
  // June stands in for a member whose deployment default is own-timers-only.
  env.HOUSEHOLD_EMAIL_DEFAULTS=JSON.stringify({June:'own'})
  const numbers=[1,2,3,4].map(i=>'+1202555010'+i)
  const texts=[]
  env.SMSGATE_STORAGE_KEY=randomBytes(32).toString('base64url')
  env.HOUSEHOLD_PHONES=JSON.stringify(numbers)
  const clockKey=randomUUID()+randomUUID()
  const secrets=[clockKey,env.CLOCK_PROJECT,JSON.parse(env.PUSH_JWK).d,
    ...phones.flatMap(p=>[p.code,digest(p.code),p.session,digest(p.session),p.device,digest(p.device),
      p.subscription.endpoint,p.subscription.keys.auth,p.subscription.keys.p256dh])]
  const pending=[], pushes=[]
  const ctx={waitUntil(p){pending.push(p)}}
  const drain=async()=>{while(pending.length)await Promise.all(pending.splice(0))}
  const originalFetch=globalThis.fetch, originalNow=Date.now
  let now=originalNow()
  Date.now=()=>now
  globalThis.fetch=async(url,init)=>{
    if(String(url).startsWith('https://api.sms-gate.app/3rdparty/v1/')){
      assert.equal(init.redirect,'manual')
      assert.equal(init.headers.Authorization,'Basic '+Buffer.from('fake-user:fake-test-secret').toString('base64'))
      if(String(url).endsWith('/devices'))return Response.json([{id:'phone-1'}])
      assert.ok(String(url).endsWith('/messages'))
      texts.push(JSON.parse(init.body))
      return Response.json({state:'Pending'},{status:202})
    }
    pushes.push(String(url))
    assert.equal(init.method,'POST')
    assert.equal(new Headers(init.headers).get('content-encoding'),'aes128gcm')
    return new Response(null,{status:201})
  }
  function recipients(...expected){
    assert.deepEqual(pushes.splice(0).sort(),expected.map(p=>p.subscription.endpoint).sort())
  }
  const origin='https://example.test'
  async function post(path,body,status=200,extra={}){
    const res=await worker.fetch(new Request(origin+'/api/'+path,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)
    }),env,ctx)
    const text=await res.text()
    assert.equal(res.headers.get('cache-control'),'no-store')
    for(const key of secrets)assert.ok(!text.includes(key),'A response leaked a device, invitation or server key')
    if(path!=='clock'||extra['X-Clock-Mail']!=='v1'||res.status!==200)
      assert.ok(!text.includes('@'),'Only the authorized mail clock should see addresses')
    assert.ok([status].flat().includes(res.status),path+' returned '+res.status+' instead of '+status)
    return {status:res.status,data:JSON.parse(text)}
  }
  const home=(p,path,body={},status=200)=>post('home/'+path,{device:p.device,session:p.session,...body},status)
  const list=async p=>(await home(p,'list')).data
  const save=(p,item)=>home(p,'save',{item})
  const clockHeaders={'X-Clock-Project':env.CLOCK_PROJECT,'X-Clock-Key':clockKey}
  const clock=async()=> (await post('clock',{},200,{...clockHeaders,'X-Clock-Mail':'v1'})).data.notices
  const ack=notices=>post('clock',{sent:notices.map(({id,kind})=>({id,kind}))},200,{...clockHeaders,'X-Clock-Mail':'ack'})
  async function mail(item,kind,expected=addresses){
    const batch=(await Promise.all([clock(),clock()])).flat()
    assert.equal(batch.length,1)
    assert.equal(batch[0].id,item.id)
    assert.equal(batch[0].kind,kind)
    assert.deepEqual(batch[0].recipients,expected)
    assert.deepEqual(await clock(),[])
    await ack(batch)
    await ack(batch)
    assert.deepEqual(await clock(),[])
  }
  const cycle=(appliance,preset)=>({id:randomUUID(),appliance,preset,started:now,due:now+60000,revision:1})
  try{
    await post('home/list',{},401)
    await home(stranger,'join',{code:stranger.code},403)
    await home(stranger,'list',{},401)
    await post('clock',{},403,{'X-Clock-Mail':'v1'})
    for(const p of [...phones,stranger]){
      await post('register',{device:p.device,subscription:p.subscription})
      if(p===stranger)continue
      const joined=(await home(p,'join',{code:p.code,notify:true})).data
      assert.equal(joined.member,p.member)
      assert.equal(joined.notify,true)
      assert.deepEqual(joined.members,phones.map(x=>x.member))
      assert.deepEqual(joined.emailPreference,{mode:p===b?'own':'everyone',sources:[]})
    }
    await home(a,'list',{session:b.session},401)
    const settings={username:'fake-user',password:'fake-test-secret'}
    await home(b,'gateway',settings,403)
    await home(a,'gateway',settings)
    assert.ok(!(sqlite.prepare('SELECT sealed FROM text_gateway').get().sealed.includes('fake-test-secret')))
    assert.equal((await list(a)).sms,'connected')
    const wash=cycle('washer','Cold wash')
    await home(stranger,'save',{item:wash},401)
    await Promise.all([save(a,{...wash,member:b.member}),save(a,wash)])
    await drain()
    // The source phone gets a local notification. Only the other three receive household push.
    recipients(b,c,d)
    await mail(wash,'start',[addresses[0],addresses[2],addresses[3]])
    await save(a,wash)
    await home(c,'preferences',{emailPreference:{mode:'none',sources:[]}})
    await home(d,'preferences',{emailPreference:{mode:'selected',sources:['Owner']}})
    await home(b,'preferences',{emailPreference:{mode:'selected',sources:['Nobody']}},400)
    await home(b,'preferences',{emailPreference:{mode:'sometimes'}},400)
    assert.deepEqual((await list(c)).emailPreference,{mode:'none',sources:[]})
    assert.deepEqual((await list(d)).emailPreference,{mode:'selected',sources:['Owner']})
    assert.equal((await list(b)).notify,true,'Email preference change must not alter push preference')
    await home(c,'empty',{id:wash.id},409)
    const longer={...wash,revision:2,due:wash.due+300000}
    await save(a,longer)
    await save(a,wash)
    await drain()
    const history=await list(d)
    assert.equal(history.items.length,1)
    assert.equal(history.items[0].member,a.member)
    assert.equal(history.items[0].due,longer.due)
    assert.equal(history.items[0].revision,2)
    now=wash.due+1000
    assert.deepEqual(await clock(),[])
    recipients()
    const dry=cycle('dryer','More dry')
    await save(c,dry)
    await drain()
    await mail(dry,'start',[addresses[0]])
    recipients(a,b,d)
    now+=5000
    await save(c,{...dry,revision:2,outcome:'cancelled',closed:now})
    await drain()
    now=dry.due+1000
    assert.deepEqual(await clock(),[])
    recipients()
    now=longer.due+1000
    assert.equal(texts.length,0,'No texts for starts, cancelled timers or superseded deadlines')
    await mail(longer,'finish',[addresses[0],addresses[3]])
    assert.equal(texts.length,1)
    assert.deepEqual(texts[0].phoneNumbers,numbers)
    assert.equal(texts[0].id,wash.id)
    assert.equal(texts[0].deviceId,'phone-1')
    assert.match(texts[0].textMessage.text,/Washer finished/)
    recipients(b,c,d)
    await home(stranger,'empty',{id:wash.id},401)
    const [left,right]=await Promise.all([
      home(b,'empty',{id:wash.id},[200,409]),home(c,'empty',{id:wash.id},[200,409]),home(d,'leave')
    ])
    assert.deepEqual([left.status,right.status].sort(),[200,409])
    await home(d,'list',{},401)
    await save(a,{...longer,revision:9})
    await drain()
    const items=(await list(b)).items
    assert.equal(items.find(i=>i.id===dry.id).outcome,'cancelled')
    const done=items.find(i=>i.id===wash.id)
    assert.equal(done.outcome,'emptied')
    assert.equal(done.closedBy,left.status===200?b.member:c.member)
    now+=92000
    assert.deepEqual(await clock(),[])
    recipients()
    const chill=cycle('freezer','Chill')
    await save(a,chill)
    await drain()
    recipients(b,c)
    assert.equal(texts.length,1)
    await mail(chill,'start',[addresses[0],addresses[3]])
    const juneDry=cycle('dryer','More dry')
    await save(b,juneDry)
    await drain()
    recipients(a,c)
    await mail(juneDry,'start',[addresses[0],addresses[1]])
    // Legacy unmapped mailbox array: old all-recipients behavior until deployment maps addresses to members.
    env.HOUSEHOLD_MAILBOXES=JSON.stringify(addresses)
    const legacyWash=cycle('washer','Warm wash')
    await save(a,legacyWash)
    await drain()
    recipients(b,c)
    await mail(legacyWash,'start',addresses)
    await home(a,'gateway',{disconnect:true})
    assert.equal((await list(a)).sms,false)
    console.log('PASS: owner-only SMSGate setup, sealed storage, exactly four completion-only recipients, no stale text or repeated delivery')
    console.log('PASS: household privacy, four invited phones, stale updates, cancellation, push and mail deduplication, competing empty actions and unlink')
    console.log('PASS: email preferences — owner everyone, deployment own-only default, none, selected, invalid rejected, push unchanged')
  }finally{
    try{await drain()}finally{
      globalThis.fetch=originalFetch
      Date.now=originalNow
      sqlite.close()
    }
  }
}
