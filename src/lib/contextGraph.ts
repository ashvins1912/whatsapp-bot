/**
 * Privacy-safe weighted conversation context graph.
 *
 * Strictly stores ONLY abstract canonical node IDs (topic, emotion, mode,
 * outcome, conclusion) and decayed directed transition weights.
 * Zero raw messages, names, phone numbers, emails, URLs, or secrets are ever
 * accepted or persisted.
 */

export type ContextNodeKind = 'mode' | 'topic' | 'emotion' | 'outcome' | 'conclusion';

export interface ContextNode {
  id: string;
  kind: ContextNodeKind;
  label: string;
  weight: number;
  count: number;
  lastSeenMs: number;
}

export interface ContextEdge {
  from: string;
  to: string;
  weight: number;
  count: number;
  lastSeenMs: number;
}

export interface ContextGraphState {
  version: 1;
  updatedAtMs: number;
  totalInteractions: number;
  nodes: Record<string, ContextNode>;
  edges: Record<string, ContextEdge>;
  recentNodeTrail: string[];
  lastConclusionId: string | null;
}

export interface AbstractTurnEvent {
  mode: 'general' | 'business' | 'self_control';
  topic: string;
  emotion?: string | null;
  outcome:
    | 'answered'
    | 'catalog_matched'
    | 'news_grounded'
    | 'control_applied'
    | 'paused_by_owner'
    | 'auto_reply_paused'
    | 'silent_realistic'
    | 'clarified';
  conclusion?:
    | 'resolved'
    | 'followup_likely'
    | 'closed'
    | 'handed_to_owner'
    | 'policy_updated'
    | 'awaiting_choice';
  timestampMs?: number;
}

export interface ContextPrediction {
  nodeId: string;
  label: string;
  probability: number;
  kind: ContextNodeKind;
}

export interface ContextGraphSnapshot {
  totalInteractions: number;
  summary: string;
  dominantTopic: string | null;
  dominantEmotion: string | null;
  dominantConclusion: string | null;
  responsivenessWeight: number;
  topNodes: Array<{
    id: string;
    kind: ContextNodeKind;
    label: string;
    weight: number;
    count: number;
  }>;
  nextPredictions: ContextPrediction[];
  updatedAt: string | null;
}

const HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000; // 7-day exponential decay
const MAX_NODES = 64;
const MAX_EDGES = 180;
const MAX_TRAIL = 8;
const LAPLACE_ALPHA = 0.35;

const ALLOWED_TOPICS: Record<string, string> = {
  greeting: 'Greeting',
  casual_chat: 'Casual chat',
  wishes: 'Wishes',
  general_knowledge: 'General knowledge',
  india_states: 'India & states',
  international: 'World affairs',
  news: 'Current news',
  ott: 'OTT & entertainment',
  sports: 'Sports',
  weather: 'Weather',
  product_query: 'Product inquiry',
  catalog_add: 'Catalog update',
  pricing: 'Pricing inquiry',
  order_status: 'Order status',
  support: 'Customer support',
  privacy_control: 'Privacy & control',
  encryption: 'Encryption setup',
  feedback: 'Feedback',
  closed_ack: 'Short acknowledgement',
  emoji_only: 'Emoji reaction',
  other: 'General topic',
};

const ALLOWED_EMOTIONS: Record<string, string> = {
  neutral: 'Neutral',
  curious: 'Curious',
  happy: 'Positive',
  grateful: 'Grateful',
  excited: 'Excited',
  frustrated: 'Concerned',
  confused: 'Clarifying',
  urgent: 'Urgent',
  sad: 'Empathetic',
  calm: 'Calm',
};

const ALLOWED_OUTCOMES: Record<string, string> = {
  answered: 'Answered',
  catalog_matched: 'Matched catalog',
  news_grounded: 'Grounded update',
  control_applied: 'Control updated',
  paused_by_owner: 'Yielded to owner',
  auto_reply_paused: 'Auto-reply paused',
  silent_realistic: 'Stayed quiet',
  clarified: 'Asked clarifying detail',
};

const ALLOWED_CONCLUSIONS: Record<string, string> = {
  resolved: 'Topic resolved',
  followup_likely: 'Follow-up likely',
  closed: 'Conversation closed',
  handed_to_owner: 'Owner handling chat',
  policy_updated: 'Settings updated',
  awaiting_choice: 'Awaiting option',
};

const ALLOWED_MODES: Record<string, string> = {
  general: 'General chat',
  business: 'Business assistant',
  self_control: 'Self-chat control',
};

function sanitizeKey(raw: string | null | undefined, dictionary: Record<string, string>, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = String(raw)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_]+/g, '_');
  return Object.prototype.hasOwnProperty.call(dictionary, cleaned) ? cleaned : fallback;
}

/**
 * Maps free-form internal intent/emotion hints into strictly allow-listed abstract tokens.
 * No raw message text can pass through this function.
 */
export function normalizeTopicToken(raw?: string | null): string {
  if (!raw) return 'other';
  const s = raw.toLowerCase();
  if (/(privacy|auto.?reply|takeover|pause|resume)/.test(s)) return 'privacy_control';
  if (/(encrypt|key|cipher|lock)/.test(s)) return 'encryption';
  if (/(ott|movie|series|show|film|netflix|prime|hotstar|entertainment|watch)/.test(s)) return 'ott';
  if (/(news|headline|current|latest|update)/.test(s)) return 'news';
  if (/(india|state|capital|cm|gk|history|geography)/.test(s)) return 'india_states';
  if (/(world|international|country|global)/.test(s)) return 'international';
  if (/(knowledge|fact|science|learn|question|explain)/.test(s)) return 'general_knowledge';
  if (/(catalog|add_product|inventory)/.test(s)) return 'catalog_add';
  if (/(price|pricing|cost|budget|quote|rate)/.test(s)) return 'pricing';
  if (/(order|track|delivery|shipping|shipment)/.test(s)) return 'order_status';
  if (/(product|item|shop|buy|seller|store|catalog_match|google_product)/.test(s)) return 'product_query';
  if (/(wish|birthday|congrats|festival|blessing)/.test(s)) return 'wishes';
  if (/(greet|hello|hi|hey|namaste)/.test(s)) return 'greeting';
  if (/(emoji)/.test(s)) return 'emoji_only';
  if (/(backchannel|closed|ack|thanks_only|ok)/.test(s)) return 'closed_ack';
  if (/(sport|cricket|football|match|score)/.test(s)) return 'sports';
  if (/(weather|rain|temp|forecast)/.test(s)) return 'weather';
  if (/(support|help|issue|complaint|refund|return)/.test(s)) return 'support';
  if (/(feedback|review|rating)/.test(s)) return 'feedback';
  if (/(casual|chat|human|conversation)/.test(s)) return 'casual_chat';
  return sanitizeKey(s, ALLOWED_TOPICS, 'other');
}

export function normalizeEmotionToken(raw?: string | null): string {
  if (!raw) return 'neutral';
  const s = raw.toLowerCase();
  if (/(grate|thank|appreciat|warm|bless)/.test(s)) return 'grateful';
  if (/(excit|thrill|hyped|awesome|love)/.test(s)) return 'excited';
  if (/(happy|joy|cheer|positive|fun|good|delight)/.test(s)) return 'happy';
  if (/(curio|wonder|interest|inquisit|explore)/.test(s)) return 'curious';
  if (/(urgent|asap|quick|hurry|emerg)/.test(s)) return 'urgent';
  if (/(frustrat|angry|upset|annoy|complaint)/.test(s)) return 'frustrated';
  if (/(confus|unsure|unclear|lost)/.test(s)) return 'confused';
  if (/(sad|down|worri|stress|hurt|sorry)/.test(s)) return 'sad';
  if (/(calm|relax|peace)/.test(s)) return 'calm';
  return sanitizeKey(s, ALLOWED_EMOTIONS, 'neutral');
}

export function createEmptyContextGraph(nowMs = Date.now()): ContextGraphState {
  return {
    version: 1,
    updatedAtMs: nowMs,
    totalInteractions: 0,
    nodes: {},
    edges: {},
    recentNodeTrail: [],
    lastConclusionId: null,
  };
}

export function computeDecayFactor(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 1;
  return Math.pow(0.5, elapsedMs / HALF_LIFE_MS);
}

function makeNodeMeta(kind: ContextNodeKind, token: string): { id: string; label: string } {
  const dicts: Record<ContextNodeKind, Record<string, string>> = {
    mode: ALLOWED_MODES,
    topic: ALLOWED_TOPICS,
    emotion: ALLOWED_EMOTIONS,
    outcome: ALLOWED_OUTCOMES,
    conclusion: ALLOWED_CONCLUSIONS,
  };
  const safeToken = sanitizeKey(token, dicts[kind], Object.keys(dicts[kind])[0]);
  return {
    id: `${kind}:${safeToken}`,
    label: dicts[kind][safeToken],
  };
}

function upsertNode(
  state: ContextGraphState,
  kind: ContextNodeKind,
  token: string,
  nowMs: number,
  increment = 1
): string {
  const { id, label } = makeNodeMeta(kind, token);
  const existing = state.nodes[id];
  if (existing) {
    const decayed = existing.weight * computeDecayFactor(nowMs - existing.lastSeenMs);
    existing.weight = Number((decayed + increment).toFixed(4));
    existing.count += 1;
    existing.lastSeenMs = nowMs;
  } else {
    state.nodes[id] = {
      id,
      kind,
      label,
      weight: increment,
      count: 1,
      lastSeenMs: nowMs,
    };
  }
  return id;
}

function upsertEdge(state: ContextGraphState, fromId: string, toId: string, nowMs: number, increment = 1): void {
  if (!fromId || !toId || fromId === toId) return;
  const edgeKey = `${fromId}->${toId}`;
  const existing = state.edges[edgeKey];
  if (existing) {
    const decayed = existing.weight * computeDecayFactor(nowMs - existing.lastSeenMs);
    existing.weight = Number((decayed + increment).toFixed(4));
    existing.count += 1;
    existing.lastSeenMs = nowMs;
  } else {
    state.edges[edgeKey] = {
      from: fromId,
      to: toId,
      weight: increment,
      count: 1,
      lastSeenMs: nowMs,
    };
  }
}

function inferConclusion(event: AbstractTurnEvent): NonNullable<AbstractTurnEvent['conclusion']> {
  if (event.conclusion) return event.conclusion;
  switch (event.outcome) {
    case 'paused_by_owner':
    case 'auto_reply_paused':
      return 'handed_to_owner';
    case 'control_applied':
      return 'policy_updated';
    case 'silent_realistic':
      return 'closed';
    case 'clarified':
      return 'awaiting_choice';
    case 'catalog_matched':
    case 'news_grounded':
      return 'followup_likely';
    default:
      return 'resolved';
  }
}

function pruneGraph(state: ContextGraphState, nowMs: number): void {
  const nodeEntries = Object.values(state.nodes);
  if (nodeEntries.length > MAX_NODES) {
    nodeEntries.sort(
      (a, b) =>
        b.weight * computeDecayFactor(nowMs - b.lastSeenMs) -
        a.weight * computeDecayFactor(nowMs - a.lastSeenMs)
    );
    const keep = new Set(nodeEntries.slice(0, MAX_NODES).map((n) => n.id));
    for (const id of Object.keys(state.nodes)) {
      if (!keep.has(id)) delete state.nodes[id];
    }
    for (const [edgeKey, edge] of Object.entries(state.edges)) {
      if (!keep.has(edge.from) || !keep.has(edge.to)) {
        delete state.edges[edgeKey];
      }
    }
  }

  const edgeEntries = Object.entries(state.edges);
  if (edgeEntries.length > MAX_EDGES) {
    edgeEntries.sort(
      ([, a], [, b]) =>
        b.weight * computeDecayFactor(nowMs - b.lastSeenMs) -
        a.weight * computeDecayFactor(nowMs - a.lastSeenMs)
    );
    const keepEdges = new Set(edgeEntries.slice(0, MAX_EDGES).map(([key]) => key));
    for (const key of Object.keys(state.edges)) {
      if (!keepEdges.has(key)) delete state.edges[key];
    }
  }
}

/**
 * Records an abstract interaction transition in the weighted context graph.
 * Returns a fresh mutated state snapshot suitable for atomic persistence.
 */
export function recordAbstractTurn(
  inputState: ContextGraphState,
  event: AbstractTurnEvent
): ContextGraphState {
  const nowMs = event.timestampMs ?? Date.now();
  const state: ContextGraphState = {
    version: 1,
    updatedAtMs: nowMs,
    totalInteractions: inputState.totalInteractions + 1,
    nodes: Object.fromEntries(Object.entries(inputState.nodes).map(([k, v]) => [k, { ...v }])),
    edges: Object.fromEntries(Object.entries(inputState.edges).map(([k, v]) => [k, { ...v }])),
    recentNodeTrail: [...inputState.recentNodeTrail],
    lastConclusionId: inputState.lastConclusionId,
  };

  const modeId = upsertNode(state, 'mode', event.mode, nowMs, 0.6);
  const topicId = upsertNode(state, 'topic', normalizeTopicToken(event.topic), nowMs, 1.0);
  const emotionId = upsertNode(state, 'emotion', normalizeEmotionToken(event.emotion), nowMs, 0.8);
  const outcomeId = upsertNode(state, 'outcome', event.outcome, nowMs, 0.9);
  const conclusionId = upsertNode(state, 'conclusion', inferConclusion(event), nowMs, 0.9);

  // Intra-turn causal chain: mode -> topic -> emotion -> outcome -> conclusion
  upsertEdge(state, modeId, topicId, nowMs, 0.7);
  upsertEdge(state, topicId, emotionId, nowMs, 0.8);
  upsertEdge(state, emotionId, outcomeId, nowMs, 0.8);
  upsertEdge(state, topicId, outcomeId, nowMs, 1.0);
  upsertEdge(state, outcomeId, conclusionId, nowMs, 1.0);

  // Inter-turn Markov transition from previous topic/conclusion to new topic
  const prevTopic = [...state.recentNodeTrail].reverse().find((id) => id.startsWith('topic:'));
  if (prevTopic && prevTopic !== topicId) {
    upsertEdge(state, prevTopic, topicId, nowMs, 1.0);
  }
  if (state.lastConclusionId && state.lastConclusionId !== topicId) {
    upsertEdge(state, state.lastConclusionId, topicId, nowMs, 0.75);
  }

  state.recentNodeTrail = [...state.recentNodeTrail, topicId, outcomeId].slice(-MAX_TRAIL);
  state.lastConclusionId = conclusionId;
  pruneGraph(state, nowMs);
  return state;
}

/**
 * Predicts the most likely next abstract context nodes using Laplace-smoothed
 * decayed Markov transition probabilities from the most recent topic/conclusion.
 */
export function predictNextContext(
  state: ContextGraphState,
  anchorNodeId?: string | null,
  limit = 3,
  nowMs = Date.now()
): ContextPrediction[] {
  const anchor =
    anchorNodeId && state.nodes[anchorNodeId]
      ? anchorNodeId
      : [...state.recentNodeTrail].reverse().find((id) => id.startsWith('topic:')) ||
        state.lastConclusionId;

  const outgoing: Array<{ node: ContextNode; weight: number }> = [];
  if (anchor) {
    for (const edge of Object.values(state.edges)) {
      if (edge.from !== anchor) continue;
      const target = state.nodes[edge.to];
      if (!target) continue;
      const decayedWeight = edge.weight * computeDecayFactor(nowMs - edge.lastSeenMs);
      if (decayedWeight > 0.01) {
        outgoing.push({ node: target, weight: decayedWeight });
      }
    }
  }

  // Fallback to global decayed topic/conclusion priors when no outgoing edges exist yet
  const candidates =
    outgoing.length > 0
      ? outgoing
      : Object.values(state.nodes)
          .filter((n) => n.kind === 'topic' || n.kind === 'conclusion')
          .map((node) => ({
            node,
            weight: node.weight * computeDecayFactor(nowMs - node.lastSeenMs),
          }));

  if (candidates.length === 0) return [];

  const totalMass = candidates.reduce((acc, item) => acc + item.weight + LAPLACE_ALPHA, 0);
  return candidates
    .map((item) => ({
      nodeId: item.node.id,
      label: item.node.label,
      kind: item.node.kind,
      probability: Number(((item.weight + LAPLACE_ALPHA) / totalMass).toFixed(2)),
    }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, limit);
}

/**
 * Computes an adaptive self-responsiveness weight (0.15..1.0) from observed
 * outcomes: raises slightly for engaged answered/matched turns, softens when
 * owner frequently takes over or messages are mostly closed/emoji acknowledgements.
 */
export function computeResponsivenessWeight(state: ContextGraphState, nowMs = Date.now()): number {
  const w = (id: string) => {
    const n = state.nodes[id];
    return n ? n.weight * computeDecayFactor(nowMs - n.lastSeenMs) : 0;
  };
  const engaged = w('outcome:answered') + w('outcome:catalog_matched') + w('outcome:news_grounded');
  const restraint = w('outcome:paused_by_owner') * 1.15 + w('outcome:silent_realistic') + w('outcome:auto_reply_paused');
  const total = engaged + restraint;
  if (total < 0.01) return 0.72;
  const ratio = (engaged + 1.2) / (total + 2.0);
  return Number(Math.min(0.98, Math.max(0.2, ratio)).toFixed(2));
}

function getDominantLabel(state: ContextGraphState, kind: ContextNodeKind, nowMs: number): string | null {
  let best: ContextNode | null = null;
  let bestWeight = -1;
  for (const node of Object.values(state.nodes)) {
    if (node.kind !== kind) continue;
    const eff = node.weight * computeDecayFactor(nowMs - node.lastSeenMs);
    if (eff > bestWeight) {
      bestWeight = eff;
      best = node;
    }
  }
  return best ? best.label : null;
}

/**
 * Generates a short, privacy-safe summary containing only abstract topics,
 * tone, and outcomes — never personal data or original message text.
 */
export function buildContextGraphSummary(state: ContextGraphState, nowMs = Date.now()): ContextGraphSnapshot {
  const dominantTopic = getDominantLabel(state, 'topic', nowMs);
  const dominantEmotion = getDominantLabel(state, 'emotion', nowMs);
  const dominantConclusion = getDominantLabel(state, 'conclusion', nowMs);
  const responsivenessWeight = computeResponsivenessWeight(state, nowMs);
  const nextPredictions = predictNextContext(state, null, 3, nowMs);

  const topNodes = Object.values(state.nodes)
    .map((n) => ({
      id: n.id,
      kind: n.kind,
      label: n.label,
      weight: Number((n.weight * computeDecayFactor(nowMs - n.lastSeenMs)).toFixed(2)),
      count: n.count,
    }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 8);

  let summary = 'No context signals learned yet. Only abstract topics and outcomes are kept — never raw text.';
  if (state.totalInteractions > 0) {
    const parts: string[] = [];
    parts.push(`${state.totalInteractions} interaction${state.totalInteractions === 1 ? '' : 's'} summarized`);
    if (dominantTopic) parts.push(`main topic: ${dominantTopic}`);
    if (dominantEmotion) parts.push(`tone: ${dominantEmotion}`);
    if (dominantConclusion) parts.push(`result: ${dominantConclusion}`);
    summary = `${parts.join(' · ')}. No original messages or personal data stored.`;
  }

  return {
    totalInteractions: state.totalInteractions,
    summary,
    dominantTopic,
    dominantEmotion,
    dominantConclusion,
    responsivenessWeight,
    topNodes,
    nextPredictions,
    updatedAt: state.totalInteractions > 0 ? new Date(state.updatedAtMs).toISOString() : null,
  };
}
