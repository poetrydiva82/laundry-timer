const CACHE='appliance-timer-v8'
const FILES=['/','/app.js','/history.js','/app.css','/alerts.js','/icon.svg','/manifest.webmanifest','/washer.svg','/dryer.svg','/dishwasher.svg','/freezer.svg','/basket.svg']
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  await self.clients.claim()
  // Never block registration on downloading art. Keep the previous cache until the new one is complete.
  try{
    const cache=await caches.open(CACHE)
    await cache.addAll(FILES)
    const names=await caches.keys()
    await Promise.all(names.filter(n=>n.startsWith('appliance-timer-v') && n!==CACHE).map(n=>caches.delete(n)))
  }catch{ /* The next online page load will cache each response. */ }
})()))
self.addEventListener('fetch',event=>{
  const request=event.request, url=new URL(request.url)
  if(request.method!=='GET' || url.origin!==self.location.origin || !FILES.includes(url.pathname))return
  const response=fetch(request)
  event.waitUntil(response.then(async r=>{
    if(r.ok){
      const copy=r.clone()
      await (await caches.open(CACHE)).put(url.pathname,copy)
    }
  }).catch(()=>{}))
  event.respondWith(response.catch(async()=> (await caches.open(CACHE)).match(url.pathname)
    .then(async result=>result || await caches.match(url.pathname) || Response.error())))
})
let delivery=Promise.resolve()
async function show(msg,remote){
  const cache=await caches.open('appliance-alert-receipts')
  const key='/receipt/'+encodeURIComponent(msg.tag)
  if(await cache.match(key))return
  await self.registration.showNotification(msg.title,{
    body:msg.body,tag:msg.tag,icon:'/icon.svg',data:{test:!!msg.test}
  })
  const stamp=Date.now()
  await cache.put(key,new Response(String(stamp)))
  if(remote){
    await cache.put('/last-push',new Response(JSON.stringify({time:stamp,title:msg.title})))
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    tabs.forEach(tab=>tab.postMessage({type:'received',time:stamp,title:msg.title,household:msg.tag?.startsWith('home-')}))
  }
  const receipts=(await cache.keys()).filter(req=>new URL(req.url).pathname.startsWith('/receipt/'))
  await Promise.all(receipts.slice(0,-64).map(req=>cache.delete(req)))
}
function queue(msg,remote){
  delivery=delivery.catch(()=>{}).then(()=>show(msg,remote))
  return delivery
}
self.addEventListener('push',e=>{
  let data
  try{data=e.data.json()}catch{}
  e.waitUntil(queue(data || {title:'Laundry Timer',body:'Open your dashboard to check timers.',tag:'timers'},true))
})
self.addEventListener('message',e=>{
  if(e.data?.type!=='alert')return
  e.waitUntil(queue(e.data.message,false).then(
    ()=>e.ports[0]?.postMessage({ok:true}),
    error=>e.ports[0]?.postMessage({error:error.message||'Unable to display this notification.'})
  ))
})
self.addEventListener('notificationclick',e=>{
  e.notification.close()
  e.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const target=tabs.find(t=>new URL(t.url).origin===self.location.origin)
    if(target){target.postMessage({type:'show-board'});return target.focus()}
    return self.clients.openWindow('/')
  })())
})
