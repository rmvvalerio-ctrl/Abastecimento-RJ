import assert from "node:assert/strict";
import {authorized,checked,default as receiver} from "./recebedor.mjs";
import {DatabaseSync} from "node:sqlite";
const env={GITHUB_REPO_ID:"123",GITHUB_WORKFLOW_REF:"owner/repo/.github/workflows/processar.yml@refs/heads/main"};
const alg={name:"RSASSA-PKCS1-v1_5",hash:"SHA-256",modulusLength:2048,publicExponent:new Uint8Array([1,0,1])};
const keys=await crypto.subtle.generateKey(alg,true,["sign","verify"]);
const pub=await crypto.subtle.exportKey("jwk",keys.publicKey);
pub.kid="one";
const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
const time=Math.floor(Date.now()/1000);
const claims={iss:"https://token.actions.githubusercontent.com",aud:"abastecimento-rj-importacao",repository_id:"123",workflow_ref:env.GITHUB_WORKFLOW_REF,ref:"refs/heads/main",event_name:"workflow_dispatch",iat:time,exp:time+300};
async function token(extra={}){
 const prefix=enc({alg:"RS256",kid:"one"})+"."+enc({...claims,...extra});
 const s=await crypto.subtle.sign(alg,keys.privateKey,Buffer.from(prefix));
 return prefix+"."+Buffer.from(s).toString("base64url");
}
const jwt=await token();
assert.equal(await authorized(jwt,env,{getKeys:async()=>[pub]}),true);
for(const claims of [{repository_id:"999"},{ref:"refs/heads/random"},{aud:"wrong"},{exp:time-1}]){
 assert.equal(await authorized(await token(claims),env,{getKeys:async()=>[pub]}),false);
}
const pdf={kind:"pdf",period:"2026-11-30",source_url:"https://www.rj.gov.br/ceasa/boletim.pdf",source_sha256:"a".repeat(64),rejected:1};
pdf.rows=[{date:pdf.period,source_url:pdf.source_url,product_class:"Maracujá",package:"Cx 10 kg",min:110,modal:120,max:130,currency:"BRL",page:1}];
assert.equal(checked(pdf).source,"ceasa-rj-referencia-parcial");
assert.throws(()=>checked({...pdf,rows:[...pdf.rows,...pdf.rows]}),/repetidas/);
const db=new DatabaseSync(":memory:");
db.exec("CREATE TABLE editions(source,quote_date,collected_at,url,row_count,rows_json,fingerprint UNIQUE);CREATE TABLE runs(source,attempted_at,status,detail,row_count)");
let failed=false;
env.DB={prepare:s=>({bind:(...params)=>({s,params})}),batch:async stmts=>{
  if(failed)throw Error("temporária");
  db.exec("BEGIN");
  try{const entries=stmts.map(({s,params})=>({meta:db.prepare(s).run(...params)}));db.exec("COMMIT");return entries;}
  catch(e){db.exec("ROLLBACK");throw e;}
}};
const original=globalThis.fetch;
globalThis.fetch=async url=>{
 assert.equal(url,"https://token.actions.githubusercontent.com/.well-known/jwks");
 return Response.json({keys:[pub]});
};
const body=JSON.stringify(pdf);
const sha=Buffer.from(await crypto.subtle.digest("SHA-256",Buffer.from(body))).toString("hex");
const req=(hash=sha)=>new Request("https://worker.invalid/ingest",{method:"POST",headers:{authorization:"Bearer "+jwt,"x-content-sha256":hash},body});
try{
 assert.equal((await receiver.fetch(req("0".repeat(64)),env)).status,422);
 failed=true;assert.equal((await receiver.fetch(req(),env)).status,503);
 failed=false;assert.equal((await (await receiver.fetch(req(),env)).json()).inserted,true);
 assert.equal((await (await receiver.fetch(req(),env)).json()).inserted,false);
 assert.equal(db.prepare("SELECT count(*) n FROM editions").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM runs").get().n,1);
 console.log("OIDC, assinatura, identidade, SHA, retry, escrituras atômicas e replay verificados em SQLite isolado");
}finally{globalThis.fetch=original;db.close();}
