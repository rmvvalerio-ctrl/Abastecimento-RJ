// Colocar somente no cron existente, após configurar o repositório e o segredo.
export async function dispatch(env, candidate, previousSha) {
  if(!env.RADAR_GITHUB_TOKEN||!/^[-a-z0-9]+\/[-a-z0-9]+$/i.test(env.RADAR_GITHUB_REPO??""))return {queued:false,reason:"credencial ou repositório ausente"};
  if(!candidate?.pending||!candidate.validator)return {queued:false,reason:"mudança forte não confirmada"};
  if(!["pdf","xlsx"].includes(candidate.kind)||!candidate.date||!candidate.url)throw Error("candidato inválido");
  const key="github-dispatch|"+candidate.kind+"|"+candidate.url;
  const last=await env.BOLETIM_SNAPSHOT.get(key,"json");
  if(last?.validator===candidate.validator&&Date.now()-last.at<6*3600000)return {queued:false,reason:"evento já solicitado neste intervalo"};
  const response=await fetch("https://api.github.com/repos/"+env.RADAR_GITHUB_REPO+"/actions/workflows/processar.yml/dispatches",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(6000),
    headers:{authorization:"Bearer "+env.RADAR_GITHUB_TOKEN,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28","content-type":"application/json","user-agent":"abastecimento-rj"},
    body:JSON.stringify({ref:"main",inputs:{kind:candidate.kind,period:candidate.date,source_url:candidate.url,previous_sha:previousSha??""}})
  });
  if(!response.ok)return {queued:false,status:response.status};
  await env.BOLETIM_SNAPSHOT.put(key,JSON.stringify({validator:candidate.validator,at:Date.now()}),{expirationTtl:86400});
  return {queued:true};
}
