'use strict';
(async () => {
  const status = document.getElementById('status');
  const frame = document.getElementById('guide');
  const retry = document.getElementById('retry');
  const keyString = location.hash.slice(1);
  retry.onclick = () => location.reload();
  if (!/^[A-Za-z0-9_-]{43}$/.test(keyString)) {
    status.textContent = '请从飞书消息打开完整的攻略链接。';
    return;
  }
  const utf8 = new TextDecoder();
  function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  async function timed(promise, ms) {
    let timer;
    try {
      return await Promise.race([promise,new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]);
    } finally {clearTimeout(timer);}
  }
  async function load(url, options = {}) {
    const response = await fetch(url, { referrerPolicy:'no-referrer', ...options });
    if (!response.ok) throw new Error('network');
    return response;
  }
  try {
    const raw = Uint8Array.from(atob(keyString.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const rev=new URLSearchParams(location.search).get('r')||'';
    const manifestPath = new URL('./release.json', location.href);
    if (/^[a-f0-9]{24}$/.test(rev)) manifestPath.searchParams.set('r', rev);
    manifestPath.searchParams.set('t', String(Math.floor(Date.now() / 60000)));
    const release = await (await load(manifestPath, {cache:'no-store'})).json();
    async function decoded(file) {
      const envelope = new Uint8Array(await (await load('./content/' + file)).arrayBuffer());
      const blob = envelope.subarray(envelope.indexOf(10) + 1);
      return crypto.subtle.decrypt({name:'AES-GCM',iv:blob.slice(0,12)}, key, blob.subarray(12));
    }
    const manifest = JSON.parse(utf8.decode(await decoded(release.manifest)));
    const unlock = {type:'atlas-unlock',release:release.id,key,items:manifest.items};
    function reveal(){frame.hidden=false;document.querySelector('main').hidden=true;}
    async function openLightweight() {
      if (!('serviceWorker' in navigator)) throw new Error('unsupported');
      navigator.serviceWorker.addEventListener('message', e => {
        if (e.data?.type === 'atlas-request-key' && e.data.release === release.id && e.ports[0] && e.source?.scriptURL === new URL('./worker.js', location.href).href) e.ports[0].postMessage(unlock);
      });
      await timed(navigator.serviceWorker.register('./worker.js', {scope:'./',updateViaCache:'none'}),5000);
      await timed(navigator.serviceWorker.ready,5000);
      let left = 30;
      while (!navigator.serviceWorker.controller && left-- > 0) await delay(150);
      if (!navigator.serviceWorker.controller) throw new Error('controller');
      const channel = new MessageChannel();
      const registered = new Promise((ok, no) => { channel.port1.onmessage = e => e.data==='ready'?ok():no(new Error('key')); });
      navigator.serviceWorker.controller.postMessage(unlock,[channel.port2]);
      await timed(registered, 4000);
      const url = './v/' + release.id + '/index.html';
      const probe = await load(url,{method:'HEAD'});
      if (probe.headers.get('x-atlas-release') !== release.id) throw new Error('controller');
      await timed(new Promise((ok, no) => {
        frame.onload = () => {
          try {
            if (!frame.contentDocument?.querySelector('h1')) throw new Error('content');
            document.title=frame.contentDocument.title||'旅行图册';reveal();ok();
          } catch(error) {no(error);}
        };
        frame.onerror = no;frame.src = url;
      }), 40000);
    }
    try {
      await timed(openLightweight(), 50000);
    } catch (_) {
      status.textContent = '正在打开兼容阅读版，首次加载图片需要一点时间。';
      frame.onload = null;frame.onerror = null;
      const data = await decoded(manifest.offline);
      const html = utf8.decode(data);
      if (!html.toLowerCase().includes('<!doctype html')) throw new Error('file');
      frame.onload = () => {
        const guide = frame.contentDocument;
        document.title = guide.title || '旅行图册';
        // A srcdoc document resolves fragment links against its enclosing page.
        guide.addEventListener('click', event => {
          if (event.defaultPrevented) return;
          const link = event.target.closest?.('a[href^="#"]');
          if (!link) return;
          const target = guide.getElementById(link.getAttribute('href').slice(1));
          if (!target) return;
          event.preventDefault();
          target.scrollIntoView({ block: 'start' });
        });
        reveal();
      };
      frame.srcdoc = html;
    }
  } catch (_) {
    status.textContent = '加载未完成。请检查网络，并确认打开的是飞书消息中的完整链接。';
    retry.hidden=false;
  }
})();
