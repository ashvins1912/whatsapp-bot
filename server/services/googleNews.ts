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

export async function fetchGoogleProductInfo(params: {
  query: string;
  maxItems?: number;
  fetchImpl?: typeof fetch;
}): Promise<GoogleNewsItem[]> {
  const clean = params.query.trim().slice(0, 80);
  if (!clean) return [];
  return fetchGoogleNews({
    query: `${clean} price specs review`,
    scope: 'topic',
    maxItems: params.maxItems ?? 3,
    fetchImpl: params.fetchImpl,
  });
}

export function formatGoogleProductLookupReply(
  items: GoogleNewsItem[],
  opts: {
    query: string;
    language: 'en' | 'hi-Latn' | 'hi' | 'es';
    inCatalogCount?: number;
  }
): string {
  const isHi = opts.language === 'hi-Latn' || opts.language === 'hi';
  if (items.length === 0) {
    const searchUrl = buildGoogleNewsSearchPageUrl(opts.query, 'topic');
    return isHi
      ? `Abhi "${opts.query}" ki live Google product updates nahi mili, par aap yahan seedha check kar sakte ho:\n${searchUrl}`
      : `I couldn't fetch live Google results for "${opts.query}" just now, but you can view the latest updates here:\n${searchUrl}`;
  }

  const intro = isHi
    ? `"${opts.query}" ke baare mein Google se yeh latest updates aur market info mili:`
    : `Here is the latest product & market info from Google for "${opts.query}":`;
  const lines = items.map(
    (item, idx) => `${idx + 1}. ${item.title} (${item.source})\n${item.link}`
  );
  const outro = isHi
    ? opts.inCatalogCount
      ? `Hamare catalog mein bhi isse milta-julta ${opts.inCatalogCount} product available hai. Kya main price aur options bataun?`
      : 'Agar aap is product ko apne catalog mein add karna chahte ho toh likhein: add product <name> category <cat> price <amount>.'
    : opts.inCatalogCount
      ? `We also have ${opts.inCatalogCount} matching item(s) in our catalog — want me to compare price or variants?`
      : 'Want to stock this? You can add it right from chat with: add product <name> category <cat> price <amount>.';

  return [intro, ...lines, outro].join('\n\n');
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
