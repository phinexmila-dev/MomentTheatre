// Deterministic BM25 recall helper for older memory entries outside the direct recent window.
// Chinese Han runs are tokenized into overlapping bigrams so unspaced Chinese queries match accurately.

const HAN_RUN = /[\p{Script=Han}]+/gu;
const LATIN_NUMBER_WORD = /[\p{Script=Latin}\p{N}_]+/gu;

export function tokenizeForRecall(value) {
  const normalized = String(value ?? '').normalize('NFKC').toLocaleLowerCase('zh-CN');
  const tokens = [];
  for (const run of normalized.match(HAN_RUN) ?? []) {
    const chars = Array.from(run);
    if (chars.length === 1) {
      tokens.push(chars[0]);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i++) {
      tokens.push(chars[i] + chars[i + 1]);
    }
  }
  for (const word of normalized.match(LATIN_NUMBER_WORD) ?? []) {
    if (word.length >= 1) tokens.push(word);
  }
  return tokens;
}

/**
 * Splits ordered entries into [olderPool, recentWindow].
 * Only `recentWindow` is injected verbatim; `olderPool` is exclusively used for recall
 * so recalled memories never duplicate the direct window.
 */
export function splitRecentAndOlder(items, recentLimit) {
  const list = Array.isArray(items) ? items : [];
  if (recentLimit === null || recentLimit === undefined || recentLimit === '') {
    return { older: [], recent: list };
  }
  const n = Number(recentLimit);
  if (!Number.isFinite(n)) return { older: [], recent: list };
  const limit = Math.max(0, Math.floor(n));
  if (limit === 0) return { older: list, recent: [] };
  if (list.length <= limit) return { older: [], recent: list };
  return {
    older: list.slice(0, list.length - limit),
    recent: list.slice(list.length - limit),
  };
}

/**
 * Ranks `olderItems` using BM25 against `query` + higher-weight `focusQuery`,
 * returning up to `limit` matched entries sorted back into chronological order.
 */
export function bm25RecallOlder(olderItems, { query = '', focusQuery = '', limit = 12, getText = item => String(item ?? '') } = {}) {
  const pool = Array.isArray(olderItems) ? olderItems : [];
  const cap = Math.max(0, Math.floor(Number(limit) || 0));
  if (!pool.length || cap <= 0) return [];

  const branches = [];
  const qTokens = [...new Set(tokenizeForRecall(query))];
  const fTokens = [...new Set(tokenizeForRecall(focusQuery))];
  if (fTokens.length) branches.push({ terms: fTokens, weight: 2.0 });
  if (qTokens.length) branches.push({ terms: qTokens, weight: 1.0 });
  if (!branches.length) return [];

  const docs = pool.map((item, idx) => {
    const tokens = tokenizeForRecall(getText(item));
    const tf = new Map();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
    return { item, idx, len: tokens.length || 1, tf };
  });

  const N = docs.length;
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / N || 1;
  const k1 = 1.2;
  const b = 0.75;

  const allTerms = new Set(branches.flatMap(br => br.terms));
  const idf = new Map();
  for (const term of allTerms) {
    let df = 0;
    for (const d of docs) if (d.tf.has(term)) df++;
    if (df > 0) idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
  }

  const scored = [];
  for (const doc of docs) {
    let totalScore = 0;
    let matchedTerms = 0;
    for (const br of branches) {
      let branchScore = 0;
      for (const term of br.terms) {
        const tf = doc.tf.get(term) || 0;
        if (!tf) continue;
        const termIdf = idf.get(term) || 0;
        const denom = tf + k1 * (1 - b + b * (doc.len / avgLen));
        branchScore += termIdf * ((tf * (k1 + 1)) / denom);
        matchedTerms++;
      }
      totalScore += branchScore * br.weight;
    }
    if (totalScore > 0 && matchedTerms > 0) {
      scored.push({ item: doc.item, idx: doc.idx, score: totalScore });
    }
  }

  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score || b.idx - a.idx);
  return scored
    .slice(0, cap)
    .sort((a, b) => a.idx - b.idx)
    .map(entry => ({ ...entry, item: entry.item }));
}
