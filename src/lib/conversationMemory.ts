export type UserEmotion =
  | 'happy'
  | 'excited'
  | 'stressed'
  | 'sad'
  | 'bored'
  | 'tired'
  | 'curious'
  | 'romantic'
  | 'nostalgic'
  | 'grateful'
  | 'frustrated'
  | 'neutral';

export type ConversationTopic = 'ott' | 'news' | 'gk' | 'social' | 'chat';

export interface UserKnowledgeProfile {
  userKey: string;
  preferredName: string | null;
  favoriteGenres: string[];
  favoritePlatforms: string[];
  favoriteLanguages: string[];
  likedShows: string[];
  dislikedShows: string[];
  dislikedGenres: string[];
  interests: string[];
  recentEmotions: UserEmotion[];
  lastTopic: ConversationTopic | null;
  conversationCount: number;
  updatedAt: string;
}

export interface SharedShowSignal {
  title: string;
  likes: number;
  mentions: number;
  genres: string[];
  platforms: string[];
  lastSeenAt: string;
}

export interface SharedTipEntry {
  text: string;
  topic: string;
  mentions: number;
  createdAt: string;
}

export interface SharedKnowledgeSnapshot {
  popularShows: SharedShowSignal[];
  topGenres: Array<{ name: string; count: number }>;
  topPlatforms: Array<{ name: string; count: number }>;
  topTopics: Array<{ name: string; count: number }>;
  communityTips: SharedTipEntry[];
  totalLearnedSignals: number;
}

export interface ExtractedConversationKnowledge {
  emotion: UserEmotion;
  preferredName: string | null;
  genresLiked: string[];
  genresDisliked: string[];
  platforms: string[];
  languages: string[];
  likedShows: string[];
  dislikedShows: string[];
  interests: string[];
  safeCommunityTip: string | null;
}

const KNOWN_SHOWS: Array<{ title: string; aliases: string[]; genres: string[]; platforms: string[] }> = [
  { title: 'Panchayat', aliases: ['panchayat'], genres: ['comedy', 'drama', 'feel-good'], platforms: ['Prime Video'] },
  { title: 'Mirzapur', aliases: ['mirzapur'], genres: ['crime', 'thriller', 'drama'], platforms: ['Prime Video'] },
  { title: 'The Family Man', aliases: ['family man', 'the family man'], genres: ['thriller', 'action', 'comedy'], platforms: ['Prime Video'] },
  { title: 'Sacred Games', aliases: ['sacred games'], genres: ['crime', 'thriller'], platforms: ['Netflix'] },
  { title: 'Kota Factory', aliases: ['kota factory'], genres: ['drama', 'feel-good'], platforms: ['Netflix'] },
  { title: 'Gullak', aliases: ['gullak'], genres: ['comedy', 'feel-good', 'drama'], platforms: ['SonyLIV'] },
  { title: 'Scam 1992', aliases: ['scam 1992', 'scam1992'], genres: ['drama', 'crime', 'thriller'], platforms: ['SonyLIV'] },
  { title: 'Asur', aliases: ['asur'], genres: ['thriller', 'mystery', 'crime'], platforms: ['JioHotstar'] },
  { title: 'Paatal Lok', aliases: ['paatal lok', 'patal lok'], genres: ['crime', 'thriller'], platforms: ['Prime Video'] },
  { title: 'Farzi', aliases: ['farzi'], genres: ['crime', 'thriller', 'comedy'], platforms: ['Prime Video'] },
  { title: 'Heeramandi', aliases: ['heeramandi'], genres: ['drama', 'romance'], platforms: ['Netflix'] },
  { title: 'Stranger Things', aliases: ['stranger things'], genres: ['sci-fi', 'thriller', 'horror'], platforms: ['Netflix'] },
  { title: 'Dark', aliases: ['dark series', 'watch dark', 'loved dark'], genres: ['sci-fi', 'mystery', 'thriller'], platforms: ['Netflix'] },
  { title: 'Breaking Bad', aliases: ['breaking bad'], genres: ['crime', 'drama', 'thriller'], platforms: ['Netflix'] },
  { title: 'Money Heist', aliases: ['money heist', 'la casa de papel'], genres: ['crime', 'thriller'], platforms: ['Netflix'] },
  { title: 'Severance', aliases: ['severance'], genres: ['sci-fi', 'mystery', 'thriller'], platforms: ['Apple TV+'] },
  { title: 'Ted Lasso', aliases: ['ted lasso'], genres: ['comedy', 'feel-good'], platforms: ['Apple TV+'] },
  { title: 'The Boys', aliases: ['the boys'], genres: ['action', 'sci-fi', 'comedy'], platforms: ['Prime Video'] },
  { title: 'Crash Landing on You', aliases: ['crash landing on you', 'cloy'], genres: ['romance', 'comedy', 'drama'], platforms: ['Netflix'] },
  { title: 'Squid Game', aliases: ['squid game'], genres: ['thriller', 'drama'], platforms: ['Netflix'] },
  { title: 'All of Us Are Dead', aliases: ['all of us are dead'], genres: ['horror', 'thriller'], platforms: ['Netflix'] },
  { title: 'The Railway Men', aliases: ['railway men', 'the railway men'], genres: ['drama', 'thriller'], platforms: ['Netflix'] },
  { title: '12th Fail', aliases: ['12th fail', 'twelfth fail'], genres: ['drama', 'feel-good'], platforms: ['JioHotstar'] },
  { title: 'Laapataa Ladies', aliases: ['laapataa ladies', 'lapata ladies'], genres: ['comedy', 'feel-good', 'drama'], platforms: ['Netflix'] },
  { title: 'Maharaja', aliases: ['maharaja'], genres: ['thriller', 'crime', 'mystery'], platforms: ['Netflix'] },
  { title: 'Special OPS', aliases: ['special ops'], genres: ['thriller', 'action'], platforms: ['JioHotstar'] },
  { title: 'Aarya', aliases: ['aarya'], genres: ['crime', 'thriller', 'drama'], platforms: ['JioHotstar'] },
  { title: 'Friends', aliases: ['friends sitcom', 'show friends', 'watch friends'], genres: ['comedy', 'feel-good'], platforms: ['Netflix'] },
  { title: 'The Office', aliases: ['the office'], genres: ['comedy', 'feel-good'], platforms: ['Netflix'] },
  { title: 'Black Mirror', aliases: ['black mirror'], genres: ['sci-fi', 'mystery', 'thriller'], platforms: ['Netflix'] },
  { title: 'Wednesday', aliases: ['wednesday'], genres: ['mystery', 'comedy'], platforms: ['Netflix'] },
  { title: 'Vikram', aliases: ['vikram movie'], genres: ['action', 'thriller'], platforms: ['JioHotstar'] },
  { title: 'Drishyam', aliases: ['drishyam'], genres: ['mystery', 'thriller', 'crime'], platforms: ['JioHotstar'] },
  { title: 'Manjummel Boys', aliases: ['manjummel boys'], genres: ['thriller', 'drama', 'feel-good'], platforms: ['JioHotstar'] },
  { title: 'Suzhal', aliases: ['suzhal'], genres: ['mystery', 'thriller'], platforms: ['Prime Video'] },
];

const GENRE_PATTERNS: Array<{ key: string; re: RegExp }> = [
  { key: 'thriller', re: /\b(thriller|thrillers|suspense|edge of the seat|twist)\b/i },
  { key: 'comedy', re: /\b(comedy|comedies|funny|laugh|hasi|light[\s-]?hearted|sitcom|mazedaar)\b/i },
  { key: 'sci-fi', re: /\b(sci[\s-]?fi|science fiction|space|time travel|futuristic|mind[\s-]?bending)\b/i },
  { key: 'feel-good', re: /\b(feel[\s-]?good|wholesome|comfort|heartwarming|relaxing|cozy|light|halka)\b/i },
  { key: 'crime', re: /\b(crime|gangster|detective|police|heist|mafia|murder)\b/i },
  { key: 'mystery', re: /\b(mystery|whodunit|rahasya|investigation)\b/i },
  { key: 'drama', re: /\b(drama|emotional|family drama|slice of life)\b/i },
  { key: 'romance', re: /\b(romance|romantic|love story|rom[\s-]?com|pyaar)\b/i },
  { key: 'horror', re: /\b(horror|scary|ghost|bhoot|spooky|zombie)\b/i },
  { key: 'action', re: /\b(action|spy|fighting|masala)\b/i },
  { key: 'documentary', re: /\b(documentary|documentaries|true story|docu)\b/i },
];

const PLATFORM_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'Netflix', re: /\b(netflix)\b/i },
  { name: 'Prime Video', re: /\b(prime video|amazon prime|amazon|prime)\b/i },
  { name: 'JioHotstar', re: /\b(jio\s*hotstar|hotstar|disney\+?\s*hotstar|jio\s*cinema)\b/i },
  { name: 'SonyLIV', re: /\b(sonyliv|sony liv)\b/i },
  { name: 'Zee5', re: /\b(zee5|zee 5)\b/i },
  { name: 'Apple TV+', re: /\b(apple tv\+?|appletv)\b/i },
];

const LANGUAGE_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'Hindi', re: /\b(hindi|bollywood|desi)\b/i },
  { name: 'English', re: /\b(english|hollywood)\b/i },
  { name: 'Korean', re: /\b(korean|k[\s-]?drama|kdrama)\b/i },
  { name: 'South Indian', re: /\b(south indian|south|malayalam|tamil|telugu|kannada|mollywood|kollywood)\b/i },
];

const INTEREST_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'India GK', re: /\b(india|indian states?|rajasthan|kerala|maharashtra|isro|chandrayaan|delhi|mumbai|jaipur)\b/i },
  { name: 'World & Geography', re: /\b(japan|france|germany|usa|uk|canada|australia|continent|ocean|capital of|world news)\b/i },
  { name: 'OTT & Movies', re: /\b(ott|web series|series|movie|movies|netflix|prime video|hotstar|sonyliv|zee5|k[\s-]?drama|binge|watch)\b/i },
  { name: 'News & Current Affairs', re: /\b(news|headline|headlines|khabar|samachar|current affairs)\b/i },
  { name: 'Science & Space', re: /\b(space|planet|solar system|isro|science|technology|tech)\b/i },
  { name: 'Travel & Culture', re: /\b(travel|trip|visit|beach|mountain|culture|food|festival)\b/i },
  { name: 'Cricket & Sports', re: /\b(cricket|ipl|football|sports|match|world cup)\b/i },
  { name: 'Music', re: /\b(music|song|songs|playlist|singer|gaana)\b/i },
];

/**
 * Scrubs emails, phone numbers, URLs, and long numeric IDs before saving
 * anything into shared/community knowledge.
 */
export function scrubPii(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/(?<!\w)\+?\d[\d\s\-()]{6,}\d(?!\w)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectUserEmotion(rawText: string): UserEmotion {
  const text = rawText.trim().toLowerCase();
  if (!text) return 'neutral';

  if (/\b(stressed|stress|anxious|overwhelmed|tension|pareshan|worried|pressure|burnt?\s*out|burnout)\b/i.test(text)) {
    return 'stressed';
  }
  if (/\b(sad|lonely|down|upset|mood off|dukhi|cry|crying|heartbroken|low today|feeling low|depressed|bura lag)\b/i.test(text)) {
    return 'sad';
  }
  if (/\b(frustrated|annoyed|angry|irritated|gussa|fed up|ugh)\b/i.test(text)) {
    return 'frustrated';
  }
  if (/\b(tired|exhausted|sleepy|thak|thaka|thaki|drained|long day|neend)\b/i.test(text)) {
    return 'tired';
  }
  if (/\b(bored|boring|bore ho|nothing to do|timepass|time pass|kuch karne ko nahi|kuch dekhoon)\b/i.test(text)) {
    return 'bored';
  }
  if (/\b(romantic|date night|love story|cozy evening|with my partner|crush|pyaar)\b/i.test(text)) {
    return 'romantic';
  }
  if (/\b(nostalgic|childhood|old days|purane din|bachpan|classic)\b/i.test(text)) {
    return 'nostalgic';
  }
  if (/\b(excited|can't wait|pumped|yay|woohoo|super happy|thrilled|hyped|maza aa|zabardast)\b/i.test(text)) {
    return 'excited';
  }
  if (/\b(thank\s*you|thanks+|shukriya|dhanyavaad|grateful|appreciate)\b/i.test(text)) {
    return 'grateful';
  }
  if (/\b(happy|great|awesome|wonderful|good mood|khush|mast|badhiya|feeling good|chill|relaxed)\b/i.test(text)) {
    return 'happy';
  }
  if (/\?|\b(what|why|how|which|where|tell me|explain|batao|kya|kaun|news|recommend|suggest|find)\b/i.test(text)) {
    return 'curious';
  }
  return 'neutral';
}

export function extractPreferredName(rawText: string): string | null {
  const patterns = [
    /\b(?:my name is|call me|i am|i'm|this is)\s+([A-Za-z]{2,18})\b/i,
    /\b(?:mera naam|main)\s+([A-Za-z]{2,18})\s+(?:hai|hoon|hun)\b/i,
  ];
  const blocked = new Set([
    'bored', 'tired', 'happy', 'sad', 'stressed', 'excited', 'curious', 'here', 'back', 'looking',
    'feeling', 'good', 'fine', 'okay', 'sure', 'sorry', 'ready', 'hungry', 'sleepy', 'angry',
    'hindi', 'english', 'indian', 'going', 'watching', 'trying', 'asking', 'just', 'very', 'from',
    'also', 'really', 'so', 'not', 'a', 'an', 'the', 'in', 'on', 'at', 'with', 'about', 'for',
  ]);
  for (const re of patterns) {
    const m = re.exec(rawText.trim());
    if (!m) continue;
    const candidate = m[1].trim();
    if (blocked.has(candidate.toLowerCase())) continue;
    return candidate.charAt(0).toUpperCase() + candidate.slice(1).toLowerCase();
  }
  return null;
}

export function extractConversationKnowledge(rawText: string): ExtractedConversationKnowledge {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const emotion = detectUserEmotion(text);
  const preferredName = extractPreferredName(text);

  const genresLiked: string[] = [];
  const genresDisliked: string[] = [];
  const hasDislikeCue = /\b(hate|don'?t like|do not like|dislike|not into|no horror|avoid|pasand nahi|nahi pasand|boring)\b/i.test(lower);

  for (const g of GENRE_PATTERNS) {
    if (!g.re.test(lower)) continue;
    const dislikeLocal = new RegExp(
      `\\b(?:no|not|hate|dislike|avoid|don'?t like|do not like|pasand nahi)\\s+(?:\\w+\\s+){0,2}(?:${g.key.replace('-', '[- ]?')})`,
      'i'
    ).test(lower);
    const dislikeAfter = new RegExp(
      `\\b(?:${g.key.replace('-', '[- ]?')})\\s+(?:\\w+\\s+){0,2}(?:pasand nahi|nahi pasand|boring)`,
      'i'
    ).test(lower);
    if (dislikeLocal || dislikeAfter || (hasDislikeCue && !/\b(prefer|love|loved|like|liked|want|suggest|recommend|best)\b/i.test(lower))) {
      if (!genresDisliked.includes(g.key)) genresDisliked.push(g.key);
    } else if (!genresLiked.includes(g.key)) {
      genresLiked.push(g.key);
    }
  }

  const platforms: string[] = [];
  for (const p of PLATFORM_PATTERNS) {
    if (p.re.test(lower) && !platforms.includes(p.name)) platforms.push(p.name);
  }

  const languages: string[] = [];
  for (const l of LANGUAGE_PATTERNS) {
    if (l.re.test(lower) && !languages.includes(l.name)) languages.push(l.name);
  }

  const likedShows: string[] = [];
  const dislikedShows: string[] = [];
  const hasPositiveShowCue = /\b(love|loved|like|liked|awesome|amazing|best|great|mast|badiya|badhiya|favorite|favourite|recommend|watched|watching|finish|finished|superb|must watch)\b/i.test(lower);
  const hasNegativeShowCue = /\b(hate|hated|boring|overrated|didn'?t like|did not like|bad|worst|bakwas|pasand nahi)\b/i.test(lower);

  for (const show of KNOWN_SHOWS) {
    const matched = show.aliases.some((alias) => lower.includes(alias));
    if (!matched) continue;
    if (hasNegativeShowCue && !hasPositiveShowCue) {
      if (!dislikedShows.includes(show.title)) dislikedShows.push(show.title);
    } else if (hasPositiveShowCue || /\b(watch|seen|about|like)\b/i.test(lower)) {
      if (!likedShows.includes(show.title)) likedShows.push(show.title);
    } else {
      if (!likedShows.includes(show.title)) likedShows.push(show.title);
    }
  }

  const interests: string[] = [];
  for (const it of INTEREST_PATTERNS) {
    if (it.re.test(lower) && !interests.includes(it.name)) interests.push(it.name);
  }

  // Safe community tip/fact explicitly shared by a user (never PII, never transactional spam)
  let safeCommunityTip: string | null = null;
  const isSensitiveOrTransactional = /\b(order|pricing|refund|upi|payment|password|otp|token|secret|api\s*key)\b/i.test(lower);
  const tipMatch = /\b(?:did you know|fun fact|pro tip|tip:|remember that|worth watching)\s*[:,-]?\s*(.{12,140})/i.exec(text);
  if (tipMatch && !isSensitiveOrTransactional) {
    const scrubbed = scrubPii(tipMatch[1]).replace(/[.!?]+$/, '').trim();
    if (scrubbed.length >= 12 && scrubbed.length <= 140) {
      safeCommunityTip = scrubbed;
    }
  }

  return {
    emotion,
    preferredName,
    genresLiked,
    genresDisliked,
    platforms,
    languages,
    likedShows,
    dislikedShows,
    interests,
    safeCommunityTip,
  };
}

export function getKnownShowMeta(title: string): { genres: string[]; platforms: string[] } {
  const found = KNOWN_SHOWS.find((s) => s.title.toLowerCase() === title.toLowerCase());
  return found ? { genres: found.genres, platforms: found.platforms } : { genres: [], platforms: [] };
}

export function createEmptyUserProfile(userKey: string): UserKnowledgeProfile {
  return {
    userKey,
    preferredName: null,
    favoriteGenres: [],
    favoritePlatforms: [],
    favoriteLanguages: [],
    likedShows: [],
    dislikedShows: [],
    dislikedGenres: [],
    interests: [],
    recentEmotions: [],
    lastTopic: null,
    conversationCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function buildRollingSummary(
  existingSummary: string,
  turns: Array<{ role: 'user' | 'assistant'; text: string }>
): string {
  const older = turns.slice(0, Math.max(0, turns.length - 10));
  if (older.length === 0) return existingSummary;
  const fragments: string[] = [];
  if (existingSummary) fragments.push(existingSummary);
  for (const t of older.slice(-4)) {
    if (t.role === 'user') {
      const cleaned = scrubPii(t.text).slice(0, 80);
      if (cleaned) fragments.push(`User mentioned: "${cleaned}"`);
    }
  }
  return fragments.join(' | ').slice(-320);
}

export function buildKnowledgePromptContext(params: {
  profile?: UserKnowledgeProfile | null;
  shared?: SharedKnowledgeSnapshot | null;
  currentEmotion: UserEmotion;
  recentEmotions?: UserEmotion[];
  activeTopic?: ConversationTopic | null;
  rollingSummary?: string;
  recommendedTitles?: string[];
}): string {
  const lines: string[] = [];

  lines.push(`Current Detected Emotion/Mood: ${params.currentEmotion}.`);
  if (params.recentEmotions && params.recentEmotions.length > 1) {
    lines.push(`Recent Emotional Arc: ${params.recentEmotions.slice(-5).join(' -> ')}. Acknowledge shifts naturally with empathy.`);
  }
  if (params.activeTopic) {
    lines.push(`Active Conversation Thread: ${params.activeTopic}. Keep continuity with previous turns.`);
  }
  if (params.rollingSummary) {
    lines.push(`Earlier Conversation Memory: ${params.rollingSummary}`);
  }
  if (params.recommendedTitles && params.recommendedTitles.length > 0) {
    lines.push(`Already Recommended in This Chat (do not repeat): ${params.recommendedTitles.slice(-10).join(', ')}.`);
  }

  const p = params.profile;
  if (p) {
    const bits: string[] = [];
    if (p.preferredName) bits.push(`name=${p.preferredName}`);
    if (p.favoriteGenres.length) bits.push(`likes genres: ${p.favoriteGenres.slice(0, 4).join(', ')}`);
    if (p.dislikedGenres.length) bits.push(`avoids genres: ${p.dislikedGenres.slice(0, 3).join(', ')}`);
    if (p.favoritePlatforms.length) bits.push(`platforms: ${p.favoritePlatforms.slice(0, 4).join(', ')}`);
    if (p.favoriteLanguages.length) bits.push(`languages: ${p.favoriteLanguages.slice(0, 3).join(', ')}`);
    if (p.likedShows.length) bits.push(`loved shows: ${p.likedShows.slice(0, 5).join(', ')}`);
    if (p.dislikedShows.length) bits.push(`disliked shows: ${p.dislikedShows.slice(0, 3).join(', ')}`);
    if (p.interests.length) bits.push(`interests: ${p.interests.slice(0, 4).join(', ')}`);
    if (bits.length > 0) {
      lines.push(`Remembered About This User: ${bits.join('; ')}.`);
    }
  }

  const s = params.shared;
  if (s && s.popularShows.length > 0) {
    const top = s.popularShows.slice(0, 4).map((x) => x.title).join(', ');
    lines.push(`Community Favorite Shows (from other chats): ${top}.`);
  }
  if (s && s.communityTips.length > 0) {
    lines.push(`Shared Community Insight: ${s.communityTips[0].text}`);
  }

  lines.push(
    'INTERACTIVE STYLE: When answering a question or sharing results, end warmly with ONE short, natural, emotion-matched follow-up question to keep the conversation alive and learn the user’s taste.'
  );

  return lines.join('\n');
}

export function buildInteractiveClosingQuestion(params: {
  topic: ConversationTopic;
  emotion: UserEmotion;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  subjectLabel?: string;
}): string {
  const isHi = params.language === 'hi-Latn' || params.language === 'hi';
  if (params.topic === 'news') {
    if (params.emotion === 'stressed' || params.emotion === 'sad') {
      return isHi
        ? 'Waise aaj mood thoda light karna ho toh koi feel-good movie ya show suggest karoon?'
        : 'If the headlines feel a bit heavy today, want a light feel-good show or movie to unwind?';
    }
    return isHi
      ? 'Kya kisi topic ke baare mein aur gehraai se jaanna hai, ya koi interesting OTT recommendation chahiye?'
      : 'Want me to dig deeper into any of these stories, or switch gears to a fun fact or a good OTT watch?';
  }
  if (params.topic === 'gk') {
    return isHi
      ? 'Aisi aur interesting jagahon ya facts ke baare mein jaanna hai, ya isse judi latest news dekhein?'
      : 'Curious to explore another fun fact like that, or check out the latest news around it?';
  }
  if (params.topic === 'ott') {
    if (params.emotion === 'stressed' || params.emotion === 'tired') {
      return isHi
        ? 'Aaj thoda relax mood lag raha hai — kuch aur halka aur funny dekhna hai ya platform/language badlein?'
        : 'Sounds like a chill-out kind of mood — want something even lighter, or filter by a specific platform or language?';
    }
    if (params.emotion === 'bored') {
      return isHi
        ? 'Bore hone nahi dunga 😄 Inmein se kaunsa vibe sabse mast laga, ya kisi aur genre mein aur options dikhaoon?'
        : 'We will fix that boredom! Which vibe clicks with you most, or want me to switch genre or language?';
    }
    return isHi
      ? 'Inmein se koi pasand aaya? Batao aap kis platform ya mood ke hisaab se dekhna chahte ho, taaki agli baar aur accurate pick de sakoon!'
      : 'Do any of these catch your eye? Tell me your favorite genre, language, or a show you loved so I can dial in even better picks next time!';
  }
  return '';
}
