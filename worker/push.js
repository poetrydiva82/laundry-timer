const bytes = s => new TextEncoder().encode(s)
const concat = (...items) => new Uint8Array(items.flatMap(part => [...new Uint8Array(part)]))
const encode = b => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const decode = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), ch => ch.charCodeAt(0))
const publicKey = jwk => encode(concat([4],decode(jwk.x),decode(jwk.y)))
const p256 = {name:'ECDH',namedCurve:'P-256'}

function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return false
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.pathname.length < 8) return false
  const h = url.hostname
  return h === 'fcm.googleapis.com' || h === 'updates.push.services.mozilla.com' ||
    h === 'web.push.apple.com' || h.endsWith('.push.apple.com') ||
    h === 'notify.windows.com' || h.endsWith('.notify.windows.com')
}

async function validSubscription(sub) {
  try {
    if (!validEndpoint(sub.endpoint) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return false
    const point = decode(sub.keys.p256dh)
    if (decode(sub.keys.auth).length !== 16 || point.length !== 65 || point[0] !== 4) return false
    await crypto.subtle.importKey('raw',point,p256,false,[])
    return true
  } catch { return false }
}

async function hkdf(key, salt, info, bits) {
  const material = await crypto.subtle.importKey('raw',key,'HKDF',false,['deriveBits'])
  return crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},material,bits)
}

// RFC 8291. Each message has a fresh ECDH key pair and one final encrypted record.
async function encryptMessage(keys, payload) {
  const client = decode(keys.p256dh)
  const recipient = await crypto.subtle.importKey('raw',client,p256,false,[])
  const pair = await crypto.subtle.generateKey(p256,true,['deriveBits'])
  const sender = await crypto.subtle.exportKey('raw',pair.publicKey)
  const shared = await crypto.subtle.deriveBits({name:'ECDH',public:recipient},pair.privateKey,256)
  const ikm = await hkdf(shared,decode(keys.auth),concat(bytes('WebPush: info\0'),client,sender),256)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const keyBytes = await hkdf(ikm,salt,bytes('Content-Encoding: aes128gcm\0'),128)
  const iv = await hkdf(ikm,salt,bytes('Content-Encoding: nonce\0'),96)
  const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt'])
  const content = concat(bytes(JSON.stringify(payload)),[2])
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,content)
  return concat(salt,[0,0,16,0,65],sender,encrypted)
}

// RFC 8292. Sign only for the validated origin. Never forward a subscription on redirect.
async function sendPush(subscription, payload, vapid, transport = (url,init)=>fetch(url,init)) {
  if (!validEndpoint(subscription.endpoint)) throw Error('Unsupported notification service.')
  const header = encode(bytes(JSON.stringify({typ:'JWT',alg:'ES256'})))
  const claims = encode(bytes(JSON.stringify({
    aud:new URL(subscription.endpoint).origin,exp:Math.floor(Date.now()/1000)+3600,
    sub:'https://laundry-timer.example'
  })))
  const input = header+'.'+claims
  let stage='sign'
  try {
    const key = await crypto.subtle.importKey('jwk',vapid,{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
    const sig = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,bytes(input))
    stage='encrypt'
    const body = await encryptMessage(subscription.keys,payload)
    stage='transport'
    // Older Workers reject redirect "error" before sending. Return 3xx to the caller without following it.
    return await transport(subscription.endpoint,{
      method:'POST', redirect:'manual', headers:{
        'Authorization':'vapid t='+input+'.'+encode(sig)+', k='+publicKey(vapid),
        'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm',
        'TTL':payload.test?'120':'600','Urgency':'high'
      },body, signal:AbortSignal.timeout(8000)
    })
  } catch(error) {
    // Do not log endpoint URLs, keys, request bodies or raw provider exceptions.
    if (error?.name==='TimeoutError'||error?.name==='AbortError')stage='timeout'
    throw Object.assign(Error('Push failed'),{stage})
  }
}
