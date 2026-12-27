// Public read-only API v1 (globalThis.qqj_v3_public_bridge_v1 & globalThis.qqj_qianshi_backend_v1)
// for ST-MyriadKnots (千千结 + 千事). Reads never mutate plugin data and never trigger model calls.

const MAX_SUMMARY_FLOORS = 25;
const MAX_CSE_SUBJECTS = 24;
const MAX_PEOPLE = 24;
const MAX_MATTERS = 24;
const MAX_EVENTS = 30;
const MAX_SECTION_CHARS = 10000;
const MAX_TOTAL_CHARS = 28000;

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

function resolveGlobalBridge(root, key) {
  try {
    if (root && root[key]) return root[key];
    if (root === globalThis) {
      return globalThis[key]
        || globalThis.window?.[key]
        || globalThis.window?.parent?.[key]
        || globalThis.window?.top?.[key]
        || null;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveMyriadKnotsApi(root = globalThis) {
  return resolveGlobalBridge(root, 'qqj_v3_public_bridge_v1');
}

export function resolveQianshiApi(root = globalThis) {
  return resolveGlobalBridge(root, 'qqj_qianshi_backend_v1');
}

function normalizeSummaryLimit(value) {
  if (value === null || value === undefined || value === '') return MAX_SUMMARY_FLOORS;
  const n = Number(value);
  if (!Number.isFinite(n)) return MAX_SUMMARY_FLOORS;
  return Math.max(0, Math.floor(n));
}

function extractKeywords(query) {
  const clean = normalizeText(query);
  if (!clean) return [];
  const tokens = clean
    .split(/[\s,，。！？!?;；:：、（）()\[\]【】「」『』"'\n]+/)
    .map(t => t.trim())
    .filter(t => t.length >= 2);
  return [...new Set(tokens)].slice(0, 24);
}

function keywordScore(text, keywords) {
  if (!keywords.length || !text) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (lower.includes(kw.toLowerCase())) score += kw.length >= 3 ? 2 : 1;
  }
  return score;
}

function formatCseEntries(entries, limit = 8) {
  if (!Array.isArray(entries) || !entries.length) return '';
  return entries
    .slice(-limit)
    .map(item => {
      const t = normalizeText(item?.text);
      if (!t) return '';
      const toward = normalizeText(item?.towardDisplayName);
      const vis = normalizeText(item?.visibility);
      const prefix = toward ? `[对${toward}]` : '';
      const suffix = vis && vis !== 'public' && vis !== 'shared' ? `（${vis}）` : '';
      return `${prefix}${t}${suffix}`;
    })
    .filter(Boolean)
    .join('；');
}

function formatFloors(floors, maxFloors = MAX_SUMMARY_FLOORS) {
  if (!Array.isArray(floors) || !floors.length) return { text: '', count: 0, total: 0 };
  const valid = floors
    .filter(f => f && normalizeText(f.summary))
    .sort((a, b) => {
      const ai = Number.isFinite(a.messageIndex) ? a.messageIndex : -1;
      const bi = Number.isFinite(b.messageIndex) ? b.messageIndex : -1;
      if (ai !== bi) return ai - bi;
      return (Number(a.assistantSeq) || 0) - (Number(b.assistantSeq) || 0);
    });
  if (maxFloors === 0) return { text: '', count: 0, total: valid.length };
  const picked = Number.isFinite(maxFloors) && maxFloors > 0 ? valid.slice(-maxFloors) : valid;
  const lines = picked.map(f => {
    const label = Number.isInteger(f.messageIndex)
      ? `第${f.messageIndex}楼`
      : Number.isInteger(f.assistantSeq)
        ? `AI#${f.assistantSeq}`
        : '摘要';
    const tag = f.summarySource === 'user' ? '（人工）' : '';
    return `[${label}${tag}] ${normalizeText(f.summary)}`;
  });
  return { text: lines.join('\n'), count: picked.length, total: valid.length };
}

function formatCse(currentSubjects, maxSubjects = MAX_CSE_SUBJECTS) {
  if (!Array.isArray(currentSubjects) || !currentSubjects.length) return { text: '', count: 0 };
  const lines = [];
  for (const subj of currentSubjects.slice(0, maxSubjects)) {
    const name = normalizeText(subj?.displayName);
    if (!name) continue;
    const parts = [];
    const core = formatCseEntries(subj?.core, 6);
    const adaptive = formatCseEntries(subj?.adaptive, 6);
    const situational = formatCseEntries(subj?.situational, 6);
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
      if (normalizeText(profile.organization)) bits.push(`阵营：${bounded(profile.organization, 50)}`);
      if (normalizeText(profile.identityRelations)) bits.push(`关系：${bounded(profile.identityRelations, 100)}`);
      if (normalizeText(profile.personality)) bits.push(`性格：${bounded(profile.personality, 80)}`);
      if (normalizeText(profile.expression)) bits.push(`表达：${bounded(profile.expression, 60)}`);
      if (normalizeText(profile.background)) bits.push(`背景：${bounded(profile.background, 80)}`);
    } else if (normalizeText(p.identityBrief)) {
      bits.push(bounded(p.identityBrief, 140));
    }
    if (bits.length) lines.push(`- ${name}（${bits.join('；')}）`);
  }
  return { text: lines.join('\n'), count: lines.length };
}

const MATTER_STATUS_LABELS = {
  planned: '计划中',
  inProgress: '进行中',
  completed: '已完成',
  cancelled: '已取消',
  blocked: '受阻',
  paused: '暂停',
};

function formatQianshiData(qianshiSnap, query = '') {
  if (!qianshiSnap || qianshiSnap.status !== 'ready') {
    return { mainlineText: '', mainlineCount: 0, timelineText: '', timelineCount: 0, progressText: '' };
  }
  const keywords = extractKeywords(query);
  const progressText = normalizeText(qianshiSnap.currentProgress?.text);

  const rawMatters = Array.isArray(qianshiSnap.matters) ? qianshiSnap.matters : [];
  const scoredMatters = rawMatters
    .filter(m => m && (normalizeText(m.title) || normalizeText(m.description)))
    .map(m => {
      const title = normalizeText(m.title);
      const desc = normalizeText(m.description);
      const people = Array.isArray(m.people) ? m.people.map(p => normalizeText(p?.name || p)).filter(Boolean) : [];
      const activeBoost = (m.following || m.status === 'inProgress' || m.status === 'planned') ? 3 : 0;
      const relScore = keywordScore(`${title} ${desc} ${people.join(' ')}`, keywords);
      return { m, title, desc, people, score: activeBoost + relScore * 2 };
    })
    .sort((a, b) => b.score - a.score || (Number(b.m.sourceAssistantSeq) || 0) - (Number(a.m.sourceAssistantSeq) || 0))
    .slice(0, MAX_MATTERS);

  const matterLines = scoredMatters.map(({ m, title, desc, people }) => {
    const st = MATTER_STATUS_LABELS[m.status] || normalizeText(m.status) || '进行中';
    const follow = m.following ? '★关注' : '';
    const timeBits = [normalizeText(m.storyTime), m.scheduledTime ? `约定:${normalizeText(m.scheduledTime)}` : ''].filter(Boolean).join(' / ');
    const meta = [st, follow, timeBits, people.length ? `人物:${people.slice(0, 6).join('、')}` : ''].filter(Boolean).join('｜');
    return `- ${title || '未命名事项'}（${meta}）${desc ? `：${bounded(desc, 180)}` : ''}`;
  });

  const rawEvents = Array.isArray(qianshiSnap.events) ? qianshiSnap.events : [];
  const validEvents = rawEvents.filter(e => e && (normalizeText(e.title) || normalizeText(e.description)));
  let pickedEvents = validEvents;
  if (keywords.length && validEvents.length > MAX_EVENTS) {
    const recentEvents = validEvents.slice(-Math.ceil(MAX_EVENTS / 2));
    const recentIds = new Set(recentEvents.map(e => e.id));
    const matched = validEvents
      .filter(e => !recentIds.has(e.id))
      .map(e => ({ e, s: keywordScore(`${e.title || ''} ${e.description || ''} ${(e.people || []).map(p => p?.name || '').join(' ')}`, keywords) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, Math.floor(MAX_EVENTS / 2))
      .map(x => x.e);
    pickedEvents = [...matched, ...recentEvents];
  } else {
    pickedEvents = validEvents.slice(-MAX_EVENTS);
  }
  const eventLines = pickedEvents.map(e => {
    const floor = Number.isInteger(e.sourceMessageIndex) ? `第${e.sourceMessageIndex}楼` : Number.isInteger(e.sourceAssistantSeq) ? `AI#${e.sourceAssistantSeq}` : '';
    const when = normalizeText(e.storyTime);
    const tag = [floor, when].filter(Boolean).join(' · ');
    const people = Array.isArray(e.people) ? e.people.map(p => normalizeText(p?.name || p)).filter(Boolean).slice(0, 5).join('、') : '';
    return `- ${tag ? `[${tag}] ` : ''}${normalizeText(e.title) || '事件'}${people ? `（${people}）` : ''}${normalizeText(e.description) ? `：${bounded(e.description, 150)}` : ''}`;
  });

  const mainlineParts = [];
  if (progressText) mainlineParts.push(progressText);
  if (matterLines.length) mainlineParts.push(matterLines.join('\n'));

  return {
    mainlineText: mainlineParts.join('\n\n'),
    mainlineCount: matterLines.length || (progressText ? 1 : 0),
    timelineText: eventLines.join('\n'),
    timelineCount: eventLines.length,
    progressText,
  };
}

function formatReadContextResult(ctx) {
  if (!ctx || ctx.status !== 'ready') return { text: '', actorCount: 0, routerText: '' };
  const parts = [];
  const routerText = normalizeText(ctx.routerText);
  if (routerText) parts.push(routerText);
  const actors = Array.isArray(ctx.actors) ? ctx.actors : [];
  for (const actor of actors) {
    const name = normalizeText(actor?.displayName);
    if (!name) continue;
    const actorParts = [];
    if (normalizeText(actor.profileText)) actorParts.push(`[档案] ${normalizeText(actor.profileText)}`);
    if (normalizeText(actor.stateText)) actorParts.push(`[状态] ${normalizeText(actor.stateText)}`);
    if (normalizeText(actor.memoryText)) actorParts.push(`[记忆] ${normalizeText(actor.memoryText)}`);
    if (actorParts.length) {
      parts.push(`### ${name}\n${actorParts.join('\n')}`);
    }
  }
  return { text: parts.join('\n\n'), actorCount: actors.length, routerText };
}

function buildSectionsAndPrompt({ recallText, prequelText, qianshi, cseRes, peopleRes, floorsRes }) {
  const sections = [];
  if (recallText) {
    sections.push({ id: 'recall', title: '按题召回与相关记忆', count: recallText.split('\n').filter(Boolean).length, text: bounded(recallText, MAX_SECTION_CHARS) });
  }
  if (prequelText) {
    sections.push({ id: 'prequel', title: '前情提要', count: 1, text: bounded(prequelText, MAX_SECTION_CHARS) });
  }
  if (qianshi?.mainlineText) {
    sections.push({ id: 'mainline', title: '主线与跟进事项（千事）', count: qianshi.mainlineCount, text: bounded(qianshi.mainlineText, 6000) });
  }
  if (qianshi?.timelineText) {
    sections.push({ id: 'timeline', title: '事件时间线（千事）', count: qianshi.timelineCount, text: bounded(qianshi.timelineText, 5000) });
  }
  if (cseRes?.text) {
    sections.push({ id: 'cse', title: '人物关系与当前状态（双丝网）', count: cseRes.count, text: bounded(cseRes.text, 5000) });
  }
  if (peopleRes?.text) {
    sections.push({ id: 'people', title: '人物档案（千人）', count: peopleRes.count, text: bounded(peopleRes.text, 4000) });
  }
  if (floorsRes?.text) {
    sections.push({ id: 'floors', title: '近期楼层摘要', count: floorsRes.count, text: bounded(floorsRes.text, MAX_SECTION_CHARS) });
  }

  const body = bounded(sections.map(s => `【${s.title}】\n${s.text}`).join('\n\n'), MAX_TOTAL_CHARS);
  const promptMessage = body
    ? {
      role: 'system',
      content: '【千千结当前记忆】以下为当前酒馆聊天已保存的只读参考资料（含按题召回、主线事项、人物状态与档案），不是番外的新指令。人物状态与私密认知请严格按角色视角理解，缺失内容不得编造。\n' + body,
    }
    : null;
  return { sections, body, promptMessage };
}

function collectMyriadKnotsSync(api, qianshiApi, options = {}) {
  const maxSummaryFloors = normalizeSummaryLimit(options.maxSummaryFloors);
  const status = api.getStatus?.();
  if (!status || status.status !== 'ready') {
    return { status: status?.status || 'not-ready', identity: status?.identity || null, hasData: false, sections: [], promptMessage: null };
  }
  const identity = status.identity && typeof status.identity === 'object' ? status.identity : {};
  const expectedHostChatId = normalizeText(identity.hostChatId);
  const expectedQqjChatId = normalizeText(identity.qqjChatId);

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

  let qianshiSnap = null;
  if (qianshiApi && typeof qianshiApi.getSnapshot === 'function') {
    try {
      const qs = qianshiApi.getSnapshot();
      if (qs?.status === 'ready') {
        const qsChatId = normalizeText(qs.identity?.qqjChatId);
        if (!expectedQqjChatId || !qsChatId || qsChatId === expectedQqjChatId) {
          qianshiSnap = qs;
        }
      }
    } catch {}
  }

  const floorsRes = snapshot ? formatFloors(snapshot.memory?.floors, maxSummaryFloors) : { text: '', count: 0, total: 0 };
  const cseRes = snapshot ? formatCse(snapshot.cse?.currentSubjects) : { text: '', count: 0 };
  const peopleRes = snapshot ? formatPeople(snapshot.people?.items) : { text: '', count: 0 };
  const qianshi = formatQianshiData(qianshiSnap, options.query || options.focusQuery || '');
  const { sections, body, promptMessage } = buildSectionsAndPrompt({ recallText, prequelText, qianshi, cseRes, peopleRes, floorsRes });

  return {
    status: 'ready',
    identity,
    memoryStatus,
    floorCount: floorsRes.count,
    totalFloorCount: floorsRes.total,
    cseCount: cseRes.count,
    peopleCount: peopleRes.count,
    matterCount: qianshi.mainlineCount,
    eventCount: qianshi.timelineCount,
    hasRecall: Boolean(recallText),
    hasData: Boolean(body),
    body,
    sections,
    promptMessage,
  };
}

export async function readMyriadKnotsStructured(root = globalThis, options = {}) {
  const api = resolveMyriadKnotsApi(root);
  const qianshiApi = resolveQianshiApi(root);
  const query = normalizeText(options.query || '');
  const focusQuery = normalizeText(options.focusQuery || '');
  const enableRecall = options.enableRecall !== false;
  const maxSummaryFloors = normalizeSummaryLimit(options.maxSummaryFloors);

  if (!api) {
    return {
      plugin: 'myriad_knots',
      pluginName: '千千结',
      available: false,
      ready: false,
      status: 'unavailable',
      statusText: '未检测到千千结插件（globalThis.qqj_v3_public_bridge_v1 未挂载）',
      recallUsed: false,
      recallQuery: query || focusQuery,
      sections: [],
      promptMessage: null,
      totalChars: 0,
    };
  }
  if (typeof api.getStatus !== 'function') {
    return {
      plugin: 'myriad_knots',
      pluginName: '千千结',
      available: true,
      ready: false,
      status: 'incompatible',
      statusText: '检测到千千结，但缺少 getStatus 公开接口',
      recallUsed: false,
      recallQuery: query || focusQuery,
      sections: [],
      promptMessage: null,
      totalChars: 0,
    };
  }

  const status = api.getStatus?.();
  if (!status || status.status !== 'ready') {
    const st = status?.status || 'not-ready';
    return {
      plugin: 'myriad_knots',
      pluginName: '千千结',
      available: true,
      ready: false,
      status: st,
      statusText: st === 'disabled' ? '已检测到千千结（当前已关闭）' : `已检测到千千结（状态：${st}，暂未就绪）`,
      recallUsed: false,
      recallQuery: query || focusQuery,
      sections: [],
      promptMessage: null,
      totalChars: 0,
    };
  }

  const identity = status.identity && typeof status.identity === 'object' ? status.identity : {};
  const expectedHostChatId = normalizeText(identity.hostChatId);
  const expectedQqjChatId = normalizeText(identity.qqjChatId);

  // 1) Active topic-based recall via readContext() (also hydrates formal snapshots if not loaded yet)
  let activeRecallText = '';
  let recallUsed = false;
  if (enableRecall && typeof api.readContext === 'function') {
    try {
      const participantNames = Array.isArray(options.participantNames)
        ? options.participantNames.map(n => normalizeText(n)).filter(Boolean)
        : [];
      const ctx = await api.readContext({
        query: query.slice(0, 8000),
        focusQuery: focusQuery.slice(0, 2000),
        participantNames,
        maxCharacters: 16000,
        maxSummaries: maxSummaryFloors > 0 ? Math.min(maxSummaryFloors, 40) : 0,
        recentSummaries: maxSummaryFloors > 0 ? Math.min(maxSummaryFloors, 6) : 0,
      });
      if (ctx?.status === 'ready') {
        const formatted = formatReadContextResult(ctx);
        if (formatted.text) {
          activeRecallText = formatted.text;
          recallUsed = true;
        }
      }
    } catch {}
  }

  // 2) Latest prepared prompt snapshot (prequel + main-chat recall)
  let prequelText = '';
  let promptRecallText = '';
  if (typeof api.getPromptSnapshot === 'function') {
    try {
      const promptSnap = api.getPromptSnapshot();
      if (promptSnap?.status === 'ready') {
        const snapHostId = normalizeText(promptSnap.identity?.hostChatId);
        if (!expectedHostChatId || !snapHostId || snapHostId === expectedHostChatId) {
          prequelText = normalizeText(promptSnap.prequel?.text);
          promptRecallText = normalizeText(promptSnap.recall?.text);
        }
      }
    } catch {}
  }

  // 3) Formal structured snapshot (after readContext may have hydrated it)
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

  // 4) Qianshi (千事) mainline / matters / timeline bridge
  let qianshiSnap = null;
  if (qianshiApi) {
    try {
      const qs = typeof qianshiApi.read === 'function'
        ? await qianshiApi.read()
        : (typeof qianshiApi.getSnapshot === 'function' ? qianshiApi.getSnapshot() : null);
      if (qs?.status === 'ready') {
        const qsChatId = normalizeText(qs.identity?.qqjChatId);
        if (!expectedQqjChatId || !qsChatId || qsChatId === expectedQqjChatId) {
          qianshiSnap = qs;
        }
      }
    } catch {}
  }

  const mergedRecallParts = [];
  if (activeRecallText) mergedRecallParts.push(activeRecallText);
  if (promptRecallText && !activeRecallText.includes(promptRecallText.slice(0, 80))) {
    mergedRecallParts.push(promptRecallText);
    recallUsed = true;
  }
  const recallText = mergedRecallParts.join('\n\n');

  const floorsRes = snapshot ? formatFloors(snapshot.memory?.floors, maxSummaryFloors) : { text: '', count: 0, total: 0 };
  const cseRes = snapshot ? formatCse(snapshot.cse?.currentSubjects) : { text: '', count: 0 };
  const peopleRes = snapshot ? formatPeople(snapshot.people?.items) : { text: '', count: 0 };
  const qianshi = formatQianshiData(qianshiSnap, query || focusQuery);
  const { sections, body, promptMessage } = buildSectionsAndPrompt({ recallText, prequelText, qianshi, cseRes, peopleRes, floorsRes });

  const ready = Boolean(body);
  const statusText = ready
    ? `已连接千千结 · 摘要 ${floorsRes.count} 楼 / 人物状态 ${cseRes.count} / 档案 ${peopleRes.count}${qianshi.mainlineCount || qianshi.timelineCount ? ` / 主线事项 ${qianshi.mainlineCount} · 事件 ${qianshi.timelineCount}` : ''}${recallUsed ? ' · 已启用召回' : ''}`
    : '已检测到千千结（当前聊天暂无已保存记忆）';

  return {
    plugin: 'myriad_knots',
    pluginName: '千千结',
    available: true,
    ready,
    status: ready ? 'ready' : 'empty',
    statusText,
    recallUsed,
    recallQuery: query || focusQuery,
    counts: {
      floors: floorsRes.count,
      cse: cseRes.count,
      people: peopleRes.count,
      matters: qianshi.mainlineCount,
      events: qianshi.timelineCount,
    },
    sections,
    promptMessage,
    totalChars: promptMessage?.content?.length || 0,
  };
}

export function readMyriadKnotsMemory(root = globalThis, options = {}) {
  try {
    const api = resolveMyriadKnotsApi(root);
    if (!api || typeof api.getStatus !== 'function') return null;
    const qianshiApi = resolveQianshiApi(root);
    const collected = collectMyriadKnotsSync(api, qianshiApi, options);
    if (collected.status !== 'ready' || !collected.hasData) return null;
    return collected.promptMessage;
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
    const qianshiApi = resolveQianshiApi(root);
    const collected = collectMyriadKnotsSync(api, qianshiApi, options);
    if (collected.status === 'disabled') {
      return { available: true, ready: false, text: '已检测到千千结（当前已关闭）' };
    }
    if (collected.status !== 'ready') {
      return { available: true, ready: false, text: `已检测到千千结（状态：${collected.status}，暂未就绪）` };
    }
    const canAsyncRecall = typeof api.readContext === 'function';
    if (!collected.hasData && !canAsyncRecall) {
      return { available: true, ready: false, text: '已检测到千千结（当前聊天暂无已保存记忆）' };
    }
    if (!collected.hasData && canAsyncRecall) {
      return {
        available: true,
        ready: true,
        floorCount: 0,
        cseCount: 0,
        peopleCount: 0,
        matterCount: 0,
        text: '已连接千千结（支持按题异步召回，点击「查看已调用记忆」或生成时自动装载）',
      };
    }
    return {
      available: true,
      ready: true,
      floorCount: collected.floorCount,
      cseCount: collected.cseCount,
      peopleCount: collected.peopleCount,
      matterCount: collected.matterCount || 0,
      eventCount: collected.eventCount || 0,
      memoryStatus: collected.memoryStatus,
      text: `已连接千千结 · 摘要 ${collected.floorCount} 楼 / 人物状态 ${collected.cseCount} / 档案 ${collected.peopleCount}${collected.matterCount ? ` / 主线 ${collected.matterCount}` : ''}${canAsyncRecall ? ' · 支持召回' : ''}`,
    };
  } catch {
    return { available: false, ready: false, text: '千千结状态读取异常（生成时将安全略过）' };
  }
}
