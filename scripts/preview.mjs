import { createServer } from 'node:http'
import { setup } from '../tests/database.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const {env}=setup()
// Loopback-only invitations. Never provision hosted credentials for local preview.
env.HOUSEHOLD_ACCESS=JSON.stringify(Object.fromEntries(['Owner','MemberThree','MemberTwo','MemberFour'].map((name,i)=>
  [name,createHash('sha256').update(String(i+1).repeat(32)).digest('base64url')])))
const dual=process.argv.includes('--household')
const ports=dual?[4188,4189]:[4186]
const ctx={waitUntil(promise){promise.catch(()=>console.warn('Background task failed'))}}
const { default:worker }=await import(pathToFileURL(resolve('dist/server/index.js')))
for(const port of ports){
const base='http://127.0.0.1:'+port
createServer(async (req,res)=>{
  if(req.headers.host!=='127.0.0.1:'+port){res.writeHead(403);res.end();return}
  if(dual&&req.url==='/two-phones'){
    res.writeHead(200,{'Content-Type':'text/html'})
    res.end('<title>Local household check</title><body style="margin:0;display:flex;gap:8px;background:#ccd9d9">'+
      ports.map((p,i)=>'<iframe title="Phone '+(i+1)+'" style="width:390px;min-width:0;height:95vh;border:none" src="http://127.0.0.1:'+p+'/"></iframe>').join(''))
    return
  }
  if(req.url==='/mobile-preview'){
    res.writeHead(200,{'Content-Type':'text/html'})
    res.end('<body style="margin:0;background:#dde7e6"><iframe title="Phone" width="390" height="844" style="display:block;border:0;margin:auto;max-width:100%" src="/"></iframe>')
    return
  }
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  const request=new Request(base+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined})
  const response=await worker.fetch(request,env,ctx)
  res.writeHead(response.status,Object.fromEntries(response.headers))
  const path=new URL(request.url).pathname
  if(response.ok && !path.startsWith('/api/'))res.end(readFileSync('public'+(path==='/'?'/index.html':path)))
  else res.end(Buffer.from(await response.arrayBuffer()))
}).listen(port,'127.0.0.1',()=>console.log('Local: '+base))
}
