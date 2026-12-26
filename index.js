import { mount } from './src/app.js?v=1.4.1';
import { TavernHost } from './src/host.js?v=1.4.1';

let starting = false;
async function start() {
  const existingRoot = document.getElementById('shunxi-extension-root');
  if (existingRoot && existingRoot.dataset.version !== '1.4.1') {
    try { await globalThis.__shunxiController__?.dispose?.(); } catch {}
    try { existingRoot.remove(); } catch {}
    starting = false;
  }
  if (starting || document.getElementById('shunxi-extension-root')) return;
  starting = true;
  let host;
  try {
    host = new TavernHost(() => globalThis.SillyTavern.getContext(), import.meta.url);
    await host.initialize();
    const controller = await mount(host);
    globalThis.__shunxiController__ = controller;
  } catch (error) {
    host?.dispose();
    console.error('[瞬息] 初始化失败', error);
    globalThis.toastr?.error(error.message, '瞬息初始化失败');
    starting = false;
  }
}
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
