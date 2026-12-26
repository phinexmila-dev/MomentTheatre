export const isPlaceholderTitle = title => /^(?:你的标题|标题|实际标题|在此填写标题|未命名番外)$/.test(String(title || '').trim());
const visibleTitleText = text => text.replace(/<(think|thinking|cot|chain_of_thought|thought|antthinking)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<!--[\s\S]*?(?:-->|$)/gi, value => value.replace(/[^\r\n]/g, ' '));
export function extractTitle(raw, mode = 'prose') {
  const text = String(raw || '');
  if (mode === 'html') return { title: text.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1]?.trim().slice(0, 80) || '', content: text };
  if (mode === 'phone') return { title: '', content: text };
  const visible = visibleTitleText(text);
  const titles = [...visible.matchAll(/<shunxi-title>\s*([^<]*?)\s*<\/shunxi-title>\s*/gi)];
  const validTitles = titles.filter(item => item[1].trim() && !isPlaceholderTitle(item[1]));
  const match = validTitles.at(-1) || titles.at(-1);
  if (match || titles.length) {
    const rawMatches = [...text.matchAll(/<shunxi-title>\s*([^<]*?)\s*<\/shunxi-title>\s*/gi)];
    const lastRawMatch = rawMatches.at(-1);
    if (lastRawMatch && (lastRawMatch.index ?? 0) > 0) {
      const afterTitle = text.slice((lastRawMatch.index ?? 0) + lastRawMatch[0].length);
      if (afterTitle.trim().length >= 50) {
        return {
          title: match?.[1].trim().slice(0, 80) || '',
          content: afterTitle.replace(/<shunxi-title>[^<]*?<\/shunxi-title>\s*/gi, ''),
        };
      }
    }
    return { title: match?.[1].trim().slice(0, 80) || '', content: text.replace(/<shunxi-title>[^<]*?<\/shunxi-title>\s*/gi, '') };
  }
  // Do not display a half-received title tag during streaming.
  if (/^\s*<shunxi-title>/i.test(text) || /^\s*<shunxi(?:-title)?$/i.test(text)) return { title: '', content: '' };
  const heading = visible.match(/^\s*#\s+([^\n]+)\n+/);
  return heading ? { title: heading[1].trim().slice(0, 80), content: text.slice(heading[0].length) } : { title: '', content: text };
}
export function deriveLocalTitle(content = '', prompt = '', customThinkTags = '') {
  const extracted = extractTitle(content, 'prose').title;
  if (extracted && !isPlaceholderTitle(extracted)) return extracted;
  const extraTags = String(customThinkTags || '')
    .split(/[,，;；\n|]+/)
    .map(s => s.trim().replace(/^<\/?\s*|\s*\/?>$/g, '').trim())
    .filter(s => s && /^[\p{L}\p{N}_:-]{1,60}$/u.test(s))
    .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const allTags = [...new Set([...extraTags, 'think', 'thinking', 'cot', 'chain_of_thought', 'thought', 'antthinking'])].join('|');
  const thinkRe = new RegExp(`<(${allTags})(?:\\s[^>]*)?>[\\s\\S]*?(?:<\\/\\1\\s*>|$)|<!--([\\s\\S]*?)(?:-->|$)`, 'giu');
  const clean = String(content || '')
    .replace(thinkRe, '')
    .replace(/<shunxi-title>[\s\S]*?(?:<\/shunxi-title>|$)/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s*(?:#+\s*|[-*•]\s*)/gm, '')
    .trim();
  const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const clause = line.split(/[。！？!?；;…]/)[0]?.replace(/^[“"「『（(]+|[”"」』）)，、：:]+$/g, '').trim() || '';
    if (clause.length >= 2 && !isPlaceholderTitle(clause)) {
      return clause.slice(0, 18);
    }
  }
  const promptClean = String(prompt || '').trim().split(/\r?\n/)[0]?.replace(/^[#\-*•\s]+/, '').trim() || '';
  if (promptClean.length >= 2) return promptClean.slice(0, 18);
  return '番外 · ' + new Date().toLocaleDateString('zh-CN');
}

export async function generateTitle({ settings, content, prompt }) {
  return deriveLocalTitle(content, prompt, settings?.thinkTags || '');
}

export function recoverStoryTitle(story) {
  if (story.mode === 'phone' && !story.chapters?.some(ch => ch.mode === 'prose') || !isPlaceholderTitle(story.title)) return story;
  const chapter = story.chapters?.find(ch => (ch.mode || story.mode) === 'prose');
  const recovered = chapter && extractTitle(chapter.sourceContent || chapter.content).title;
  if (recovered) story.title = recovered;
  return story;
}
