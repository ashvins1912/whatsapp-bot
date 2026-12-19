export interface GoogleNewsItem {
  title: string;
  link: string;
  source: string;
  pubDate: string;
}

const GOOGLE_NEWS_ORIGIN = 'https://news.google.com';

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeGoogleNewsUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.protocol === 'https:' && parsed.hostname === 'news.google.com';
  } catch {
    return false;
  }
}

export function buildGoogleNewsRssUrl(
  query: string,
  scope: 'india' | 'world' | 'topic'
): string {
  const cleanQuery = query.trim().slice(0, 80);
  if (scope === 'world') {
    return `${GOOGLE_NEWS_ORIGIN}/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en`;
  }
  if (scope === 'india' || !cleanQuery) {
    return `${GOOGLE_NEWS_ORIGIN}/rss/headlines/section/topic/NATION?hl=en-IN&gl=IN&ceid=IN:en`;
  }
  const encoded = encodeURIComponent(cleanQuery);
  return `${GOOGLE_NEWS_ORIGIN}/rss/search?q=${encoded}&hl=en-IN&gl=IN&ceid=IN:en`;
}

export function buildGoogleNewsSearchPageUrl(
  query: string,
  scope: 'india' | 'world' | 'topic'
): string {
  const q =
    scope === 'world'
      ? 'world news'
      : scope === 'india' || !query.trim()
        ? 'India news'
        : query.trim().slice(0, 80);
  return `${GOOGLE_NEWS_ORIGIN}/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;
}

export function parseGoogleNewsRss(xml: string, maxItems = 3): GoogleNewsItem[] {
  const limit = Math.max(1, Math.min(5, maxItems));
  const items: GoogleNewsItem[] = [];
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);

  for (const match of itemMatches) {
    if (items.length >= limit) break;
    const block = match[1];
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const sourceMatch = /<source\b[^>]*>([\s\S]*?)<\/source>/i.exec(block);
    const dateMatch = /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block);

    const rawTitle = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const link = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    if (!rawTitle || !isSafeGoogleNewsUrl(link)) continue;

    let source = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : '';
    let cleanTitle = rawTitle;
    if (source && cleanTitle.endsWith(` - ${source}`)) {
      cleanTitle = cleanTitle.slice(0, -(` - ${source}`.length)).trim();
    } else if (!source && cleanTitle.includes(' - ')) {
      const idx = cleanTitle.lastIndexOf(' - ');
      if (idx > 20) {
        source = cleanTitle.slice(idx + 3).trim();
        cleanTitle = cleanTitle.slice(0, idx).trim();
      }
    }

    items.push({
      title: cleanTitle.slice(0, 180),
      link,
      source: source.slice(0, 60) || 'Google News',
      pubDate: dateMatch ? decodeXmlEntities(dateMatch[1]) : '',
    });
  }

  return items;
}

export async function fetchGoogleNews(params: {
  query: string;
  scope: 'india' | 'world' | 'topic';
  maxItems?: number;
  fetchImpl?: typeof fetch;
}): Promise<GoogleNewsItem[]> {
  const url = buildGoogleNewsRssUrl(params.query, params.scope);
  const fetchFn = params.fetchImpl || fetch;
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml',
        'User-Agent': 'RelayWA-Assistant/1.0',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    if (!xml || xml.length > 2_000_000) return [];
    return parseGoogleNewsRss(xml, params.maxItems ?? 3);
  } catch {
    return [];
  }
}

export async function fetchLatestOttNews(params: {
  query: string;
  maxItems?: number;
  fetchImpl?: typeof fetch;
}): Promise<GoogleNewsItem[]> {
  return fetchGoogleNews({
    query: params.query || 'latest OTT release India web series',
    scope: 'topic',
    maxItems: params.maxItems ?? 2,
    fetchImpl: params.fetchImpl,
  });
}

export function formatGoogleNewsReply(
  items: GoogleNewsItem[],
  opts: {
    query: string;
    scope: 'india' | 'world' | 'topic';
    language: 'en' | 'hi-Latn' | 'hi' | 'es';
    closingQuestion?: string;
  }
): string {
  const isHi = opts.language === 'hi-Latn' || opts.language === 'hi';
  const topicLabel =
    opts.scope === 'world'
      ? 'world news'
      : opts.scope === 'india'
        ? 'India news'
        : `"${opts.query}"`;

  if (items.length === 0) {
    const searchUrl = buildGoogleNewsSearchPageUrl(opts.query, opts.scope);
    const body = isHi
      ? `Abhi live headlines fetch nahi ho paayi, par aap ${topicLabel} ki latest khabrein yahan seedha dekh sakte ho:\n${searchUrl}`
      : `I couldn't pull the live headlines just this second, but you can read the latest ${topicLabel} stories right here:\n${searchUrl}`;
    return opts.closingQuestion ? `${body}\n\n${opts.closingQuestion}` : body;
  }

  const intro = isHi
    ? `Yeh rahi ${topicLabel} ki kuch fresh headlines Google News se:`
    : `Here are a few of the latest ${topicLabel} headlines from Google News:`;

  const lines = items.map(
    (item, idx) => `${idx + 1}. ${item.title} (${item.source})\n${item.link}`
  );

  const sections = [intro, ...lines];
  if (opts.closingQuestion) sections.push(opts.closingQuestion);

  return sections.join('\n\n');
}
