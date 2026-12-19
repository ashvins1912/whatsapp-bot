import type { ConversationalQuickReply } from './conversationalAssistant';
import {
  buildInteractiveClosingQuestion,
  detectUserEmotion,
  type SharedKnowledgeSnapshot,
  type UserEmotion,
  type UserKnowledgeProfile,
} from './conversationMemory';

export interface OttCatalogItem {
  id: string;
  title: string;
  platform: 'Netflix' | 'Prime Video' | 'JioHotstar' | 'SonyLIV' | 'Zee5' | 'Apple TV+';
  language: 'Hindi' | 'English' | 'South Indian' | 'Korean';
  format: 'Series' | 'Movie';
  genres: string[];
  moods: UserEmotion[];
  year: number;
  vibe: string;
  vibeHi: string;
}

export interface OttIntentResult {
  isOtt: boolean;
  platform: string | null;
  genre: string | null;
  language: string | null;
  mood: UserEmotion;
  wantsLatest: boolean;
  wantsMore: boolean;
  query: string;
}

export interface OttNewsHeadline {
  title: string;
  link: string;
  source: string;
}

export const OTT_CATALOG: OttCatalogItem[] = [
  // Hindi
  {
    id: 'panchayat',
    title: 'Panchayat',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Series',
    genres: ['comedy', 'feel-good', 'drama'],
    moods: ['stressed', 'tired', 'sad', 'bored', 'happy', 'neutral'],
    year: 2024,
    vibe: 'Warm, effortlessly funny village comedy-drama that feels like a comforting cup of chai.',
    vibeHi: 'Ekdam warm, halki-phulki aur dil ko choone wali comedy-drama — stress gayab kar degi!',
  },
  {
    id: 'gullak',
    title: 'Gullak',
    platform: 'SonyLIV',
    language: 'Hindi',
    format: 'Series',
    genres: ['comedy', 'feel-good', 'drama'],
    moods: ['nostalgic', 'stressed', 'sad', 'tired', 'happy'],
    year: 2024,
    vibe: 'Sweet, nostalgic middle-class family tales packed with real laughter and warmth.',
    vibeHi: 'Middle-class family ki pyaari, nostalgic aur hasi se bhari kahani — ghar jaisa feel aata hai.',
  },
  {
    id: 'laapataa-ladies',
    title: 'Laapataa Ladies',
    platform: 'Netflix',
    language: 'Hindi',
    format: 'Movie',
    genres: ['comedy', 'feel-good', 'drama'],
    moods: ['happy', 'stressed', 'sad', 'bored', 'neutral'],
    year: 2024,
    vibe: 'Charming, smart, laugh-out-loud social comedy with a huge heart.',
    vibeHi: 'Bahut hi pyaari, funny aur heartwarming film — end tak chehre pe smile rahegi!',
  },
  {
    id: '12th-fail',
    title: '12th Fail',
    platform: 'JioHotstar',
    language: 'Hindi',
    format: 'Movie',
    genres: ['drama', 'feel-good'],
    moods: ['sad', 'stressed', 'excited', 'curious', 'neutral'],
    year: 2024,
    vibe: 'Deeply inspiring true story of grit and never giving up.',
    vibeHi: 'Sachchi aur zabardast inspiring kahani — dekh kar alag hi motivation milta hai!',
  },
  {
    id: 'the-family-man',
    title: 'The Family Man',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Series',
    genres: ['thriller', 'action', 'comedy'],
    moods: ['bored', 'excited', 'curious', 'happy', 'neutral'],
    year: 2024,
    vibe: 'Binge-worthy spy thriller balanced with sharp, relatable desi humor.',
    vibeHi: 'Fast-paced spy thriller jisme action ke saath kamaal ki desi comedy bhi hai!',
  },
  {
    id: 'paatal-lok',
    title: 'Paatal Lok',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Series',
    genres: ['crime', 'thriller', 'mystery'],
    moods: ['curious', 'bored', 'excited'],
    year: 2025,
    vibe: 'Gripping, layered investigative crime thriller with unforgettable writing.',
    vibeHi: 'Solid crime-mystery thriller — ek baar shuru kiya toh binge kiye bina ruka nahi jayega.',
  },
  {
    id: 'asur',
    title: 'Asur',
    platform: 'JioHotstar',
    language: 'Hindi',
    format: 'Series',
    genres: ['thriller', 'mystery', 'crime'],
    moods: ['bored', 'curious', 'excited'],
    year: 2023,
    vibe: 'Edge-of-the-seat mythological psychological thriller with sharp twists.',
    vibeHi: 'Mythology aur modern crime ka khatarnaak twist — har episode cliffhanger pe khatam hota hai!',
  },
  {
    id: 'farzi',
    title: 'Farzi',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Series',
    genres: ['crime', 'thriller', 'comedy'],
    moods: ['bored', 'excited', 'happy'],
    year: 2023,
    vibe: 'Stylish, fast-paced cat-and-mouse counterfeit thriller with witty banter.',
    vibeHi: 'Stylish aur fast-paced thriller — full entertainment aur smart twists!',
  },
  {
    id: 'kota-factory',
    title: 'Kota Factory',
    platform: 'Netflix',
    language: 'Hindi',
    format: 'Series',
    genres: ['drama', 'feel-good'],
    moods: ['nostalgic', 'stressed', 'curious', 'neutral'],
    year: 2024,
    vibe: 'Honest, emotional student-life drama elevated by Jeetu Bhaiya’s wisdom.',
    vibeHi: 'Jeetu Bhaiya ki relatable baatein aur dosti — bahut real aur dil se judi series.',
  },
  {
    id: 'scam-1992',
    title: 'Scam 1992',
    platform: 'SonyLIV',
    language: 'Hindi',
    format: 'Series',
    genres: ['drama', 'crime', 'thriller'],
    moods: ['curious', 'excited', 'bored'],
    year: 2020,
    vibe: 'Sharp, addictive true-story drama with an iconic soundtrack.',
    vibeHi: 'Kamaal ki true-story drama — dialogue aur BGM dono zabardast hain.',
  },
  {
    id: 'the-railway-men',
    title: 'The Railway Men',
    platform: 'Netflix',
    language: 'Hindi',
    format: 'Series',
    genres: ['drama', 'thriller'],
    moods: ['curious', 'nostalgic', 'sad'],
    year: 2023,
    vibe: 'Short, powerful 4-episode tribute to unsung heroes of the Bhopal tragedy.',
    vibeHi: 'Sirf 4 episodes ki powerful aur emotional true-story series.',
  },
  {
    id: 'maamla-legal-hai',
    title: 'Maamla Legal Hai',
    platform: 'Netflix',
    language: 'Hindi',
    format: 'Series',
    genres: ['comedy', 'feel-good'],
    moods: ['stressed', 'tired', 'bored', 'happy'],
    year: 2024,
    vibe: 'Quirky, brisk courtroom comedy full of hilarious desi characters.',
    vibeHi: 'Courtroom ke ajeeb-o-gareeb funny cases — light mood ke liye ekdum perfect!',
  },
  {
    id: 'stree-2',
    title: 'Stree 2',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Movie',
    genres: ['horror', 'comedy'],
    moods: ['bored', 'happy', 'excited'],
    year: 2024,
    vibe: 'Hilarious horror-comedy ride packed with punchlines and fun scares.',
    vibeHi: 'Darr se zyada hasi! Mast horror-comedy entertainer.',
  },
  {
    id: 'bandish-bandits',
    title: 'Bandish Bandits',
    platform: 'Prime Video',
    language: 'Hindi',
    format: 'Series',
    genres: ['romance', 'drama'],
    moods: ['romantic', 'nostalgic', 'happy', 'tired'],
    year: 2024,
    vibe: 'Soulful musical romance blending classical ragas with modern pop.',
    vibeHi: 'Classical aur modern music ke saath ek khoobsurat romantic drama.',
  },

  // English
  {
    id: 'ted-lasso',
    title: 'Ted Lasso',
    platform: 'Apple TV+',
    language: 'English',
    format: 'Series',
    genres: ['comedy', 'feel-good'],
    moods: ['sad', 'stressed', 'tired', 'happy', 'neutral'],
    year: 2023,
    vibe: 'Pure kindness, razor-sharp humor, and an instant mood lifter.',
    vibeHi: 'Dil khush kar dene wali feel-good comedy — mood instantly lift ho jayega!',
  },
  {
    id: 'severance',
    title: 'Severance',
    platform: 'Apple TV+',
    language: 'English',
    format: 'Series',
    genres: ['sci-fi', 'mystery', 'thriller'],
    moods: ['curious', 'bored', 'excited'],
    year: 2025,
    vibe: 'Mind-bending workplace mystery thriller everyone is talking about.',
    vibeHi: 'Dimaag ghuma dene wala sci-fi mystery thriller — bilkul alag concept!',
  },
  {
    id: 'stranger-things',
    title: 'Stranger Things',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['sci-fi', 'thriller', 'horror'],
    moods: ['nostalgic', 'bored', 'excited'],
    year: 2025,
    vibe: '80s nostalgia, unforgettable friendships, and thrilling supernatural mystery.',
    vibeHi: '80s nostalgia, friendship aur supernatural adventure ka killer combo!',
  },
  {
    id: 'dark',
    title: 'Dark',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['sci-fi', 'mystery', 'thriller'],
    moods: ['curious', 'bored'],
    year: 2020,
    vibe: 'Masterclass time-travel puzzle — complex, haunting, and deeply rewarding.',
    vibeHi: 'Time-travel ka baap! Agar mind-bending mystery pasand hai toh must-watch.',
  },
  {
    id: 'black-mirror',
    title: 'Black Mirror',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['sci-fi', 'thriller', 'mystery'],
    moods: ['curious', 'bored'],
    year: 2025,
    vibe: 'Standalone sci-fi stories about tech and human nature — great for single-night watches.',
    vibeHi: 'Har episode alag sci-fi kahani — ek raat mein ek movie jaisa maza.',
  },
  {
    id: 'the-boys',
    title: 'The Boys',
    platform: 'Prime Video',
    language: 'English',
    format: 'Series',
    genres: ['action', 'sci-fi', 'comedy'],
    moods: ['excited', 'bored', 'frustrated'],
    year: 2024,
    vibe: 'Wild, darkly funny, anti-superhero adrenaline rush.',
    vibeHi: 'Bilkul hatke, fearless aur full-power anti-superhero drama!',
  },
  {
    id: 'wednesday',
    title: 'Wednesday',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['mystery', 'comedy', 'horror'],
    moods: ['bored', 'curious', 'happy'],
    year: 2025,
    vibe: 'Witty, gothic boarding-school mystery with irresistible charm.',
    vibeHi: 'Dark humor aur mystery ka cute-spooky mix — mast weekend binge!',
  },
  {
    id: 'our-planet',
    title: 'Our Planet',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['documentary', 'feel-good'],
    moods: ['tired', 'stressed', 'curious', 'sad'],
    year: 2023,
    vibe: 'Jaw-dropping, peaceful nature documentary to relax and marvel at Earth.',
    vibeHi: 'Relax hone ke liye stunning nature visuals — ekdam soothing watch.',
  },
  {
    id: 'the-bear',
    title: 'The Bear',
    platform: 'JioHotstar',
    language: 'English',
    format: 'Series',
    genres: ['drama', 'comedy'],
    moods: ['excited', 'curious', 'bored'],
    year: 2024,
    vibe: 'Electric, heartfelt kitchen drama with gripping performances.',
    vibeHi: 'Fast-paced aur emotional kitchen drama — performances kamaal ki hain.',
  },
  {
    id: 'nobody-wants-this',
    title: 'Nobody Wants This',
    platform: 'Netflix',
    language: 'English',
    format: 'Series',
    genres: ['romance', 'comedy', 'feel-good'],
    moods: ['romantic', 'stressed', 'tired', 'happy'],
    year: 2024,
    vibe: 'Breezy, witty modern rom-com with effortless chemistry.',
    vibeHi: 'Fresh, smart aur charming rom-com — ek sitting mein dekhne layak!',
  },

  // South Indian
  {
    id: 'maharaja',
    title: 'Maharaja',
    platform: 'Netflix',
    language: 'South Indian',
    format: 'Movie',
    genres: ['thriller', 'crime', 'mystery'],
    moods: ['bored', 'curious', 'excited'],
    year: 2024,
    vibe: 'Razor-sharp Tamil crime thriller with a jaw-dropping finale.',
    vibeHi: 'Dimaag hila dene wala crime thriller — climax bilkul unexpected hai!',
  },
  {
    id: 'manjummel-boys',
    title: 'Manjummel Boys',
    platform: 'JioHotstar',
    language: 'South Indian',
    format: 'Movie',
    genres: ['thriller', 'drama', 'feel-good'],
    moods: ['excited', 'nostalgic', 'bored', 'happy'],
    year: 2024,
    vibe: 'True-story survival thriller rooted in pure friendship.',
    vibeHi: 'Dosti aur survival ki sachchi aur goosebumps dene wali kahani!',
  },
  {
    id: 'suzhal',
    title: 'Suzhal: The Vortex',
    platform: 'Prime Video',
    language: 'South Indian',
    format: 'Series',
    genres: ['mystery', 'thriller', 'crime'],
    moods: ['curious', 'bored'],
    year: 2025,
    vibe: 'Atmospheric small-town mystery thriller full of layered secrets.',
    vibeHi: 'Chhote town ke gehre raaz aur gripping thriller vibe.',
  },
  {
    id: 'premam',
    title: 'Premam',
    platform: 'JioHotstar',
    language: 'South Indian',
    format: 'Movie',
    genres: ['romance', 'feel-good', 'comedy'],
    moods: ['romantic', 'nostalgic', 'sad', 'happy'],
    year: 2015,
    vibe: 'Iconic, breezy Malayalam coming-of-age romance full of soul.',
    vibeHi: 'Evergreen romantic classic — nostalgia aur pyaar se bhari!',
  },

  // Korean
  {
    id: 'crash-landing-on-you',
    title: 'Crash Landing on You',
    platform: 'Netflix',
    language: 'Korean',
    format: 'Series',
    genres: ['romance', 'comedy', 'drama'],
    moods: ['romantic', 'sad', 'stressed', 'happy'],
    year: 2020,
    vibe: 'Sweeping, funny, tear-jerking K-drama love story everyone adores.',
    vibeHi: 'Sabse beloved K-drama — romance, comedy aur emotions ka perfect blend!',
  },
  {
    id: 'squid-game',
    title: 'Squid Game',
    platform: 'Netflix',
    language: 'Korean',
    format: 'Series',
    genres: ['thriller', 'drama'],
    moods: ['bored', 'excited', 'curious'],
    year: 2024,
    vibe: 'High-stakes, addictive survival thriller with global buzz.',
    vibeHi: 'High-tension aur super addictive survival thriller!',
  },
  {
    id: 'queen-of-tears',
    title: 'Queen of Tears',
    platform: 'Netflix',
    language: 'Korean',
    format: 'Series',
    genres: ['romance', 'drama', 'comedy'],
    moods: ['romantic', 'sad', 'nostalgic'],
    year: 2024,
    vibe: 'Emotional yet witty K-drama about rediscovering love through tough times.',
    vibeHi: 'Emotional bhi aur funny bhi — K-drama fans ka instant favorite!',
  },
  {
    id: 'all-of-us-are-dead',
    title: 'All of Us Are Dead',
    platform: 'Netflix',
    language: 'Korean',
    format: 'Series',
    genres: ['horror', 'thriller', 'action'],
    moods: ['bored', 'excited'],
    year: 2022,
    vibe: 'Relentless, edge-of-the-seat high-school zombie thriller.',
    vibeHi: 'Non-stop thrill aur zombie action — ek minute bhi boring nahi!',
  },
];

const OTT_SIGNAL_RE =
  /\b(ott|web\s*series|series|movies?|shows?|netflix|prime\s*video|amazon\s*prime|hotstar|jio\s*hotstar|jio\s*cinema|sonyliv|sony\s*liv|zee5|apple\s*tv\+?|k[\s-]?drama|kdrama|binge|what\s+(?:should|can)\s+i\s+watch|to\s+watch|kya\s+dekhoon|kya\s+dekhu|koi\s+acchi\s+series|movie\s+recommend|show\s+recommend|recommend\s+(?:a|some|me)?\s*(?:show|movie|series|watch|film)|watch\s+tonight|weekend\s+watch|latest\s+release|new\s+release)\b/i;

const OTT_FOLLOWUP_RE =
  /\b(more|another|different|lighter|darker|heavier|funny|comedy|thriller|horror|romance|romantic|sci[\s-]?fi|mystery|crime|drama|action|documentary|feel[\s-]?good|hindi|english|korean|south|malayalam|tamil|telugu|netflix|prime|hotstar|sonyliv|zee5|apple\s*tv|aur\s+batao|aur\s+koi|kuch\s+aur|halka|dusra|doosra|same\s+vibe|next\s+one)\b/i;

export function detectOttIntent(
  rawText: string,
  activeTopic?: string | null
): OttIntentResult {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const mood = detectUserEmotion(text);

  // Never hijack explicit business/order/payment queries
  if (/\b(order\s*#?\w+|track order|pricing|refund|upi|payment|invoice|book appointment|opening hours)\b/i.test(lower)) {
    return { isOtt: false, platform: null, genre: null, language: null, mood, wantsLatest: false, wantsMore: false, query: '' };
  }

  const directOtt = OTT_SIGNAL_RE.test(lower);
  const isBoredAskingSuggestion =
    (mood === 'bored' || /\bsuggest|recommend|batao\b/i.test(lower)) &&
    /\b(bored|boring|bore ho|watch|movie|series|show|film|timepass|dekhoon|dekhu|mood)\b/i.test(lower);
  const isFollowUp = activeTopic === 'ott' && OTT_FOLLOWUP_RE.test(lower);

  if (!directOtt && !isBoredAskingSuggestion && !isFollowUp) {
    return { isOtt: false, platform: null, genre: null, language: null, mood, wantsLatest: false, wantsMore: false, query: '' };
  }

  let platform: string | null = null;
  if (/\bnetflix\b/i.test(lower)) platform = 'Netflix';
  else if (/\bprime\s*video|amazon\s*prime|\bprime\b/i.test(lower)) platform = 'Prime Video';
  else if (/\bjio\s*hotstar|hotstar|jio\s*cinema\b/i.test(lower)) platform = 'JioHotstar';
  else if (/\bsonyliv|sony\s*liv\b/i.test(lower)) platform = 'SonyLIV';
  else if (/\bzee5|zee\s*5\b/i.test(lower)) platform = 'Zee5';
  else if (/\bapple\s*tv\+?\b/i.test(lower)) platform = 'Apple TV+';

  let genre: string | null = null;
  if (/\b(lighter|light|halka|feel[\s-]?good|wholesome|comfort|relaxing)\b/i.test(lower)) genre = 'feel-good';
  else if (/\b(comedy|funny|laugh|hasi|sitcom|mazedaar)\b/i.test(lower)) genre = 'comedy';
  else if (/\b(thriller|suspense|twist|darker)\b/i.test(lower)) genre = 'thriller';
  else if (/\b(sci[\s-]?fi|science fiction|space|time travel)\b/i.test(lower)) genre = 'sci-fi';
  else if (/\b(crime|gangster|detective|heist)\b/i.test(lower)) genre = 'crime';
  else if (/\b(mystery|whodunit|rahasya)\b/i.test(lower)) genre = 'mystery';
  else if (/\b(romance|romantic|love story|rom[\s-]?com)\b/i.test(lower)) genre = 'romance';
  else if (/\b(horror|scary|ghost|zombie|bhoot)\b/i.test(lower)) genre = 'horror';
  else if (/\b(action|spy)\b/i.test(lower)) genre = 'action';
  else if (/\b(documentary|true story|docu)\b/i.test(lower)) genre = 'documentary';
  else if (/\b(drama|emotional|inspiring)\b/i.test(lower)) genre = 'drama';

  let language: string | null = null;
  if (/\b(hindi|bollywood|desi)\b/i.test(lower)) language = 'Hindi';
  else if (/\b(english|hollywood)\b/i.test(lower)) language = 'English';
  else if (/\b(korean|k[\s-]?drama|kdrama)\b/i.test(lower)) language = 'Korean';
  else if (/\b(south\s*indian|south|malayalam|tamil|telugu|kannada)\b/i.test(lower)) language = 'South Indian';

  const wantsLatest = /\b(latest|new|fresh|trending|2025|2026|release|releases|releasing|this week|abhi)\b/i.test(lower);
  const wantsMore = /\b(more|another|different|aur|dusra|doosra|next)\b/i.test(lower);

  const queryParts = ['latest OTT release'];
  if (platform) queryParts.push(platform);
  if (language) queryParts.push(language);
  if (genre) queryParts.push(genre);
  if (!platform && !language && !genre) queryParts.push('India web series');

  return {
    isOtt: true,
    platform,
    genre,
    language,
    mood,
    wantsLatest,
    wantsMore,
    query: queryParts.join(' ').slice(0, 80),
  };
}

export function recommendOttTitles(params: {
  intent: OttIntentResult;
  excludeTitles?: string[];
  profile?: UserKnowledgeProfile | null;
  shared?: SharedKnowledgeSnapshot | null;
  limit?: number;
}): OttCatalogItem[] {
  const limit = Math.max(1, Math.min(4, params.limit ?? 3));
  const excludeSet = new Set((params.excludeTitles || []).map((t) => t.toLowerCase()));
  const dislikedSet = new Set((params.profile?.dislikedShows || []).map((t) => t.toLowerCase()));
  const dislikedGenres = new Set((params.profile?.dislikedGenres || []).map((g) => g.toLowerCase()));
  const favGenres = new Set((params.profile?.favoriteGenres || []).map((g) => g.toLowerCase()));
  const favPlatforms = new Set((params.profile?.favoritePlatforms || []).map((p) => p.toLowerCase()));
  const favLanguages = new Set((params.profile?.favoriteLanguages || []).map((l) => l.toLowerCase()));
  const communityBoost = new Map<string, number>();
  for (const s of params.shared?.popularShows || []) {
    communityBoost.set(s.title.toLowerCase(), Math.min(20, s.likes * 3 + s.mentions));
  }

  const scored = OTT_CATALOG.map((item) => {
    const titleLower = item.title.toLowerCase();
    let score = 0;

    if (excludeSet.has(titleLower)) score -= 100;
    if (dislikedSet.has(titleLower)) score -= 80;
    if (item.genres.some((g) => dislikedGenres.has(g))) score -= 25;

    // Explicit current-turn filters carry the highest weight
    if (params.intent.platform) {
      score += item.platform.toLowerCase() === params.intent.platform.toLowerCase() ? 35 : -10;
    } else if (favPlatforms.has(item.platform.toLowerCase())) {
      score += 8;
    }

    if (params.intent.language) {
      score += item.language.toLowerCase() === params.intent.language.toLowerCase() ? 32 : -10;
    } else if (favLanguages.has(item.language.toLowerCase())) {
      score += 8;
    }

    if (params.intent.genre) {
      score += item.genres.includes(params.intent.genre) ? 30 : -8;
    } else if (item.genres.some((g) => favGenres.has(g))) {
      score += 9;
    }

    // Emotion-based matching
    if (params.intent.mood !== 'neutral' && item.moods.includes(params.intent.mood)) {
      score += 18;
    }
    if (params.intent.wantsLatest) {
      score += (item.year - 2015) * 1.4;
    }

    // Collective community signal
    score += communityBoost.get(titleLower) || 0;

    // Gentle recency tie-breaker
    score += item.year * 0.01;

    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

export function buildOttFollowUpChips(params: {
  intent: OttIntentResult;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
}): ConversationalQuickReply[] {
  const isHi = params.language === 'hi-Latn' || params.language === 'hi';
  const chips: ConversationalQuickReply[] = [];

  if (params.intent.genre !== 'feel-good' && params.intent.genre !== 'comedy') {
    chips.push({
      id: 'ott-lighter',
      label: isHi ? 'Kuch halka?' : 'Something lighter',
      text: isHi ? 'Kuch halka aur funny OTT show batao' : 'Something lighter and funny to watch',
    });
  }
  if (params.intent.genre !== 'thriller') {
    chips.push({
      id: 'ott-thriller',
      label: isHi ? 'Thriller vibe' : 'Thriller picks',
      text: isHi ? 'Best thriller series batao' : 'Recommend a gripping thriller series',
    });
  }
  if (params.intent.platform !== 'Netflix') {
    chips.push({
      id: 'ott-netflix',
      label: 'On Netflix',
      text: 'Latest picks on Netflix',
    });
  }
  if (params.intent.language !== 'Hindi') {
    chips.push({
      id: 'ott-hindi',
      label: isHi ? 'Hindi picks' : 'Hindi series',
      text: isHi ? 'Hindi web series recommend karo' : 'Latest Hindi web series picks',
    });
  }
  if (params.intent.language !== 'Korean') {
    chips.push({
      id: 'ott-korean',
      label: 'K-Drama picks',
      text: 'Best K-drama on OTT',
    });
  }

  return chips.slice(0, 3);
}

export function getOttQuickReplyCatalog(): ConversationalQuickReply[] {
  const samples: OttIntentResult[] = [
    { isOtt: true, platform: null, genre: null, language: null, mood: 'neutral', wantsLatest: true, wantsMore: false, query: '' },
    { isOtt: true, platform: 'Netflix', genre: 'thriller', language: 'Hindi', mood: 'neutral', wantsLatest: true, wantsMore: false, query: '' },
    { isOtt: true, platform: 'Prime Video', genre: 'feel-good', language: 'Korean', mood: 'neutral', wantsLatest: true, wantsMore: false, query: '' },
  ];
  const seen = new Set<string>();
  const out: ConversationalQuickReply[] = [];
  for (const lang of ['en', 'hi-Latn'] as const) {
    for (const intent of samples) {
      for (const chip of buildOttFollowUpChips({ intent, language: lang })) {
        const key = chip.text.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(chip);
      }
    }
  }
  return out;
}

export function formatOttReply(params: {
  picks: OttCatalogItem[];
  liveHeadlines: OttNewsHeadline[];
  intent: OttIntentResult;
  language: 'en' | 'hi-Latn' | 'hi' | 'es';
  profile?: UserKnowledgeProfile | null;
  shared?: SharedKnowledgeSnapshot | null;
}): string {
  const isHi = params.language === 'hi-Latn' || params.language === 'hi';
  const nameBit = params.profile?.preferredName ? ` ${params.profile.preferredName}` : '';

  let opener = '';
  if (params.intent.mood === 'stressed' || params.intent.mood === 'tired') {
    opener = isHi
      ? `Arre${nameBit}, aaj lag raha hai thoda lamba din tha! Dimag ko relax karne ke liye yeh mast picks hain:`
      : `Sounds like it’s been a long day${nameBit}! Here are a few easy, comforting watches to help you unwind:`;
  } else if (params.intent.mood === 'sad') {
    opener = isHi
      ? `Samajh sakta hoon${nameBit}, kabhi-kabhi mood thoda low hota hai. Yeh dil ko halka aur warm kar dene wale shows/movies hain:`
      : `I feel you${nameBit} — we all have low days. Here are some warm, uplifting watches that feel like a hug:`;
  } else if (params.intent.mood === 'bored') {
    opener = isHi
      ? `Bore hone ka tension mat lo${nameBit}! Yeh raha ekdum mast watch-list:`
      : `Boredom ends right here${nameBit}! Check out these binge-worthy picks:`;
  } else {
    const filterBits = [params.intent.language, params.intent.genre, params.intent.platform].filter(Boolean).join(' · ');
    opener = isHi
      ? `Yeh rahi${filterBits ? ` ${filterBits}` : ''} ki kuch zabardast OTT recommendations${nameBit}:`
      : `Here are some great${filterBits ? ` ${filterBits}` : ''} OTT picks for you${nameBit}:`;
  }

  const popularMap = new Map(
    (params.shared?.popularShows || []).map((s) => [s.title.toLowerCase(), s.likes])
  );

  const pickLines = params.picks.map((item, idx) => {
    const likes = popularMap.get(item.title.toLowerCase()) || 0;
    const communityTag =
      likes > 0
        ? isHi
          ? ` — ${likes}+ logon ka favorite!`
          : ` — loved by ${likes}+ viewers here!`
        : '';
    return `${idx + 1}. ${item.title} (${item.platform} · ${item.language} ${item.format})\n${isHi ? item.vibeHi : item.vibe}${communityTag}`;
  });

  const sections: string[] = [opener, ...pickLines];

  if (params.liveHeadlines.length > 0) {
    const newsIntro = isHi
      ? 'Aur yeh rahi latest OTT releases ki fresh khabrein Google News se:'
      : 'Fresh OTT buzz & latest releases from Google News:';
    const newsLines = params.liveHeadlines.slice(0, 2).map(
      (h) => `• ${h.title} (${h.source})\n${h.link}`
    );
    sections.push([newsIntro, ...newsLines].join('\n'));
  }

  const closing = buildInteractiveClosingQuestion({
    topic: 'ott',
    emotion: params.intent.mood,
    language: params.language,
  });
  if (closing) sections.push(closing);

  return sections.join('\n\n');
}
