import assert from 'node:assert/strict'
import {createECDH,randomBytes,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {verifyWebPush} from './push-verify.mjs'
import {setup} from './database.mjs'
import worker from '../dist/server/index.js'
import {checkEvents} from './worker-events.mjs'
import {testHousehold} from './household-test.mjs'
import {testSharedBoard} from './shared-board-test.mjs'
import {mock} from 'node:test'
const push=new Function(readFileSync('worker/push.js','utf8')+'; return sendPush')()
await verifyWebPush(push)
await checkEvents()
await testHousehold()
await testSharedBoard()
console.log('PASS: independent VAPID signature validation and encrypted push decryption')
const {env,sqlite}=setup()
const get=sql=>sqlite.prepare(sql).get()
const jobs=[]
const ctx={waitUntil:p=>jobs.push(p)}
const drain=async()=>{await Promise.all(jobs.splice(0))}
const base='https://example.test'
const getURL=path=>worker.fetch(new Request(base+path),env,ctx)
const device=randomBytes(32).toString('hex')
const scope=randomBytes(8).toString('hex')
const subscription={
  endpoint:'https://fcm.googleapis.com/fcm/send/'+randomBytes(48).toString('base64url'),
  keys:{p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')}
}
let sent=0,provider=201
const original=globalThis.fetch
globalThis.fetch=async (url,opts)=>{
  assert.equal(url,subscription.endpoint)
  assert.equal(opts.redirect,'manual')
  assert.equal(opts.headers['Content-Encoding'],'aes128gcm')
  sent++
  return new Response(null,{status:provider})
}
function post(path,params={},extra={}){
  return worker.fetch(new Request(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:base,...extra},body:JSON.stringify({device,...params})}),env,ctx)
}
const check=async (promise,status=200)=>{
  const response=await promise
  if(response.status!==status)throw Error('Expected '+status+', got '+response.status+' '+await response.text())
  return response.json()
}
const headers={'X-Clock-Project':env.CLOCK_PROJECT,'X-Clock-Key':randomUUID()+randomUUID()}
const clock=()=>check(post('clock',{},headers))
const timers=(revision,timers,extra={})=>check(post('timers',{revision,scope,timers,...extra}))
const job=(n,appliance='washer')=>({appliance,due:Date.now()+n,tag:'finish-'+scope+'-'+appliance+'-'+(Date.now()+n)})
const count=()=>get('SELECT count(*) AS n FROM alerts').n
for(const path of ['/','/sw.js','/manifest.webmanifest','/alerts.js','/app.js','/app.css','/washer.svg','/basket.svg']){
  const r=await getURL(path);assert.equal(r.status,200);assert.ok((await r.text()).length>40)
}
assert.equal((await getURL('/.openai/hosting.json')).status,404)
assert.equal((await getURL('/api/clock')).status,405)
assert.equal((await check(getURL('/api/config'))).key.length,87)
await check(post('register',{subscription},{Origin:'https://wrong.test'}),403)
await check(post('register',{subscription:{...subscription,endpoint:'https://example.test/path/untrusted'}}),400)
await check(post('register',{subscription}))
await check(post('register',{subscription}))
await check(post('status',{device:randomBytes(32).toString('hex')}),404)
await check(post('clock'),403)
await clock()
assert.equal((await check(getURL('/api/config'))).clock,true)
await check(post('clock',{}, {...headers,'X-Clock-Key':randomUUID()+randomUUID()}),403)
console.log('PASS: assets, isolated devices, restricted endpoints, clock authentication and heartbeat')
mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()})
const advance=n=>mock.timers.tick(n)
const wash=job(60000)
const dry=job(60000,'dryer')
await timers(1,[wash,dry])
await drain()
assert.equal(count(),2)
const extended=job(360000)
await timers(2,[extended])
await timers(1,[wash,dry])
await drain()
assert.equal(count(),1)
assert.equal(get('SELECT due FROM alerts').due,extended.due)
advance(61000)
await clock()
assert.equal(sent,0)
advance(300000)
await Promise.all([clock(),clock()])
assert.equal(sent,1)
assert.equal(count(),0)
await timers(3,[job(60000)])
await timers(4,[])
advance(65000)
await drain()
await clock()
assert.equal(sent,1)
const apple=job(65000)
await timers(5,[apple],{start:apple.tag})
await drain()
assert.equal(sent,2)
await timers(6,[])
await drain()
console.log('PASS: extension, stale update, cancellation, duplicate clock checks, finish delivery and iOS linked start')
assert.equal((await check(post('test'))).ok,true)
assert.equal(sent,3)
await check(post('test'),429)
advance(5100)
const delayed=post('test',{delayed:true})
for(let i=0;i<16 && !jobs.length;i++)await new Promise(resolve=>setImmediate(resolve))
assert.equal(jobs.length,1)
advance(8000)
const {due}=await check(delayed)
assert.equal(due-Date.now(),22000)
advance(21999)
assert.equal(sent,3)
advance(1)
await drain()
assert.equal(sent,4)
assert.equal((await check(post('status'))).report.ok,true)
provider=503
await timers(7,[job(10000)])
await drain()
advance(12000)
await clock()
assert.equal(count(),1)
provider=201
advance(31000)
await clock()
assert.equal(count(),0)
provider=307
const refused=await check(post('test'),502)
assert.match(refused.error,/redirected/)
assert.equal(refused.report.ok,false)
advance(5100)
provider=410
await check(post('test'),502)
assert.equal(get('SELECT count(*) AS n FROM devices').n,0)
mock.timers.reset()
globalThis.fetch=original
console.log('PASS: immediate and 30s tests, rate control, retry and expired subscription cleanup')
