const ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE = "abastecimento-rj-importacao";
const MAX = 450000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const decode64 = value => {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
};
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), x => x.toString(16).padStart(2,"0")).join("");
const reply = (data, status=200) => Response.json(data,{status,headers:{"cache-control":"no-store"}});
let cached;

export async function authorized(token,env,{now=Date.now(),getKeys}={}) {
  const parts=String(token??"").split(".");
  if(parts.length!==3||token.length>14000||!env.GITHUB_REPO_ID||!env.GITHUB_WORKFLOW_REF)return false;
  try{
    const [h,p,s]=parts;
    const header=JSON.parse(decoder.decode(decode64(h))), payload=JSON.parse(decoder.decode(decode64(p)));
    if(header.alg!=="RS256"||typeof header.kid!=="string"||payload.iss!==ISSUER||payload.aud!==AUDIENCE||
      String(payload.repository_id)!==env.GITHUB_REPO_ID||payload.workflow_ref!==env.GITHUB_WORKFLOW_REF||
      payload.ref!=="refs/heads/main"||payload.event_name!=="workflow_dispatch"||
      !Number.isFinite(payload.exp)||payload.exp<=now/1000||!Number.isFinite(payload.iat)||
      payload.iat>now/1000+30||now/1000-payload.iat>600||
      (payload.nbf!==undefined&&(!Number.isFinite(payload.nbf)||payload.nbf>now/1000+30)))return false;
    const lookup=getKeys??(async ()=>{
      if(cached&&cached.expires>now)return cached.keys;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      let j;
      try {
        const response = await fetch(ISSUER + "/.well-known/jwks", {
          redirect: "manual",
          signal: controller.signal,
        });
        if (!response.ok) throw Error("JWKS");
        j = await response.json();
        if (!Array.isArray(j.keys)) throw Error("JWKS inválido");
      } finally {
        clearTimeout(timeout);
      }
      cached={keys:j.keys,expires:now+300000};
      return j.keys;
    });
    const jwk=(await lookup()).find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig"));
    if(!jwk)return false;
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode64(s),encoder.encode(h+"."+p));
  }catch{return false;}
}
async function limitedBody(request){
  const reader=request.body?.getReader();
  if(!reader)throw Error("corpo ausente");
  const chunks=[];
  let n=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if((n+=value.byteLength)>MAX){await reader.cancel();throw Error("limite");}
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
const validDate=d=>/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d)&&new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d;
const price=x=>Number.isFinite(x)&&x>0;
export function checked(data){
  if(!Array.isArray(data.rows)||data.rows.length<1||data.rows.length>6000||
    !/^[a-f0-9]{64}$/.test(data.source_sha256)||!Number.isSafeInteger(data.rejected)||data.rejected<0)
    throw Error("manifesto inválido");
  const url=new URL(data.source_url);
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw Error("URL inválida");
  if(data.kind==="pdf"){
    if(!validDate(data.period)||url.host!=="www.rj.gov.br"||!url.pathname.startsWith("/ceasa/")||!url.pathname.endsWith(".pdf")||
      data.rows.some(r=>r.date!==data.period||r.source_url!==data.source_url||typeof r.product_class!=="string"||!r.product_class||
        (r.package!==null&&typeof r.package!=="string")||r.currency!=="BRL"||!Number.isInteger(r.page)||r.page<1||
        ![r.min,r.modal,r.max].every(price)||r.min>r.modal||r.modal>r.max))throw Error("PDF inválido");
    const keys=data.rows.map(r=>JSON.stringify([r.product_class,r.package,r.min,r.modal,r.max]));
    if(new Set(keys).size!==keys.length)throw Error("linhas PDF repetidas");
    // Recepção externa é referência até homologar completude do extrator.
    return {source:"ceasa-rj-referencia-parcial",date:data.period};
  }
  if(data.kind==="xlsx"&&data.rejected===0&&validDate(data.period+"-01")&&url.host==="www.gov.br"&&
      url.pathname.startsWith("/conab/pt-br/atuacao/informacoes-agropecuarias/hortigranjeiros-prohort/arquivo-de-dados/prohort_mensal_")&&
      url.pathname.endsWith(".xlsx")&&new Set(data.rows.map(x=>x[12])).size===data.rows.length&&
      data.rows.every(x=>Array.isArray(x)&&x.length===13&&x[0]===data.period&&x[1]===216&&x[2]==="CEASA/RJ - RIO DE JANEIRO"&&
        typeof x[4]==="string"&&x[4]&&x.slice(6,9).every(v=>Number.isFinite(v)&&v>=0)&&Number.isInteger(x[12])))return {source:"conab-prohort-mensal",date:data.period+"-01"};
  throw Error("mensal inválido");
}
export default {async fetch(req,env){
  if(new URL(req.url).pathname!=="/ingest"||req.method!=="POST")return reply({error:"rota"},404);
  const token=req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if(!await authorized(token,env))return reply({error:"autorização"},401);
  let data, meta;
  try{
    const bytes=await limitedBody(req);
    if(await digest(bytes)!==req.headers.get("x-content-sha256"))return reply({error:"hash"},422);
    data=JSON.parse(decoder.decode(bytes));meta=checked(data);
  }catch{return reply({error:"dados"},422);}
  const fingerprint=[meta.source,data.period,data.source_sha256].join("|");
  try {
    const now=new Date().toISOString(),status=data.kind==="pdf"?"referencia_parcial":"nova_edicao";
    const [edit]=await env.DB.batch([
      env.DB.prepare("INSERT INTO editions(source,quote_date,collected_at,url,row_count,rows_json,fingerprint) VALUES(?,?,?,?,?,?,?) ON CONFLICT(fingerprint) DO NOTHING").bind(meta.source,meta.date,now,data.source_url,data.rows.length,JSON.stringify(data.rows),fingerprint),
      env.DB.prepare("INSERT INTO runs(source,attempted_at,status,detail,row_count) SELECT ?,?,?,?,? WHERE changes()=1").bind(meta.source,now,status,"GitHub OIDC; SHA-256 "+data.source_sha256,data.rows.length)
    ]);
    return reply({inserted:edit.meta.changes===1,rows:data.rows.length,source:meta.source,period:data.period});
  }catch{return reply({error:"D1"},503);}
}};
