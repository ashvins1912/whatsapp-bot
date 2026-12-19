import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyUserProfile,
  getKnownShowMeta,
  scrubPii,
  type ConversationTopic,
  type ExtractedConversationKnowledge,
  type SharedKnowledgeSnapshot,
  type SharedShowSignal,
  type SharedTipEntry,
  type UserEmotion,
  type UserKnowledgeProfile,
} from '../../src/lib/conversationMemory';

interface KnowledgeStoreData {
  version: 1;
  users: Record<string, UserKnowledgeProfile>;
  shared: {
    shows: Record<string, SharedShowSignal>;
    genres: Record<string, number>;
    platforms: Record<string, number>;
    topics: Record<string, number>;
    tips: SharedTipEntry[];
    totalSignals: number;
  };
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), '.data', 'assistant-knowledge.json');
const MAX_USERS = 500;
const MAX_LIST_ITEMS = 12;
const MAX_SHOWS = 100;
const MAX_TIPS = 30;

let storeFilePath = DEFAULT_STORE_PATH;
let cachedStore: KnowledgeStoreData | null = null;

function createEmptyStore(): KnowledgeStoreData {
  return {
    version: 1,
    users: {},
    shared: {
      shows: {},
      genres: {},
      platforms: {},
      topics: {},
      tips: [],
      totalSignals: 0,
    },
  };
}

export function setKnowledgeStorePathForTests(customPath: string | null): void {
  storeFilePath = customPath || DEFAULT_STORE_PATH;
  cachedStore = null;
}

function loadStore(): KnowledgeStoreData {
  if (cachedStore) return cachedStore;
  try {
    if (fs.existsSync(storeFilePath)) {
      const raw = fs.readFileSync(storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<KnowledgeStoreData>;
      if (parsed && typeof parsed === 'object' && parsed.version === 1) {
        cachedStore = {
          version: 1,
          users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
          shared: {
            shows: parsed.shared?.shows && typeof parsed.shared.shows === 'object' ? parsed.shared.shows : {},
            genres: parsed.shared?.genres && typeof parsed.shared.genres === 'object' ? parsed.shared.genres : {},
            platforms: parsed.shared?.platforms && typeof parsed.shared.platforms === 'object' ? parsed.shared.platforms : {},
            topics: parsed.shared?.topics && typeof parsed.shared.topics === 'object' ? parsed.shared.topics : {},
            tips: Array.isArray(parsed.shared?.tips) ? parsed.shared.tips : [],
            totalSignals: typeof parsed.shared?.totalSignals === 'number' ? parsed.shared.totalSignals : 0,
          },
        };
        return cachedStore;
      }
    }
  } catch {
    // Fall back to fresh in-memory store if file is unreadable/corrupt
  }
  cachedStore = createEmptyStore();
  return cachedStore;
}

function saveStore(store: KnowledgeStoreData): void {
  try {
    const dir = path.dirname(storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${storeFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, storeFilePath);
  } catch {
    // Non-fatal in read-only containers; keep in-memory cache working
  }
}

function mergeUnique(existing: string[], additions: string[], max = MAX_LIST_ITEMS): string[] {
  const out = [...existing];
  for (const item of additions) {
    const clean = item.trim();
    if (!clean) continue;
    const idx = out.findIndex((x) => x.toLowerCase() === clean.toLowerCase());
    if (idx >= 0) {
      out.splice(idx, 1);
    }
    out.unshift(clean);
  }
  return out.slice(0, max);
}

function incrementMap(map: Record<string, number>, key: string): void {
  const clean = key.trim();
  if (!clean) return;
  map[clean] = (map[clean] || 0) + 1;
}

function topEntries(map: Record<string, number>, limit = 6): Array<{ name: string; count: number }> {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function sanitizeUserKey(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 120) || 'default';
}

export function getUserKnowledgeProfile(rawUserKey: string): UserKnowledgeProfile | null {
  const store = loadStore();
  const key = sanitizeUserKey(rawUserKey);
  const profile = store.users[key];
  if (!profile) return null;
  return { ...profile };
}

export function clearUserKnowledgeProfile(rawUserKey: string): boolean {
  const store = loadStore();
  const key = sanitizeUserKey(rawUserKey);
  if (!store.users[key]) return false;
  delete store.users[key];
  saveStore(store);
  return true;
}

export function recordConversationLearning(params: {
  userKey: string;
  extracted: ExtractedConversationKnowledge;
  topic: ConversationTopic;
  emotion: UserEmotion;
  recommendedTitles?: string[];
  contributeToShared?: boolean;
}): { profile: UserKnowledgeProfile; sharedUpdated: boolean } {
  const store = loadStore();
  const key = sanitizeUserKey(params.userKey);
  const now = new Date().toISOString();

  // Keep user table bounded
  const userIds = Object.keys(store.users);
  if (!store.users[key] && userIds.length >= MAX_USERS) {
    userIds.sort((a, b) => (store.users[a]?.updatedAt || '').localeCompare(store.users[b]?.updatedAt || ''));
    const oldest = userIds[0];
    if (oldest) delete store.users[oldest];
  }

  const profile = store.users[key] || createEmptyUserProfile(key);
  if (params.extracted.preferredName) {
    profile.preferredName = params.extracted.preferredName;
  }
  if (params.extracted.genresLiked.length) {
    profile.favoriteGenres = mergeUnique(profile.favoriteGenres, params.extracted.genresLiked);
    profile.dislikedGenres = profile.dislikedGenres.filter(
      (g) => !params.extracted.genresLiked.some((l) => l.toLowerCase() === g.toLowerCase())
    );
  }
  if (params.extracted.genresDisliked.length) {
    profile.dislikedGenres = mergeUnique(profile.dislikedGenres, params.extracted.genresDisliked);
  }
  if (params.extracted.platforms.length) {
    profile.favoritePlatforms = mergeUnique(profile.favoritePlatforms, params.extracted.platforms);
  }
  if (params.extracted.languages.length) {
    profile.favoriteLanguages = mergeUnique(profile.favoriteLanguages, params.extracted.languages);
  }
  if (params.extracted.likedShows.length) {
    profile.likedShows = mergeUnique(profile.likedShows, params.extracted.likedShows);
    profile.dislikedShows = profile.dislikedShows.filter(
      (s) => !params.extracted.likedShows.some((l) => l.toLowerCase() === s.toLowerCase())
    );
  }
  if (params.extracted.dislikedShows.length) {
    profile.dislikedShows = mergeUnique(profile.dislikedShows, params.extracted.dislikedShows);
  }
  if (params.extracted.interests.length) {
    profile.interests = mergeUnique(profile.interests, params.extracted.interests);
  }
  if (params.emotion && params.emotion !== 'neutral') {
    profile.recentEmotions = [...profile.recentEmotions, params.emotion].slice(-8);
  }
  profile.lastTopic = params.topic;
  profile.conversationCount += 1;
  profile.updatedAt = now;
  store.users[key] = profile;

  // Anonymized collective knowledge (zero PII, zero personal names/contacts)
  let sharedUpdated = false;
  if (params.contributeToShared !== false) {
    for (const g of params.extracted.genresLiked) {
      incrementMap(store.shared.genres, g);
      store.shared.totalSignals += 1;
      sharedUpdated = true;
    }
    for (const p of params.extracted.platforms) {
      incrementMap(store.shared.platforms, p);
      store.shared.totalSignals += 1;
      sharedUpdated = true;
    }
    for (const interest of params.extracted.interests) {
      incrementMap(store.shared.topics, interest);
      store.shared.totalSignals += 1;
      sharedUpdated = true;
    }
    for (const showTitle of params.extracted.likedShows) {
      const id = showTitle.toLowerCase();
      const meta = getKnownShowMeta(showTitle);
      const current = store.shared.shows[id] || {
        title: showTitle,
        likes: 0,
        mentions: 0,
        genres: meta.genres,
        platforms: meta.platforms,
        lastSeenAt: now,
      };
      current.likes += 1;
      current.mentions += 1;
      current.lastSeenAt = now;
      store.shared.shows[id] = current;
      store.shared.totalSignals += 1;
      sharedUpdated = true;
    }
    for (const recTitle of params.recommendedTitles || []) {
      const id = recTitle.toLowerCase();
      const meta = getKnownShowMeta(recTitle);
      const current = store.shared.shows[id] || {
        title: recTitle,
        likes: 0,
        mentions: 0,
        genres: meta.genres,
        platforms: meta.platforms,
        lastSeenAt: now,
      };
      current.mentions += 1;
      current.lastSeenAt = now;
      store.shared.shows[id] = current;
      sharedUpdated = true;
    }
    if (params.extracted.safeCommunityTip) {
      const cleanTip = scrubPii(params.extracted.safeCommunityTip);
      if (cleanTip.length >= 12) {
        const existingTip = store.shared.tips.find(
          (t) => t.text.toLowerCase() === cleanTip.toLowerCase()
        );
        if (existingTip) {
          existingTip.mentions += 1;
        } else {
          store.shared.tips.unshift({
            text: cleanTip,
            topic: params.topic,
            mentions: 1,
            createdAt: now,
          });
          store.shared.tips = store.shared.tips.slice(0, MAX_TIPS);
        }
        store.shared.totalSignals += 1;
        sharedUpdated = true;
      }
    }

    // Keep shared show table bounded
    const showKeys = Object.keys(store.shared.shows);
    if (showKeys.length > MAX_SHOWS) {
      showKeys.sort(
        (a, b) =>
          (store.shared.shows[a].likes * 2 + store.shared.shows[a].mentions) -
          (store.shared.shows[b].likes * 2 + store.shared.shows[b].mentions)
      );
      for (const dropKey of showKeys.slice(0, showKeys.length - MAX_SHOWS)) {
        delete store.shared.shows[dropKey];
      }
    }
  }

  saveStore(store);
  return { profile: { ...profile }, sharedUpdated };
}

export function getSharedKnowledgeSnapshot(): SharedKnowledgeSnapshot {
  const store = loadStore();
  const popularShows = Object.values(store.shared.shows)
    .sort((a, b) => b.likes * 3 + b.mentions - (a.likes * 3 + a.mentions))
    .slice(0, 8);

  return {
    popularShows,
    topGenres: topEntries(store.shared.genres, 6),
    topPlatforms: topEntries(store.shared.platforms, 6),
    topTopics: topEntries(store.shared.topics, 6),
    communityTips: store.shared.tips.slice(0, 5),
    totalLearnedSignals: store.shared.totalSignals,
  };
}
