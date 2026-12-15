import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { generateKeyPairSync, randomBytes } from 'node:crypto'

export function setup() {
  const sqlite=new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys=ON')
  for (const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync('drizzle/'+file,'utf8'))
  }
  const DB={
    prepare(sql){
      const cmd=sqlite.prepare(sql)
      return {bind(...args){return {
        first:()=>cmd.get(...args),
        run:()=>cmd.run(...args),
        all:()=>({results:cmd.all(...args)})
      }}}
    },
    batch(commands){
      sqlite.exec('BEGIN')
      try {
        const out=commands.map(cmd=>cmd.run())
        sqlite.exec('COMMIT')
        return out
      } catch(e) {sqlite.exec('ROLLBACK');throw e}
    }
  }
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const env={DB,PUSH_JWK:JSON.stringify(pair.privateKey.export({format:'jwk'})),CLOCK_PROJECT:randomBytes(32).toString('base64url')}
  return {env,sqlite}
}
