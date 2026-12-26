// Built-in Auto-Retry / Auto-Regen Engine (请求失败/断流/空回复/过短自动重roll 13.0)
// Supports both MomentTheatre internal side-story API calls and optional SillyTavern main chat auto-regen.

const SKIP_TAGS = [
  /<UpdateVariable>/i,
];

const MAX_LOG_ENTRIES = 500;
const debugLog = [];

export const AUTO_RETRY_DEFAULTS = Object.freeze({
  autoRetryEnabled: true,
  autoRetryMaxCount: 3,
  autoRetryMinLength: 50,
  autoRetryDelay: 600,
  autoRetryTimeout: 0,
  autoRetryTailEnabled: false,
  autoRetryTailPattern: '',
  autoRetryMainChat: false,
});

const runtimeState = {
  regenCount: 0,
  maxRegenCount: 3,
  gotToken: false,
  isRetrying: false,
  isDryRun: false,
  forceStopFlag: false,
  apiTailActive: false,
  isSwipeGeneration: false,
  lastRequestText: '',
  lastRequestSource: '',
  currentGenerationType: '',
  lastMessageType: '',
  totalRetriesTriggered: 0,
  totalSuccessAfterRetry: 0,
};

export function logAutoRetry(type, message, data = null) {
  const timestamp = new Date().toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
  const entry = { timestamp, type, message, data };
  debugLog.push(entry);
  if (debugLog.length > MAX_LOG_ENTRIES) {
    debugLog.splice(0, debugLog.length - MAX_LOG_ENTRIES);
  }
}

export function getAutoRetryLogs() {
  return debugLog;
}

export function clearAutoRetryLogs() {
  debugLog.length = 0;
  logAutoRetry('INFO', '日志已清空');
}

export function getAutoRetryRuntimeState(settings = {}) {
  const cfg = normalizeAutoRetryConfig(settings);
  return {
    ...runtimeState,
    isEnabled: cfg.enabled,
    maxRegenCount: cfg.maxRegenCount,
    minTokenLength: cfg.minTokenLength,
    retryDelay: cfg.retryDelay,
    requestTimeout: cfg.requestTimeout,
    inputTailEnabled: cfg.inputTailEnabled,
    inputTailPattern: cfg.inputTailPattern,
    mainChatEnabled: cfg.mainChatEnabled,
  };
}

export function normalizeAutoRetryConfig(settings = {}) {
  const s = settings || {};
  const enabled = s.autoRetryEnabled !== false;
  const maxRegenCount = Number.isFinite(Number(s.autoRetryMaxCount))
    ? Math.max(1, Math.min(20, Math.floor(Number(s.autoRetryMaxCount))))
    : AUTO_RETRY_DEFAULTS.autoRetryMaxCount;
  const minTokenLength = Number.isFinite(Number(s.autoRetryMinLength))
    ? Math.max(0, Math.min(50000, Math.floor(Number(s.autoRetryMinLength))))
    : AUTO_RETRY_DEFAULTS.autoRetryMinLength;
  const retryDelay = Number.isFinite(Number(s.autoRetryDelay))
    ? Math.max(0, Math.min(60000, Math.floor(Number(s.autoRetryDelay))))
    : AUTO_RETRY_DEFAULTS.autoRetryDelay;
  const requestTimeout = Number.isFinite(Number(s.autoRetryTimeout))
    ? Math.max(0, Math.min(1800000, Math.floor(Number(s.autoRetryTimeout))))
    : AUTO_RETRY_DEFAULTS.autoRetryTimeout;
  const inputTailEnabled = s.autoRetryTailEnabled === true;
  const inputTailPattern = typeof s.autoRetryTailPattern === 'string' ? s.autoRetryTailPattern.trim().slice(0, 5000) : '';
  const mainChatEnabled = s.autoRetryMainChat === true;
  return {
    enabled,
    maxRegenCount,
    minTokenLength,
    retryDelay,
    requestTimeout,
    inputTailEnabled,
    inputTailPattern,
    mainChatEnabled,
  };
}

export function promptPartToText(part) {
  if (part === null || part === undefined) return '';
  if (typeof part === 'string') return part;
  if (Array.isArray(part)) {
    return part.map(item => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      if (item.type === 'text') return item.text || '';
      if (item.type === 'image_url') return '[image]';
      if (item.type === 'video_url') return '[video]';
      if (typeof item === 'object' && 'content' in item) {
        const role = item.role ? `[${item.role}] ` : '';
        return role + promptPartToText(item.content);
      }
      return '';
    }).join('\n');
  }
  if (typeof part === 'object') {
    if ('content' in part) return promptPartToText(part.content);
    try { return JSON.stringify(part); } catch { return ''; }
  }
  return String(part);
}

export function normalizeLooseTailText(text) {
  return String(text ?? '').replace(/[\s\u3000]+/g, '').trim();
}

export function checkTailPatternMatch(requestText, { inputTailEnabled = false, inputTailPattern = '' } = {}) {
  if (!inputTailEnabled || !inputTailPattern) return true;
  const normalizedPattern = normalizeLooseTailText(inputTailPattern);
  if (!normalizedPattern) return true;
  const normalizedRequest = normalizeLooseTailText(requestText);
  return normalizedRequest.endsWith(normalizedPattern);
}

export function captureAutoRetryRequest(messagesOrText, source = 'MomentTheatre', settings = {}) {
  const text = typeof messagesOrText === 'string'
    ? messagesOrText
    : Array.isArray(messagesOrText)
      ? messagesOrText.map(m => `${m?.role ? `[${m.role}] ` : ''}${promptPartToText(m?.content)}`).join('\n')
      : promptPartToText(messagesOrText);
  runtimeState.lastRequestText = text;
  runtimeState.lastRequestSource = source;
  const cfg = normalizeAutoRetryConfig(settings);
  const matched = checkTailPatternMatch(text, cfg);
  runtimeState.apiTailActive = matched;
  logAutoRetry('REQUEST', `捕获 API 请求内容 (${source})`, {
    length: text.length,
    tailMatched: matched,
    tail: text.slice(-180),
  });
  return { text, matched };
}

export function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('已停止', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, Number(ms) || 0));
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason || new DOMException('已停止', 'AbortError'));
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function isNonRetryableError(error) {
  if (!error) return false;
  if (error.name === 'AbortError' && !error.isAutoRetryTimeout) return true;
  const msg = String(error.message || error);
  if (/请先在独立 API|缺少 ChatCompletionService|基础版跟随模式目前支持|所选角色已变化|读取期间角色已切换|没有打开角色聊天|API 地址只支持|401\b|invalid[_\s-]?api[_\s-]?key|unauthorized/i.test(msg)) {
    return true;
  }
  return false;
}

export function evaluateReplyForRetry(rawReply, { minLength = 0, checkMinLength = true, stripFn = null } = {}) {
  const text = String(rawReply ?? '').trim();
  if (!text || /^<none>$/i.test(text)) {
    return { ok: false, reason: '未收到回复（空内容）', code: 'EMPTY_RESPONSE', length: 0 };
  }
  if (SKIP_TAGS.some(re => re.test(text))) {
    return { ok: true, reason: '', length: text.length, skippedByTag: true };
  }
  const visible = typeof stripFn === 'function' ? String(stripFn(text) ?? '').trim() : text;
  const checkTarget = visible || text;
  if (checkMinLength && minLength > 0 && checkTarget.length < minLength) {
    return {
      ok: false,
      reason: `回复过短 (${checkTarget.length}/${minLength} 字符)`,
      code: 'SHORT_RESPONSE',
      length: checkTarget.length,
    };
  }
  return { ok: true, reason: '', length: checkTarget.length };
}

export function forceStopAutoRetry() {
  runtimeState.forceStopFlag = true;
  runtimeState.isRetrying = false;
  runtimeState.regenCount = 0;
  runtimeState.gotToken = true;
  logAutoRetry('ACTION', '执行强制停止自动重roll');
  setTimeout(() => {
    runtimeState.forceStopFlag = false;
  }, 800);
}

/**
 * Executes an async API request with automatic retry on:
 * 1) Empty response (`EMPTY_RESPONSE` / `<none>`)
 * 2) Reply shorter than `minTokenLength` (when `checkMinLength` is true)
 * 3) Stream cut-off / network / 502 / 503 / 504 / 429 / upstream errors
 * 4) Optional request timeout (`requestTimeout > 0`; default 0 so FC requests are never interrupted unless user sets one)
 */
export async function executeWithAutoRetry({
  stage = '番外生成',
  messages = [],
  settings = {},
  signal = null,
  checkMinLength = true,
  stripFn = null,
  onStatus = null,
  runAttempt,
}) {
  const cfg = normalizeAutoRetryConfig(settings);
  runtimeState.maxRegenCount = cfg.maxRegenCount;
  runtimeState.currentGenerationType = stage;
  runtimeState.isSwipeGeneration = false;
  runtimeState.forceStopFlag = false;

  const { matched: tailMatched } = captureAutoRetryRequest(messages, `瞬息:${stage}`, settings);
  const effectiveEnabled = cfg.enabled && tailMatched;
  const maxRetries = effectiveEnabled ? cfg.maxRegenCount : 0;

  let attempt = 0;
  for (;;) {
    signal?.throwIfAborted();
    if (runtimeState.forceStopFlag) {
      throw new DOMException('已停止', 'AbortError');
    }

    runtimeState.gotToken = false;
    const attemptController = new AbortController();
    let timedOut = false;
    let timeoutTimer = null;

    const onOuterAbort = () => {
      attemptController.abort(signal?.reason || new DOMException('已停止', 'AbortError'));
    };
    if (signal) {
      if (signal.aborted) onOuterAbort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }

    if (effectiveEnabled && cfg.requestTimeout > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        const err = Object.assign(new Error(`生成超时 (${Math.round(cfg.requestTimeout / 1000)}秒)`), {
          code: 'REQUEST_TIMEOUT',
          isAutoRetryTimeout: true,
        });
        attemptController.abort(err);
      }, cfg.requestTimeout);
      logAutoRetry('STATE', `启动超时计时器 (${cfg.requestTimeout}ms)`, { stage, attempt });
    }

    const markToken = () => {
      if (!runtimeState.gotToken) {
        runtimeState.gotToken = true;
        logAutoRetry('EVENT', `首次收到流式数据 (${stage})`, { attempt });
      }
    };

    try {
      logAutoRetry('EVENT', `GENERATION_STARTED (${stage})`, {
        attempt: attempt + 1,
        maxRetries,
        autoRetryEnabled: effectiveEnabled,
      });
      const rawReply = await runAttempt({
        signal: attemptController.signal,
        attempt,
        markToken,
      });
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
      signal?.throwIfAborted();

      const check = evaluateReplyForRetry(rawReply, {
        minLength: effectiveEnabled ? cfg.minTokenLength : 0,
        checkMinLength,
        stripFn,
      });

      if (!check.ok) {
        const err = Object.assign(new Error(check.reason), {
          code: check.code,
          partialReply: rawReply,
        });
        throw err;
      }

      if (attempt > 0) {
        runtimeState.totalSuccessAfterRetry++;
        logAutoRetry('STATE', `重roll第 ${attempt} 次后成功收到有效回复 (${check.length} 字符)`, { stage });
      } else {
        logAutoRetry('INFO', `回复正常 (${check.length} 字符)，重置重试计数`, { stage });
      }
      runtimeState.regenCount = 0;
      runtimeState.isRetrying = false;
      return rawReply;
    } catch (error) {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);

      if (signal?.aborted || runtimeState.forceStopFlag) {
        runtimeState.isRetrying = false;
        runtimeState.regenCount = 0;
        logAutoRetry('EVENT', 'GENERATION_STOPPED (用户手动停止)', { stage });
        throw new DOMException('已停止', 'AbortError');
      }

      const actualError = timedOut
        ? Object.assign(new Error(`生成超时 (${Math.round(cfg.requestTimeout / 1000)}秒)`), { code: 'REQUEST_TIMEOUT', isAutoRetryTimeout: true })
        : error;

      const reason = actualError?.message || String(actualError || '请求失败');

      if (!effectiveEnabled || isNonRetryableError(actualError)) {
        runtimeState.isRetrying = false;
        logAutoRetry('ERROR', `不满足自动重roll条件，直接抛出: ${reason}`, { stage, enabled: effectiveEnabled });
        throw actualError;
      }

      if (attempt >= maxRetries) {
        runtimeState.isRetrying = false;
        runtimeState.regenCount = 0;
        logAutoRetry('WARN', `连续失败 ${maxRetries} 次，停止自动重roll: ${reason}`, { stage });
        throw Object.assign(new Error(`${reason}（已自动重roll ${maxRetries} 次仍未成功）`), {
          code: actualError?.code || 'RETRY_EXHAUSTED',
          cause: actualError,
        });
      }

      attempt++;
      runtimeState.regenCount = attempt;
      runtimeState.isRetrying = true;
      runtimeState.totalRetriesTriggered++;

      const statusMsg = `🔄 ${reason} · 正在自动重roll (${attempt}/${maxRetries})…`;
      logAutoRetry('RETRY', `开始自动重roll ${attempt}/${maxRetries}`, {
        stage,
        reason,
        delay: cfg.retryDelay,
      });
      onStatus?.(statusMsg, { attempt, maxRetries, reason });

      if (cfg.retryDelay > 0) {
        await abortableDelay(cfg.retryDelay, signal);
      }
    } finally {
      runtimeState.isRetrying = false;
    }
  }
}

/**
 * Optional SillyTavern Main-Chat Event Bridge (matching 请求失败重试 13.0 for main tavern chat when enabled)
 */
export function createMainChatAutoRetryBridge(getContext, getSettings) {
  let c;
  try { c = getContext?.(); } catch { c = null; }
  if (!c?.eventSource || !c?.eventTypes) return { dispose() {} };

  const disposers = [];
  let timeoutTimer = null;
  let retryAbort = null;
  let mainGotToken = false;
  let mainIsRetrying = false;
  let mainIsDryRun = false;
  let mainIsSwipe = false;
  let mainRegenCount = 0;

  const clearTimer = () => {
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
  };

  const cancelPending = () => {
    if (retryAbort) {
      retryAbort.abort();
      retryAbort = null;
    }
  };

  const cfg = () => normalizeAutoRetryConfig(getSettings?.() || {});
  const isActive = () => {
    const cur = cfg();
    return cur.enabled && cur.mainChatEnabled;
  };

  const notifyMain = (type, msg) => {
    try {
      if (globalThis.toastr && typeof globalThis.toastr[type] === 'function') {
        globalThis.toastr[type](msg, '瞬息 · 断流自动重发');
      }
    } catch {}
  };

  const performMainRetry = async reason => {
    const cur = cfg();
    if (!cur.enabled || !cur.mainChatEnabled || runtimeState.forceStopFlag || mainIsSwipe) return;
    if (mainRegenCount >= cur.maxRegenCount) {
      logAutoRetry('WARN', `[酒馆主聊天] 连续失败 ${cur.maxRegenCount} 次，停止重试`, reason);
      notifyMain('error', `⚠️ 连续失败 ${cur.maxRegenCount} 次，已停止重试`);
      mainRegenCount = 0;
      return;
    }
    mainRegenCount++;
    mainIsRetrying = true;
    runtimeState.regenCount = mainRegenCount;
    runtimeState.totalRetriesTriggered++;
    cancelPending();
    retryAbort = new AbortController();
    const signal = retryAbort.signal;

    logAutoRetry('RETRY', `[酒馆主聊天] 开始重试 ${mainRegenCount}/${cur.maxRegenCount}`, { reason, delay: cur.retryDelay });
    notifyMain('warning', `🔄 ${reason}，重roll ${mainRegenCount}/${cur.maxRegenCount}`);

    try {
      await abortableDelay(cur.retryDelay, signal);
      if (signal.aborted || runtimeState.forceStopFlag) return;
      const st = globalThis.SillyTavern;
      if (typeof st?.generate === 'function') {
        st.generate('regenerate');
        logAutoRetry('ACTION', '[酒馆主聊天] 调用 SillyTavern.generate("regenerate") 成功');
      } else {
        logAutoRetry('WARN', '[酒馆主聊天] 未找到 SillyTavern.generate("regenerate") 接口');
      }
    } catch (e) {
      if (e?.name !== 'AbortError') logAutoRetry('ERROR', '[酒馆主聊天] 重试异常', e?.message || String(e));
    } finally {
      mainIsRetrying = false;
    }
  };

  const on = (name, fn) => {
    if (!name) return;
    c.eventSource.on(name, fn);
    disposers.push(() => c.eventSource.removeListener(name, fn));
  };

  const et = c.eventTypes;
  on(et.GENERATE_AFTER_DATA || 'generate_after_data', (generateData, dryRun) => {
    if (!isActive() || !generateData) return;
    if (Array.isArray(generateData.prompt)) {
      captureAutoRetryRequest(generateData.prompt, `主聊天:GENERATE_AFTER_DATA${dryRun ? ':dry_run' : ''}`, getSettings?.());
    } else if (typeof generateData.prompt === 'string') {
      captureAutoRetryRequest(generateData.prompt, `主聊天:GENERATE_AFTER_DATA${dryRun ? ':dry_run' : ''}`, getSettings?.());
    }
  });

  on(et.CHAT_CHANGED, () => {
    clearTimer();
    cancelPending();
    mainRegenCount = 0;
    mainGotToken = false;
    mainIsRetrying = false;
  });

  on(et.GENERATION_STARTED, (type, _opt, dryRun) => {
    if (!isActive()) return;
    mainGotToken = false;
    mainIsDryRun = Boolean(dryRun);
    mainIsSwipe = type === 'swipe';
    mainIsRetrying = false;
    clearTimer();
    const cur = cfg();
    if (!mainIsDryRun && !mainIsSwipe && cur.requestTimeout > 0) {
      timeoutTimer = setTimeout(async () => {
        timeoutTimer = null;
        if (!isActive() || mainIsRetrying || mainIsDryRun || mainIsSwipe) return;
        if (!checkTailPatternMatch(runtimeState.lastRequestText, cur)) return;
        logAutoRetry('WARN', `[酒馆主聊天] 生成超时 ${cur.requestTimeout}ms，触发重试`);
        try { globalThis.SillyTavern?.stopGeneration?.(); } catch {}
        await performMainRetry(`生成超时 (${Math.round(cur.requestTimeout / 1000)}秒)`);
      }, cur.requestTimeout);
    }
  });

  on(et.STREAM_TOKEN_RECEIVED, () => {
    if (!isActive()) return;
    mainGotToken = true;
  });

  on(et.MESSAGE_RECEIVED, (_messageId, type) => {
    if (!isActive()) return;
    clearTimer();
    mainGotToken = true;
    if (type === 'swipe' || mainIsSwipe) {
      mainRegenCount = 0;
      return;
    }
    const cur = cfg();
    if (!checkTailPatternMatch(runtimeState.lastRequestText, cur)) {
      mainRegenCount = 0;
      return;
    }
    const latestCtx = getContext?.();
    const lastMsg = latestCtx?.chat?.at?.(-1);
    if (!lastMsg || lastMsg.is_user || lastMsg.is_system) {
      mainRegenCount = 0;
      return;
    }
    const replyText = String(lastMsg.mes || '').trim();
    if (SKIP_TAGS.some(re => re.test(replyText))) {
      mainRegenCount = 0;
      return;
    }
    if (cur.minTokenLength > 0 && replyText.length < cur.minTokenLength) {
      logAutoRetry('WARN', `[酒馆主聊天] 回复过短: ${replyText.length}/${cur.minTokenLength} 字符`);
      void performMainRetry(`回复过短 (${replyText.length}/${cur.minTokenLength})`);
      return;
    }
    mainRegenCount = 0;
  });

  on(et.GENERATION_ENDED, async () => {
    if (!isActive()) return;
    clearTimer();
    if (mainGotToken || mainIsRetrying || mainIsDryRun || mainIsSwipe || runtimeState.forceStopFlag) return;
    const cur = cfg();
    if (!checkTailPatternMatch(runtimeState.lastRequestText, cur)) return;
    await new Promise(r => setTimeout(r, 300));
    if (mainGotToken || mainIsRetrying || mainIsSwipe || runtimeState.forceStopFlag) return;
    logAutoRetry('WARN', '[酒馆主聊天] 未收到任何回复 token，触发重试');
    await performMainRetry('未收到回复');
  });

  on(et.GENERATION_STOPPED, () => {
    clearTimer();
    mainGotToken = true;
  });

  return {
    dispose() {
      clearTimer();
      cancelPending();
      disposers.forEach(fn => fn());
    },
  };
}
