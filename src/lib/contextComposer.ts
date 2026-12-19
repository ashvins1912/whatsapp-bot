/**
 * Pure algorithmic context composition, negation detection, paraphrase similarity,
 * confidence calibration, and post-generation grounding verification.
 *
 * Zero external dependencies — safe in both browser and Node.js.
 */

import type { ConversationTurn } from './conversationalAssistant';

const STOP_WORDS = new Set([
  'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'a', 'an', 'and',
  'or', 'but', 'if', 'then', 'else', 'of', 'at', 'by', 'for', 'with', 'about', 'to',
  'from', 'in', 'on', 'into', 'this', 'that', 'these', 'those', 'it', 'its', 'me',
  'my', 'your', 'you', 'we', 'our', 'i', 'he', 'she', 'they', 'them', 'do', 'does',
  'did', 'have', 'has', 'had', 'can', 'could', 'would', 'should', 'will', 'just',
  'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'mein', 'me', 'par', 'aur', 'ya',
  'bhi', 'hi', 'ho', 'toh', 'tha', 'thi', 'the', 'ek', 'kya', 'kuch',
]);

const NEGATION_TOKENS = new Set([
  'not', 'no', 'never', 'none', 'nothing', 'neither', 'nor', 'without', 'hardly',
  'barely', 'dont', "don't", 'didnt', "didn't", 'doesnt', "doesn't", 'isnt', "isn't",
  'arent', "aren't", 'wasnt', "wasn't", 'wont', "won't", 'cant', "can't", 'shouldnt',
  "shouldn't", 'nahi', 'nahin', 'nai', 'na', 'mat', 'bina', 'bilkul', 'anymore',
]);

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const PRICE_RE = /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s*\d[\d,]*(?:\.\d{1,2})?/gi;

export interface TurnSelectionOptions {
  maxTurns?: number;
  maxChars?: number;
  guaranteedRecent?: number;
  recencyHalfLifeTurns?: number;
}

export interface ReplyGroundingAudit {
  safeText: string;
  score: number; // 0..1
  unverifiedUrlsRemoved: string[];
  unverifiedPriceCount: number;
  flagged: boolean;
}

export interface CalibratedConfidenceInput {
  analyzerScore: number;
  groundingScore: number;
  matchConfidence?: number;
  graphResponsivenessWeight?: number;
}

function tokenizeContent(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function charTrigrams(text: string): Set<string> {
  const norm = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const grams = new Set<string>();
  if (norm.length < 3) {
    if (norm) grams.add(norm);
    return grams;
  }
  for (let i = 0; i <= norm.length - 3; i++) {
    grams.add(norm.slice(i, i + 3));
  }
  return grams;
}

/**
 * Combined token Jaccard + character trigram Dice similarity (0..1).
 * Catches both exact repeats and light paraphrases across English/Hinglish/Hindi.
 */
export function computeParaphraseSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeContent(a));
  const setB = new Set(tokenizeContent(b));
  let jaccard = 0;
  if (setA.size > 0 && setB.size > 0) {
    let inter = 0;
    for (const tok of setA) {
      if (setB.has(tok)) inter++;
    }
    jaccard = inter / (setA.size + setB.size - inter);
  }

  const triA = charTrigrams(a);
  const triB = charTrigrams(b);
  let dice = 0;
  if (triA.size > 0 && triB.size > 0) {
    let inter = 0;
    for (const g of triA) {
      if (triB.has(g)) inter++;
    }
    dice = (2 * inter) / (triA.size + triB.size);
  }

  return Number(Math.max(0, Math.min(1, jaccard * 0.55 + dice * 0.45)).toFixed(3));
}

/**
 * Checks whether a matched cue (e.g. "order issue" or "stressed") is negated
 * inside a short local window before or immediately after the term (English + Hinglish).
 * Example: "no order issue, just saying hi" -> true.
 */
export function hasNegatedCue(rawText: string, cuePattern: RegExp): boolean {
  const text = rawText.trim().toLowerCase();
  if (!text) return false;
  const flags = cuePattern.flags.includes('g') ? cuePattern.flags : `${cuePattern.flags}g`;
  const matcher = new RegExp(cuePattern.source, flags);

  let foundAny = false;
  let allNegated = true;
  let m: RegExpExecArray | null;
  while ((m = matcher.exec(text)) !== null) {
    foundAny = true;
    const matchIndex = m.index;
    const matchEnd = matchIndex + m[0].length;
    const beforeWords = text
      .slice(Math.max(0, matchIndex - 32), matchIndex)
      .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(-3);
    const afterWords = text
      .slice(matchEnd, Math.min(text.length, matchEnd + 24))
      .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 3);

    const negatedBefore = beforeWords.some((w) => NEGATION_TOKENS.has(w));
    const negatedAfter = afterWords
      .slice(0, 2)
      .some((w) => w === 'nahi' || w === 'nahin' || w === 'anymore');

    if (!negatedBefore && !negatedAfter) {
      allNegated = false;
      break;
    }
  }

  return foundAny && allNegated;
}

/**
 * Hybrid BM25-lite lexical-relevance + exponential-recency turn selector.
 * Always keeps the latest turns in chronological order, and uses remaining
 * token budget to pull in the most topically relevant earlier turns.
 */
export function selectRelevantTurns(
  turns: ConversationTurn[] | undefined,
  query: string,
  options: TurnSelectionOptions = {}
): ConversationTurn[] {
  const list = turns || [];
  if (list.length === 0) return [];

  const maxTurns = options.maxTurns ?? 10;
  const maxChars = options.maxChars ?? 2400;
  const guaranteedRecent = Math.min(options.guaranteedRecent ?? 4, maxTurns, list.length);
  const halfLife = options.recencyHalfLifeTurns ?? 6;

  const queryTokens = tokenizeContent(query);
  const querySet = new Set(queryTokens);

  // Build simple document frequency map for IDF weighting across turns
  const docFreq = new Map<string, number>();
  const turnTokens = list.map((t) => {
    const toks = tokenizeContent(t.text);
    const uniq = new Set(toks);
    for (const u of uniq) {
      docFreq.set(u, (docFreq.get(u) || 0) + 1);
    }
    return toks;
  });

  const avgLen =
    turnTokens.reduce((acc, toks) => acc + toks.length, 0) / Math.max(1, turnTokens.length);
  const k1 = 1.2;
  const b = 0.75;
  const N = list.length;

  const chosen = new Set<number>();
  let usedChars = 0;

  // Step 1: guarantee latest turns in reverse order so immediate context stays intact
  for (let idx = list.length - 1; idx >= Math.max(0, list.length - guaranteedRecent); idx--) {
    const len = list[idx].text.length;
    if (usedChars + len <= maxChars || chosen.size === 0) {
      chosen.add(idx);
      usedChars += len;
    }
  }

  // Step 2: score remaining older turns by BM25-lite + exponential recency decay
  const scored: Array<{ idx: number; score: number }> = [];
  for (let idx = 0; idx < list.length - guaranteedRecent; idx++) {
    const distance = list.length - 1 - idx;
    const recency = Math.pow(0.5, distance / halfLife);
    const toks = turnTokens[idx];
    let bm25 = 0;
    if (querySet.size > 0 && toks.length > 0) {
      const tfMap = new Map<string, number>();
      for (const tok of toks) {
        if (querySet.has(tok)) tfMap.set(tok, (tfMap.get(tok) || 0) + 1);
      }
      for (const [term, tf] of tfMap.entries()) {
        const df = docFreq.get(term) || 1;
        const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
        const norm = tf + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)));
        bm25 += idf * ((tf * (k1 + 1)) / norm);
      }
    }
    const roleBoost = list[idx].role === 'user' ? 0.08 : 0;
    scored.push({ idx, score: recency * 0.45 + Math.min(2.5, bm25) * 0.5 + roleBoost });
  }

  scored.sort((a, b) => b.score - a.score);
  for (const item of scored) {
    if (chosen.size >= maxTurns) break;
    const len = list[item.idx].text.length;
    if (usedChars + len > maxChars) continue;
    chosen.add(item.idx);
    usedChars += len;
  }

  // Return in original chronological order
  return [...chosen].sort((a, b) => a - b).map((i) => list[i]);
}

function normalizeUrlForAllowlist(url: string): string {
  return url.trim().replace(/[.,;!?]+$/, '').toLowerCase();
}

function normalizeDigits(priceStr: string): string {
  return priceStr.replace(/[^\d.]/g, '');
}

/**
 * Post-generation grounding verifier:
 * - Removes any fabricated HTTP(S) URLs not present in verifiedSourceText/allowedUrls.
 * - Counts unverified currency price mentions when strictPriceCheck is enabled.
 */
export function auditReplyGrounding(
  candidate: string,
  options: {
    verifiedSourceText?: string;
    allowedUrls?: string[];
    strictPriceCheck?: boolean;
  } = {}
): ReplyGroundingAudit {
  const verifiedSource = options.verifiedSourceText || '';
  const allowedUrlSet = new Set<string>();
  for (const u of options.allowedUrls || []) {
    allowedUrlSet.add(normalizeUrlForAllowlist(u));
  }
  const sourceUrls = verifiedSource.match(URL_RE) || [];
  for (const u of sourceUrls) {
    allowedUrlSet.add(normalizeUrlForAllowlist(u));
  }

  const unverifiedUrlsRemoved: string[] = [];
  const safeText = candidate
    .replace(URL_RE, (found) => {
      const clean = normalizeUrlForAllowlist(found);
      if (allowedUrlSet.has(clean)) return found;
      unverifiedUrlsRemoved.push(found);
      return '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  let unverifiedPriceCount = 0;
  if (options.strictPriceCheck) {
    const allowedPrices = new Set((verifiedSource.match(PRICE_RE) || []).map(normalizeDigits));
    const replyPrices = safeText.match(PRICE_RE) || [];
    for (const rp of replyPrices) {
      if (!allowedPrices.has(normalizeDigits(rp))) {
        unverifiedPriceCount += 1;
      }
    }
  }

  const penalty =
    unverifiedUrlsRemoved.length * 0.25 +
    unverifiedPriceCount * 0.2;
  const score = Number(Math.max(0.1, Math.min(1, 0.96 - penalty)).toFixed(3));
  return {
    safeText,
    score,
    unverifiedUrlsRemoved,
    unverifiedPriceCount,
    flagged: unverifiedUrlsRemoved.length > 0 || unverifiedPriceCount > 0,
  };
}

/**
 * Calibrates overall reply confidence by combining analyzer weight, grounding
 * score, matcher confidence, and the learned context-graph responsiveness prior.
 */
export function calibrateDecisionConfidence(input: CalibratedConfidenceInput): number {
  const analyzer = Math.max(0, Math.min(1, input.analyzerScore));
  const grounding = Math.max(0, Math.min(1, input.groundingScore));
  const matcher = Math.max(0, Math.min(1, input.matchConfidence ?? analyzer));
  const graphPrior = Math.max(0.2, Math.min(0.98, input.graphResponsivenessWeight ?? 0.72));

  const fused =
    analyzer * 0.38 +
    grounding * 0.30 +
    matcher * 0.22 +
    graphPrior * 0.10;
  return Number(Math.max(0, Math.min(1, fused)).toFixed(3));
}
