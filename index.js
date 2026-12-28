const FALLBACK_VERSION = '1.4.11';
const LAST_VERSION_KEY = 'shunxi.runtime.lastVersion.v1';

async function resolveLiveVersion() {
  try {
    const url = new URL(`./manifest.json?_=${Date.now()}`, import.meta.url);
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.version === 'string' && /^\d+\.\d+\.\d+$/.test(data.version.trim())) {
        return data.version.trim();
      }
    }
  } catch {}
  return FALLBACK_VERSION;
}

async function purgeMomentTheatreCaches() {
  try {
    if (typeof caches === 'undefined' || typeof caches.keys !== 'function') return 0;
    let removed = 0;
    const names = await caches.keys();
    for (const name of names) {
      try {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          if (/momenttheatre|shunxi|\/src\/|\/style\.css|\/manifest\.json|\/index\.js/i.test(req.url)) {
            if (await cache.delete(req)) removed++;
          }
        }
      } catch {}
    }
    return removed;
  } catch {
    return 0;
  }
}

let starting = false;
async function start() {
  const liveVersion = await resolveLiveVersion();
  let lastVersion = '';
  try { lastVersion = localStorage.getItem(LAST_VERSION_KEY) || ''; } catch {}
  const versionChanged = Boolean(lastVersion && lastVersion !== liveVersion);
  if (versionChanged) {
    await purgeMomentTheatreCaches();
  }

  const existingRoot = document.getElementById('shunxi-extension-root');
  if (existingRoot && existingRoot.dataset.version !== liveVersion) {
    try { await globalThis.__shunxiController__?.dispose?.(); } catch {}
    try { existingRoot.remove(); } catch {}
    starting = false;
  }
  if (starting || document.getElementById('shunxi-extension-root')) return;
  starting = true;

  let host;
  try {
    const bust = versionChanged ? `&cb=${Date.now()}` : '';
    const [{ mount }, { TavernHost }] = await Promise.all([
      import(`./src/app.js?v=${encodeURIComponent(liveVersion)}${bust}`),
      import(`./src/host.js?v=${encodeURIComponent(liveVersion)}${bust}`),
    ]);
    host = new TavernHost(() => globalThis.SillyTavern.getContext(), import.meta.url);
    await host.initialize();
    const controller = await mount(host);
    globalThis.__shunxiController__ = controller;
    try { localStorage.setItem(LAST_VERSION_KEY, liveVersion); } catch {}
    if (versionChanged) {
      globalThis.toastr?.info(`瞬息已更新至 v${liveVersion}，旧缓存已自动清理。`, '瞬息 · 缓存已刷新');
    }
  } catch (error) {
    host?.dispose();
    console.error('[瞬息] 初始化失败', error);
    globalThis.toastr?.error(error.message, '瞬息初始化失败');
    starting = false;
  }
}

globalThis.__shunxiPurgeCaches__ = purgeMomentTheatreCaches;

const context = globalThis.SillyTavern?.getContext?.();
if (context?.eventSource && context?.eventTypes?.APP_READY) {
  // APP_READY is a sticky event in SillyTavern 1.15–1.18; late subscribers also run.
  context.eventSource.on(context.eventTypes.APP_READY, start);
  setTimeout(() => {
    if (!starting && !document.getElementById('shunxi-extension-root') && globalThis.SillyTavern?.getContext?.()?.accountStorage) {
      void start();
    }
  }, 600);
} else console.error('[瞬息] 请作为 SillyTavern 1.15～1.18 原生扩展安装。');
