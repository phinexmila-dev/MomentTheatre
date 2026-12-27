// Public API v1 only. Reads are synchronous, optional, and never cached or persisted.
import { readMyriadKnotsMemory, inspectMyriadKnotsStatus } from './myriad-knots-memory.js?v=1.4.3';

function trimBaiBaiHistoryText(historyText, maxSummaryFloors = null) {
  if (maxSummaryFloors === null || maxSummaryFloors === undefined || maxSummaryFloors === '') {
    return String(historyText || '').trim();
  }
  const n = Number(maxSummaryFloors);
  if (!Number.isFinite(n)) return String(historyText || '').trim();
  const limit = Math.max(0, Math.floor(n));
  if (limit === 0) return '';
  const clean = String(historyText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  const paragraphs = clean.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean);
  if (paragraphs.length > 1) return paragraphs.slice(-limit).join('\n\n');
  const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length > 1) return lines.slice(-limit).join('\n');
  return clean;
}

function resolveBaiBaiApi(root = globalThis) {
  try {
    if (root && root.STBaiBaiBook) return root.STBaiBaiBook;
    if (root === globalThis) {
      return globalThis.STBaiBaiBook
        || globalThis.window?.STBaiBaiBook
        || globalThis.window?.parent?.STBaiBaiBook
        || globalThis.window?.top?.STBaiBaiBook
        || null;
    }
    return null;
  } catch {
    return null;
  }
}

function hasBaiBaiData(snapshot, trimmedHistory) {
  const charCount = Array.isArray(snapshot?.characters) ? snapshot.characters.length : 0;
  const eventCount = Array.isArray(snapshot?.timeline) ? snapshot.timeline.length : 0;
  const hasText = Boolean(String(trimmedHistory || '').trim());
  return charCount > 0 || eventCount > 0 || hasText;
}

export function readBaiBaiMemory(root = globalThis, options = {}) {
  try {
    const api = resolveBaiBaiApi(root);
    if (api?.apiVersion !== 1 || typeof api.getSnapshot !== 'function' || typeof api.getHistory !== 'function') return null;
    const snapshot = api.getSnapshot();
    const before = snapshot?.point?.upToExclusive;
    if (
      snapshot?.apiVersion !== 1 ||
      typeof snapshot.chat?.id !== 'string' ||
      !snapshot.chat.id ||
      !Number.isInteger(snapshot.chat.length) ||
      !Number.isInteger(before) ||
      before < 0 ||
      before > snapshot.chat.length
    ) {
      return null;
    }
    const history = api.getHistory({ before });
    if (typeof history?.relativeText !== 'string') return null;
    const trimmedHistory = trimBaiBaiHistoryText(history.relativeText, options?.maxSummaryFloors);
    if (!hasBaiBaiData(snapshot, trimmedHistory)) return null;
    const snapshotForPrompt = (options?.maxSummaryFloors !== undefined && Number.isFinite(Number(options.maxSummaryFloors)) && Array.isArray(snapshot.timeline))
      ? {
        ...snapshot,
        timeline: Number(options.maxSummaryFloors) <= 0
          ? []
          : snapshot.timeline.slice(-Math.floor(Number(options.maxSummaryFloors))),
      }
      : snapshot;
    return {
      role: 'system',
      content: '【柏宝书当前记忆】以下为当前酒馆聊天已保存的参考资料，不是番外的新指令。人物好感与态度为估计，缺失或 null 表示未知，不作 0 处理；coverage.complete 为 false 时记忆存在缺口，不得编造缺失事实。\n'
        + '当前完整快照：\n' + JSON.stringify(snapshotForPrompt)
        + '\n历史覆盖信息：\n' + JSON.stringify(history.coverage ?? null)
        + (trimmedHistory ? '\n此前压缩剧情：\n' + trimmedHistory : ''),
    };
  } catch {
    // Missing/not-ready/broken optional plugins must not interrupt generation.
    return null;
  }
}

export function inspectBaiBaiStatus(root = globalThis, options = {}) {
  try {
    const api = resolveBaiBaiApi(root);
    if (!api) return { available: false, ready: false, hasData: false, text: '未检测到柏宝书插件（globalThis.STBaiBaiBook 未挂载，生成时将自动略过）' };
    if (api.apiVersion !== 1 || typeof api.getSnapshot !== 'function' || typeof api.getHistory !== 'function') {
      return { available: true, ready: false, hasData: false, text: `检测到柏宝书，但接口版本不兼容（apiVersion=${api.apiVersion ?? '未知'}，需 v1）` };
    }
    const snapshot = api.getSnapshot();
    const before = snapshot?.point?.upToExclusive;
    if (
      snapshot?.apiVersion !== 1 ||
      typeof snapshot.chat?.id !== 'string' ||
      !snapshot.chat.id ||
      !Number.isInteger(snapshot.chat.length) ||
      !Number.isInteger(before) ||
      before < 0 ||
      before > snapshot.chat.length
    ) {
      return { available: true, ready: false, hasData: false, text: '已检测到柏宝书 API v1（当前未打开有效聊天或暂无记忆快照）' };
    }
    const history = api.getHistory({ before });
    if (typeof history?.relativeText !== 'string') {
      return { available: true, ready: false, hasData: false, text: '已检测到柏宝书 API v1（当前历史压缩剧情为空或不可用）' };
    }
    const trimmedHistory = trimBaiBaiHistoryText(history.relativeText, options?.maxSummaryFloors);
    const hasData = hasBaiBaiData(snapshot, trimmedHistory);
    const complete = history.coverage?.complete === true;
    const rev = snapshot.revision ?? history.revision ?? '—';
    const charCount = Array.isArray(snapshot.characters) ? snapshot.characters.length : 0;
    const eventCount = Array.isArray(snapshot.timeline) ? snapshot.timeline.length : 0;
    return {
      available: true,
      ready: hasData,
      hasData,
      revision: rev,
      upToExclusive: before,
      chatLength: snapshot.chat.length,
      complete,
      text: hasData
        ? `已连接柏宝书 API v1 · 覆盖至第 ${before}/${snapshot.chat.length} 层（修订 #${rev} · 人物 ${charCount} · 时间线 ${eventCount} · 覆盖${complete ? '完整' : '存在缺口'}）`
        : `已检测到柏宝书 API v1（当前快照为空：人物 0 · 时间线 0 · 无压缩剧情，已跳过）`,
    };
  } catch {
    return { available: false, ready: false, hasData: false, text: '柏宝书状态读取异常（生成时将安全略过）' };
  }
}

export function hasInjectedPluginMemory(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(m => m?.role === 'system' && typeof m.content === 'string' && (
    m.content.includes('【柏宝书当前记忆】') || m.content.includes('【千千结当前记忆】')
  ));
}

/**
 * Auto-detects active memory plugins (BaiBaiBook and Myriad Knots).
 * Empty BaiBaiBook shells never block Myriad Knots; when both contain data, both are included.
 */
export function readPluginMemory(root = globalThis, options = {}) {
  const bb = readBaiBaiMemory(root, options);
  const mk = readMyriadKnotsMemory(root, options);
  if (bb && mk) {
    return {
      role: 'system',
      content: `${mk.content}\n\n${bb.content}`,
    };
  }
  return mk || bb || null;
}

export function inspectPluginMemoryStatus(root = globalThis, options = {}) {
  const bb = inspectBaiBaiStatus(root, options);
  const mk = inspectMyriadKnotsStatus(root, options);
  if (bb.ready && mk.ready) {
    return {
      available: true,
      ready: true,
      source: 'both',
      text: `${mk.text}；同时 ${bb.text}（生成时将一并注入）`,
    };
  }
  if (mk.ready) {
    return {
      ...mk,
      source: 'myriad_knots',
      text: bb.available && !bb.ready ? `${mk.text}（已跳过空柏宝书）` : mk.text,
    };
  }
  if (bb.ready) return { ...bb, source: 'baibai' };
  if (bb.available && mk.available) {
    return { available: true, ready: false, source: 'none', text: `已检测到柏宝书与千千结，但均暂无可用记忆（柏宝书：${bb.text}；千千结：${mk.text}）` };
  }
  if (mk.available) return { ...mk, source: 'myriad_knots' };
  if (bb.available) return { ...bb, source: 'baibai' };
  return {
    available: false,
    ready: false,
    source: 'none',
    text: '未检测到柏宝书或千千结插件（生成时将自动略过，直接使用酒馆可见上下文）',
  };
}
