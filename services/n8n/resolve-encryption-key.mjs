// Resolve the key before invoking any n8n CLI. The selected key is returned
// only through a private pipe to the entrypoint; never written to logs or disk.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function validKey(value) {
  return typeof value === 'string' && value.trim().length > 0 && !/[\r\n\0]/.test(value);
}

export function readPersistedKey(directory) {
  const path = join(directory, 'config');
  let stat;
  try { stat = lstatSync(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot inspect persistent n8n settings.');
    // A missing config on an existing data volume is not a fresh instance.
    let entries;
    try { entries = readdirSync(directory); }
    catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw new Error('Cannot inspect persistent n8n data directory.');
    }
    if (entries.some(name => name.startsWith('database.sqlite') || name === '.relaywa-workflow-sha256' || name === '.relaywa-workflow-sha256.tmp')) {
      throw new Error('Existing n8n database/workflow state has no config. Restore the original config/key from backup; do not create a new key.');
    }
    return undefined;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024*1024) {
    throw new Error('Invalid persistent n8n config file. Restore the original config from backup.');
  }
  let config;
  try { config = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot parse persistent n8n config. Restore the original config from backup.'); }
  if (!config || !validKey(config.encryptionKey)) {
    throw new Error('Persistent n8n config is missing a valid encryption key. Restore the original config from backup.');
  }
  return config.encryptionKey;
}

export function resolveEncryptionKey({ directory, configured, policy = 'strict' }) {
  if (!['strict', 'preserve-existing'].includes(policy)) throw new Error('Invalid RELAYWA_N8N_KEY_POLICY.');
  if (configured !== undefined && configured !== '' && !validKey(configured)) {
    throw new Error('Invalid N8N_ENCRYPTION_KEY format.');
  }
  const persisted = readPersistedKey(directory);
  if (persisted === undefined) {
    if (!validKey(configured)) throw new Error('Fresh n8n installation requires N8N_ENCRYPTION_KEY.');
    return { key: configured, recovered: false };
  }
  if (configured === persisted) return { key: persisted, recovered: false };
  if (policy === 'preserve-existing') return { key: persisted, recovered: true };
  throw new Error('N8N_ENCRYPTION_KEY does not match persistent n8n settings. Restore the original key; never delete or overwrite the volume.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.N8N_USER_FOLDER && process.env.N8N_USER_FOLDER.replace(/\/+$/, '') !== '/home/node') {
      throw new Error('Unsupported N8N_USER_FOLDER: RelayWA mounts persistent data at /home/node/.n8n.');
    }
    if (process.env.N8N_ENCRYPTION_KEY_FILE) throw new Error('N8N_ENCRYPTION_KEY_FILE is not supported by this entrypoint; use the configured environment key.');
    const selected = resolveEncryptionKey({
      directory: '/home/node/.n8n',
      configured: process.env.N8N_ENCRYPTION_KEY,
      policy: process.env.RELAYWA_N8N_KEY_POLICY || 'strict',
    });
    if (selected.recovered) {
      console.error('RelayWA n8n: configured key differs or is absent; preserving the original persistent key. No settings or credentials changed. Sync your local .env with scripts/repair-n8n-key.py.');
    }
    process.stdout.write(selected.key);
  } catch (error) {
    console.error('RelayWA n8n startup blocked: ' + error.message);
    process.exitCode = 1;
  }
}
