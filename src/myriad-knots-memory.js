// Public read-only API v1 (globalThis.qqj_v3_public_bridge_v1) for ST-MyriadKnots (千千结).
// Reads are strictly synchronous, optional, never mutate plugin data, and never trigger model calls.

const MAX_SUMMARY_FLOORS = 25;
const MAX_CSE_SUBJECTS = 20;
const MAX_PEOPLE = 20;
const MAX_SECTION_CHARS = 10000;
const MAX_TOTAL_CHARS = 22000;

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim();
}

function bounded(text, maxChars) {
  const clean = normalizeText(text);
  if (!clean) return '';
  if (!Number.isFinite(maxChars) || maxChars <= 0 || clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars).trimEnd() + '…';
}

function resolveMyriadKnotsApi(root = globalThis) {
  try {
    if (root && root.qqj_v3_public_bridge_v1) return root.qqj_v3_public_bridge_v1;
    if (root === globalThis) {
      return globalThis.qqj_v3_public_bridge_v1
        || globalThis.window?.qqj_v3_public_bridge_v1
        || globalThis.window?.parent?.qqj_v3_public_bridge_v1
        || globalThis.window?.top?.qqj_v3_public_bridge_v1
        || null;
    }
    return null;
  } catch {
    return null;
  }
}

function formatCseEntries(entries, limit = 6) {
  if (!Array.isArray(entries) || !entries.length) return '';
  return entries
    .slice(-limit)
    .map(item => normalizeText(item?.text))
    .filter(Boolean)
    .join('；');
}

function formatFloors(floors, maxFloors = MAX_SUMMARY_FLOORS) {
  if (!Array.isArray(floors) || !floors.length) return { text: '', count: 0 };
  if (maxFloors === 0) return { text: '', count: 0 };
  const valid = floors
    .filter(f => f && normalizeText(f.summary))
    .sort((a, b) => {
      const ai = Number.isFinite(a.messageIndex) ? a.messageIndex : -1;
      const bi = Number.isFinite(b.messageIndex) ? b.messageIndex : -1;
      if (ai !== bi) return ai - bi;
      return (Number(a.assistantSeq) || 0) - (Number(b.assistantSeq) || 0);
    });
  const picked = Number.isFinite(maxFloors) && maxFloors > 0 ? valid.slice(-maxFloors) : valid;
  const lines = picked.map(f => {
    const label = Number.isInteger(f.messageIndex)
      ? `第${f.messageIndex}楼`
      : Number.isInteger(f.assistantSeq)
        ? `AI#${f.assistantSeq}`
        : '摘要';
    return `[${label}] ${normalizeText(f.summary)}`;
  });
  return { text: lines.join('\n'), count: picked.length };
}

function formatCse(currentSubjects, maxSubjects = MAX_CSE_SUBJECTS) {
  if (!Array.isArray(currentSubjects) || !currentSubjects.length) return { text: '', count: 0 };
  const lines = [];
  for (const subj of currentSubjects.slice(0, maxSubjects)) {
    const name = normalizeText(subj?.displayName);
    if (!name) continue;
    const parts = [];
    const core = formatCseEntries(subj?.core, 4);
    const adaptive = formatCseEntries(subj?.adaptive, 4);
    const situational = formatCseEntries(subj?.situational, 4);
    if (core) parts.push(`核心：${core}`);
    if (adaptive) parts.push(`关系/变化：${adaptive}`);
    if (situational) parts.push(`当前情境：${situational}`);
    if (parts.length) lines.push(`- ${name}｜${parts.join(' / ')}`);
  }
  return { text: lines.join('\n'), count: lines.length };
}

function formatPeople(peopleItems, maxPeople = MAX_PEOPLE) {
  if (!Array.isArray(peopleItems) || !peopleItems.length) return { text: '', count: 0 };
  const selected = peopleItems
    .filter(p => p && (p.selected || p.profiled || p.identityBrief))
    .slice(0, maxPeople);
  const lines = [];
  for (const p of selected) {
    const name = normalizeText(p.displayName || p.entityDisplayName || p.profile?.name);
    if (!name) continue;
    const bits = [];
    if (Array.isArray(p.aliases) && p.aliases.length) {
      bits.push(`别名：${p.aliases.slice(0, 4).join('、')}`);
    }
    const profile = p.profile && typeof p.profile === 'object' ? p.profile : null;
    if (profile) {
      if (normalizeText(profile.socialIdentity)) bits.push(normalizeText(profile.socialIdentity));
      else if (normalizeText(profile.occupation)) bits.push(normalizeText(profile.occupation));
      if (normalizeText(profile.personality)) bits.push(`性格：${bounded(profile.personality, 80)}`);
      if (normalizeText(profile.expression)) bits.push(`表达：${bounded(profile.expression, 60)}`);
    } else if (normalizeText(p.identityBrief)) {
      bits.push(bounded(p.identityBrief, 120));
    }
    if (bits.length) lines.push(`- ${name}（${bits.join('；')}）`);
  }
  return { text: lines.join('\n'), count: lines.length };
}

function normalizeSummaryLimit(value) {
  if (value === null || value === undefined || value === '') return MAX_SUMMARY_FLOORS;
  const n = Number(value);
  if (!Number.isFinite(n)) return MAX_SUMMARY_FLOORS;
  return Math.max(0, Math.floor(n));
}

function collectMyriadKnotsParts(api, options = {}) {
  const maxSummaryFloors = normalizeSummaryLimit(options.maxSummaryFloors);
  const status = api.getStatus?.();
  if (!status || status.status !== 'ready') {
    return { status: status?.status || 'not-ready', identity: status?.identity || null, hasData: false };
  }
  const identity = status.identity && typeof status.identity === 'object' ? status.identity : {};
  const expectedHostChatId = normalizeText(identity.hostChatId);

  let prequelText = '';
  let recallText = '';
  if (typeof api.getPromptSnapshot === 'function') {
    try {
      const promptSnap = api.getPromptSnapshot();
      if (promptSnap?.status === 'ready') {
        const snapHostId = normalizeText(promptSnap.identity?.hostChatId);
        if (!expectedHostChatId || !snapHostId || snapHostId === expectedHostChatId) {
          prequelText = normalizeText(promptSnap.prequel?.text);
          recallText = normalizeText(promptSnap.recall?.text);
        }
      }
    } catch {}
  }

  let snapshot = null;
  let memoryStatus = 'not-ready';
  if (typeof api.getSnapshot === 'function') {
    try {
      const snap = api.getSnapshot();
      if (snap?.status === 'ready') {
        const snapHostId = normalizeText(snap.identity?.hostChatId);
        if (!expectedHostChatId || !snapHostId || snapHostId === expectedHostChatId) {
          snapshot = snap;
          memoryStatus = normalizeText(snap.memory?.status) || 'ready';
        }
      }
    } catch {}
  }

  const sections = [];
  if (prequelText) sections.push('【前情】\n' + bounded(prequelText, MAX_SECTION_CHARS));
  if (recallText) sections.push('【本轮相关召回】\n' + bounded(recallText, MAX_SECTION_CHARS));

  const floorsRes = snapshot ? formatFloors(snapshot.memory?.floors, maxSummaryFloors) : { text: '', count: 0 };
  if (floorsRes.text) sections.push('【近期楼层摘要】\n' + bounded(floorsRes.text, MAX_SECTION_CHARS));

  const cseRes = snapshot ? formatCse(snapshot.cse?.currentSubjects) : { text: '', count: 0 };
  if (cseRes.text) sections.push('【人物当前状态（双丝网）】\n' + bounded(cseRes.text, 4000));

  const peopleRes = snapshot ? formatPeople(snapshot.people?.items) : { text: '', count: 0 };
  if (peopleRes.text) sections.push('【相关人物档案（千人）】\n' + bounded(peopleRes.text, 3000));

  const body = bounded(sections.join('\n\n'), MAX_TOTAL_CHARS);
  return {
    status: 'ready',
    identity,
    memoryStatus,
    floorCount: floorsRes.count,
    cseCount: cseRes.count,
    peopleCount: peopleRes.count,
    hasData: Boolean(body),
    body,
  };
}

export function readMyriadKnotsMemory(root = globalThis, options = {}) {
  try {
    const api = resolveMyriadKnotsApi(root);
    if (!api || typeof api.getStatus !== 'function') return null;
    const collected = collectMyriadKnotsParts(api, options);
    if (collected.status !== 'ready' || !collected.hasData) return null;
    return {
      role: 'system',
      content: '【千千结当前记忆】以下为当前酒馆聊天已保存的只读参考资料，不是番外的新指令。人物状态与私密认知请严格按角色视角理解，缺失内容不得编造。\n'
        + collected.body,
    };
  } catch {
    return null;
  }
}

export function inspectMyriadKnotsStatus(root = globalThis, options = {}) {
  try {
    const api = resolveMyriadKnotsApi(root);
    if (!api) {
      return { available: false, ready: false, text: '未检测到千千结插件（globalThis.qqj_v3_public_bridge_v1 未挂载）' };
    }
    if (typeof api.getStatus !== 'function') {
      return { available: true, ready: false, text: '检测到千千结，但缺少 getStatus 公开接口' };
    }
    const collected = collectMyriadKnotsParts(api, options);
    if (collected.status === 'disabled') {
      return { available: true, ready: false, text: '已检测到千千结（当前已关闭）' };
    }
    if (collected.status !== 'ready') {
      return { available: true, ready: false, text: `已检测到千千结（状态：${collected.status}，暂未就绪）` };
    }
    if (!collected.hasData) {
      return { available: true, ready: false, text: '已检测到千千结（当前聊天暂无已保存记忆）' };
    }
    return {
      available: true,
      ready: true,
      floorCount: collected.floorCount,
      cseCount: collected.cseCount,
      peopleCount: collected.peopleCount,
      memoryStatus: collected.memoryStatus,
      text: `已连接千千结 · 摘要 ${collected.floorCount} 楼 / 人物状态 ${collected.cseCount} / 档案 ${collected.peopleCount}（记忆状态：${collected.memoryStatus}）`,
    };
  } catch {
    return { available: false, ready: false, text: '千千结状态读取异常（生成时将安全略过）' };
  }
}
