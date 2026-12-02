'use strict';
const versionKeys = new Map();
const scope = new URL(self.registration.scope);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
function accept(message) {
  if (!message || message.type!=='atlas-unlock' || !/^[a-f0-9]{24}$/.test(message.release) || !message.key || !Array.isArray(message.items)) return false;
  versionKeys.set(message.release,{key:message.key,files:new Map(message.items.map(item=>[item[0],item.slice(1)]))});
  return true;
}
self.addEventListener('message',e=>{
  const path = e.source?.url ? new URL(e.source.url) : null;
  if (path?.origin!==scope.origin || ![scope.pathname,scope.pathname+'index.html'].includes(path.pathname)) return;
  if (accept(e.data)) e.ports[0]?.postMessage('ready');
});
async function recover(release) {
  if (versionKeys.has(release)) return versionKeys.get(release);
  const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const roots=all.filter(c=>[scope.pathname,scope.pathname+'index.html'].includes(new URL(c.url).pathname));
  if(!roots.length)return;
  await new Promise(resolve=>{
    const timeout=setTimeout(resolve,2500);
    for (const root of roots) {
      const channel=new MessageChannel();
      channel.port1.onmessage=e=>{if(e.data?.release===release&&accept(e.data)){clearTimeout(timeout);resolve();}};
      root.postMessage({type:'atlas-request-key',release},[channel.port2]);
    }
  });
  return versionKeys.get(release);
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  const prefix=scope.pathname+'v/';
  if (url.origin!==scope.origin || !url.pathname.startsWith(prefix))return;
  event.respondWith((async()=>{
    const rel=url.pathname.slice(prefix.length), slash=rel.indexOf('/'), release=rel.slice(0,slash);
    if(slash<0 || !/^[a-f0-9]{24}$/.test(release))return new Response('',{status:404});
    try {
      const entry=await recover(release);
      if (!entry)return new Response('请从完整的分享入口打开。',{status:403});
      const path=decodeURIComponent(rel.slice(slash+1))||'index.html', file=entry.files.get(path);
      if (!file)return new Response('',{status:404});
      const headers={'Content-Type':file[1],'Referrer-Policy':'no-referrer','Cache-Control':'private, no-store','X-Atlas-Release':release, 'X-Content-Type-Options':'nosniff'};
      if(event.request.method==='HEAD')return new Response(null,{headers});
      const external=await fetch(new URL('content/'+file[0],scope),{cache:'force-cache',referrerPolicy:'no-referrer'});
      if (!external.ok) return new Response('',{status:external.status});
      const envelope=new Uint8Array(await external.arrayBuffer());
      const data=envelope.subarray(envelope.indexOf(10)+1);
      const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},entry.key,data.subarray(12));
      return new Response(clear,{headers});
    }catch(_){return new Response('图片或页面暂未加载，请刷新。',{status:502});}
  })());
});
