import assert from 'node:assert/strict'
import {createECDH,createHash,randomBytes,randomUUID} from 'node:crypto'
import worker from '../dist/server/index.js'
import {setup} from './database.mjs'

export async function testSharedBoard(){
  const {env,sqlite}=setup()
  const hex=n=>randomBytes(n).toString('hex')
  const digest=s=>createHash('sha256').update(s).digest('base64url')
  const codes={MemberFour:hex(16),Owner:hex(16)}
  const phone=member=>({member,device:hex(32),session:hex(32)})
  const memberFour=phone('MemberFour'), first=phone('Owner'), second=phone('Owner')
  const phones=[memberFour,first,second]
  const mail=['a@example.test','b@example.test'],numbers=['+12025550101','+12025550102']
  env.HOUSEHOLD_ACCESS=JSON.stringify(Object.fromEntries(Object.entries(codes).map(([k,v])=>[k,digest(v)])))
  env.HOUSEHOLD_MAILBOXES=JSON.stringify(mail)
  env.HOUSEHOLD_PHONES=JSON.stringify(numbers)
  const clockKey=randomUUID()+randomUUID()
  const hidden=[...mail,...numbers,clockKey,env.CLOCK_PROJECT,JSON.parse(env.PUSH_JWK).d,
    ...Object.values(codes).flatMap(v=>[v,digest(v)]),
    ...phones.flatMap(p=>[p.device,p.session,digest(p.device),digest(p.session)])]
  const origin='https://board.example.test'
  const tasks=[],sent=[]
  const ctx={waitUntil:p=>tasks.push(p)}
  const drain=async()=>{while(tasks.length)await Promise.all(tasks.splice(0))}
  const realFetch=globalThis.fetch,realNow=Date.now
  let now=Date.now()
  Date.now=()=>now
  globalThis.fetch=async(url,init)=>{
    sent.push({url:String(url),method:init.method,encoding:new Headers(init.headers).get('Content-Encoding')})
    return new Response(null,{status:201})
  }
  function checkPushes(...targets){
    const requests=sent.splice(0)
    assert.deepEqual(requests.map(r=>r.url).sort(),targets.map(p=>p.endpoint).sort())
    for(const r of requests){
      assert.equal(r.method,'POST')
      assert.equal(r.encoding,'aes128gcm')
    }
  }
  async function post(path,body={},status=200,extra={}){
    const res=await worker.fetch(new Request(origin+'/api/'+path,{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)
    }),env,ctx)
    const raw=await res.text()
    assert.equal(res.headers.get('Cache-Control'),'no-store')
    assert.ok(!hidden.some(value=>raw.includes(value)),path+' leaked a phone, address, key or device identifier')
    assert.doesNotMatch(raw,/"(?:source|session|subscription|device|endpoint|recipients|phoneNumbers|invite_digest)"\s*:/i)
    assert.ok([status].flat().includes(res.status),path+' expected '+status+' and got '+res.status)
    return {status:res.status,data:JSON.parse(raw)}
  }
  const home=(p,action,body={},status)=>post('home/'+action,{session:p.session,device:p.device,...body},status)
  const save=(p,item,status)=>home(p,'save',{item},status)
  const empty=(p,id,status)=>home(p,'empty',{id},status)
  const clock=()=>post('clock',{},200,{'X-Clock-Project':env.CLOCK_PROJECT,'X-Clock-Key':clockKey})
  const cycle=(appliance,preset,minutes)=>({id:randomUUID(),appliance,preset,started:now,due:now+minutes*60000,revision:1})
  async function board(p){
    const {data}=await home(p,'board')
    assert.equal(data.now,now)
    for(const i of data.items){
      assert.equal(i.outcome,null)
      assert.equal(i.closed,null)
      assert.equal(typeof i.mine,'boolean')
    }
    return data.items
  }
  async function only(p,item,owner){
    const rows=await board(p)
    assert.equal(rows.length,1)
    const row=rows[0]
    for(const key of ['id','appliance','preset','started','due','revision'])assert.equal(row[key],item[key],key)
    assert.equal(row.member,owner.member)
    assert.equal(row.mine,p===owner)
  }
  try{
    await post('home/board',{},401)
    await home(phone('Guest'),'board',{},401)
    for(const p of phones)await home(p,'join',{code:codes[p.member],notify:true})
    await home(first,'board',{session:second.session},401)
    assert.deepEqual(await board(memberFour),[])

    const racers=[memberFour,first]
    const starts=[cycle('washer','Cold wash',37),cycle('washer','Hot wash',57)]
    const attempts=await Promise.all(racers.map((p,i)=>save(p,starts[i],[200,409])))
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409])
    const i=attempts.findIndex(r=>r.status===200)
    const owner=racers[i],remote=racers[1-i],wash=starts[i]
    await save(owner,wash)
    await save(owner,{...wash,id:randomUUID()},409)
    await save(remote,cycle('washer','Warm wash',41),409)
    await drain()
    for(const p of phones)await only(p,wash,owner)
    const extended={...wash,due:wash.due+300000,revision:2}
    await save(second,extended,403)
    await save(remote,{...wash,revision:3,outcome:'cancelled',closed:now},403)
    await only(owner,wash,owner)
    await save(owner,extended)
    await save(owner,wash)
    await drain()
    await only(remote,extended,owner)

    // Push the open washer past the history page without directly seeding DB rows.
    for(let j=0;j<53;j++){
      now+=10000
      const dry=cycle('dryer','More dry',60)
      now+=1000
      await save(second,{...dry,revision:2,outcome:'cancelled',closed:now})
      await drain()
    }
    const page=(await home(remote,'list')).data
    assert.equal(page.more,true)
    assert.ok(!page.items.some(t=>t.id===wash.id))
    now=wash.due+1
    await only(remote,extended,owner)
    await empty(remote,wash.id,409)
    await save(remote,cycle('washer','Cold wash',37),409)
    now=extended.due+1
    await only(remote,extended,owner)
    await save(remote,cycle('washer','Warm wash',41),409)
    await empty(remote,wash.id)
    await empty(owner,wash.id,409)
    for(const p of phones)assert.deepEqual(await board(p),[])
    const next=cycle('washer','Cold wash',37)
    await save(first,next)
    await empty(owner,wash.id,409)
    // Even another phone belonging to the same member is not the source.
    await save(second,{...next,revision:2,due:next.due+300000},403)
    await save(second,{...next,revision:2,outcome:'cancelled',closed:now},403)
    await only(second,next,first)
    await save(first,{...next,revision:2,outcome:'cancelled',closed:now})
    await drain()
    assert.deepEqual(await board(second),[])
    checkPushes()

    // MemberFour never registers for push. Each finish must work with his phone offline.
    now+=11*60000
    const primaryMemberDevices=[first,second]
    for(const p of primaryMemberDevices){
      p.endpoint='https://fcm.googleapis.com/fcm/send/'+randomBytes(48).toString('base64url')
      const keys={auth:randomBytes(16).toString('base64url'),p256dh:createECDH('prime256v1').generateKeys().toString('base64url')}
      hidden.push(p.endpoint,keys.auth,keys.p256dh)
      await post('register',{device:p.device,subscription:{endpoint:p.endpoint,keys}})
    }
    const drink=cycle('freezer','Chill',15)
    await save(memberFour,drink)
    await drain()
    checkPushes(...primaryMemberDevices)
    for(const p of primaryMemberDevices)await only(p,drink,memberFour)
    now=drink.due-1000
    await clock()
    checkPushes()
    now=drink.due
    await post('clock',{},403)
    checkPushes()
    await Promise.all([clock(),clock()])
    await drain()
    checkPushes(...primaryMemberDevices)
    for(const p of primaryMemberDevices)await only(p,drink,memberFour)
    now+=120000
    await clock()
    checkPushes()
    await empty(first,drink.id)
    assert.deepEqual(await board(second),[])
    const nextDrink=cycle('freezer','Chill',15)
    await save(memberFour,nextDrink)
    await drain()
    checkPushes(...primaryMemberDevices)
    now=nextDrink.due
    await home(phone('Guest'),'due',{id:nextDrink.id},401)
    await drain()
    checkPushes()
    await Promise.all(primaryMemberDevices.map(p=>home(p,'due',{id:nextDrink.id})))
    await drain()
    checkPushes(...primaryMemberDevices)
    now+=60000
    await clock()
    await drain()
    checkPushes()
    await empty(second,nextDrink.id)
    assert.deepEqual(await board(first),[])
    // All four people are subscribed now. The start is local on the sender and sent to each other phone.
    // The sender sleeps and another dashboard triggers all four finishes, including the scheduled source alert.
    now+=11*60000
    const memberThree=phone('MemberThree'),memberTwo=phone('MemberTwo')
    const members=JSON.parse(env.HOUSEHOLD_ACCESS)
    for(const p of [memberThree,memberTwo]){
      const code=hex(16)
      members[p.member]=digest(code)
      env.HOUSEHOLD_ACCESS=JSON.stringify(members)
      await home(p,'join',{code,notify:true})
    }
    for(const p of [memberThree,memberTwo,memberFour]){
      p.endpoint='https://fcm.googleapis.com/fcm/send/'+randomBytes(48).toString('base64url')
      const keys={auth:randomBytes(16).toString('base64url'),p256dh:createECDH('prime256v1').generateKeys().toString('base64url')}
      hidden.push(p.endpoint,keys.auth,keys.p256dh,p.session,p.device)
      await post('register',{device:p.device,subscription:{endpoint:p.endpoint,keys}})
    }
    await home(second,'preferences',{notify:false})
    const fast=cycle('freezer','Chill',15)
    fast.started+=1500;fast.due+=1500
    await save(memberFour,fast)
    const scope=hex(8)
    await post('timers',{device:memberFour.device,scope,revision:1,timers:[
      {appliance:'freezer',tag:'finish-'+scope+'-freezer-'+fast.started+'-'+fast.due,due:fast.due}
    ]})
    await drain()
    checkPushes(first,memberThree,memberTwo)
    for(const p of [first,memberThree,memberTwo,second])await only(p,fast,memberFour)
    now=fast.due-420
    assert.equal((await home(first,'due',{id:fast.id})).data.retryAfter,420)
    await drain()
    checkPushes()
    now=fast.due
    await Promise.all([first,memberThree,memberTwo].map(p=>home(p,'due',{id:fast.id})))
    await drain()
    checkPushes(first,memberThree,memberTwo,memberFour)
    await clock()
    await drain()
    checkPushes()
    console.log('PASS: shared board, concurrent starts, repeat QR, ownership, 53 newer closed cycles, remote empty, independent clock, clock skew and all four phones')
  }finally{
    try{await drain()}finally{
      globalThis.fetch=realFetch
      Date.now=realNow
      sqlite.close()
    }
  }
}
