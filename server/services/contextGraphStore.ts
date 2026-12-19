import fs from 'node:fs';
import path from 'node:path';
import {
  buildContextGraphSummary,
  createEmptyContextGraph,
  recordAbstractTurn,
  type AbstractTurnEvent,
  type ContextGraphSnapshot,
  type ContextGraphState,
} from '../../src/lib/contextGraph';

interface ContextGraphStoreFile {
  version: 1;
  tenants: Record<string, ContextGraphState>;
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), '.data', 'context-graph.json');
let storePath = DEFAULT_STORE_PATH;
let memoryCache: ContextGraphStoreFile | null = null;
let lastLoadedMtimeMs = -1;

export function setContextGraphStorePathForTests(nextPath: string | null): void {
  storePath = nextPath || DEFAULT_STORE_PATH;
  memoryCache = null;
  lastLoadedMtimeMs = -1;
}

function emptyFile(): ContextGraphStoreFile {
  return { version: 1, tenants: {} };
}

function loadStore(): ContextGraphStoreFile {
  try {
    if (!fs.existsSync(storePath)) {
      memoryCache = emptyFile();
      lastLoadedMtimeMs = -1;
      return memoryCache;
    }
    const stat = fs.statSync(storePath);
    if (memoryCache && stat.mtimeMs === lastLoadedMtimeMs) {
      return memoryCache;
    }
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ContextGraphStoreFile>;
    const normalized: ContextGraphStoreFile = {
      version: 1,
      tenants: parsed && typeof parsed.tenants === 'object' && parsed.tenants ? parsed.tenants : {},
    };
    memoryCache = normalized;
    lastLoadedMtimeMs = stat.mtimeMs;
    return normalized;
  } catch {
    memoryCache = emptyFile();
    lastLoadedMtimeMs = -1;
    return memoryCache;
  }
}

function saveStoreAtomic(data: ContextGraphStoreFile): void {
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
  try {
    lastLoadedMtimeMs = fs.statSync(storePath).mtimeMs;
  } catch {
    lastLoadedMtimeMs = -1;
  }
  memoryCache = data;
}

function getTenantState(data: ContextGraphStoreFile, tenantKey: string): ContextGraphState {
  const existing = data.tenants[tenantKey];
  if (existing && typeof existing === 'object' && existing.nodes && existing.edges) {
    return existing;
  }
  return createEmptyContextGraph();
}

/**
 * Records strictly abstract interaction signals (mode, topic, emotion, outcome, conclusion).
 * Raw user/assistant text, names, phone numbers, and secrets are NEVER accepted here.
 */
const MAX_TENANTS = 300;

export function recordContextTransition(
  tenantKey: string,
  event: AbstractTurnEvent
): ContextGraphSnapshot {
  const data = loadStore();
  if (!data.tenants[tenantKey]) {
    const keys = Object.keys(data.tenants);
    if (keys.length >= MAX_TENANTS) {
      keys.sort((a, b) => (data.tenants[a]?.updatedAtMs || 0) - (data.tenants[b]?.updatedAtMs || 0));
      if (keys[0]) delete data.tenants[keys[0]];
    }
  }
  const current = getTenantState(data, tenantKey);
  const next = recordAbstractTurn(current, event);
  data.tenants[tenantKey] = next;
  saveStoreAtomic(data);
  return buildContextGraphSummary(next, event.timestampMs ?? Date.now());
}

export function getContextGraphSnapshot(tenantKey: string, nowMs = Date.now()): ContextGraphSnapshot {
  const data = loadStore();
  const current = getTenantState(data, tenantKey);
  return buildContextGraphSummary(current, nowMs);
}

export function clearTenantContextGraph(tenantKey: string): ContextGraphSnapshot {
  const data = loadStore();
  delete data.tenants[tenantKey];
  saveStoreAtomic(data);
  return buildContextGraphSummary(createEmptyContextGraph());
}

export function clearTenantContextGraphForTests(tenantKey: string): void {
  const data = loadStore();
  delete data.tenants[tenantKey];
  if (fs.existsSync(storePath)) {
    saveStoreAtomic(data);
  }
}
