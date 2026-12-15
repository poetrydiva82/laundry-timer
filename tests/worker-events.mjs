import {runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

export async function checkEvents(){
  const events={},notifications=[],receipts=new Map()
  const cache={
    match:async key=>receipts.get(key),put:async (key,value)=>receipts.set(key,value),
    keys:async()=>[...receipts.keys()].map(path=>({url:'https://example.test'+path})),
    addAll:async()=>{throw Error('Intermittent network')}
  }
  const caches={open:async()=>cache}
  let installed=false,claimed=false
  const self={
    addEventListener:(type,fn)=>events[type]=fn,
    skipWaiting:async()=>{installed=true},
    registration:{showNotification:async (title,opts)=>notifications.push({title,...opts})},
    clients:{claim:async()=>{claimed=true},matchAll:async()=>[]}
  }
  runInNewContext(readFileSync('public/sw.js','utf8'),{self,caches,Response,URL})
  async function fire(type,fields){
    const tasks=[]
    events[type]({ports:[],waitUntil:t=>tasks.push(t),...fields})
    await Promise.all(tasks)
  }
  await fire('install')
  await fire('activate')
  assert.equal(installed && claimed,true)
  const message={title:'Washer finished',body:'Ready to empty.',tag:'finish-123'}
  await fire('push',{data:{json:()=>message}})
  assert.equal((await receipts.get('/last-push').json()).title,message.title)
  let response
  await fire('message',{data:{type:'alert',message},ports:[{postMessage:v=>response=v}]})
  assert.equal(response.ok,true)
  assert.equal(notifications.length,1)
  const start={...message,title:'Dryer started',tag:'start-456'}
  await fire('message',{data:{type:'alert',message:start}})
  assert.equal(notifications[1].title,start.title)
  console.log('PASS: service worker availability on cache failure, start, finish, receipt and duplicate suppression')
}
