import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ApiError, api, type PrivacyStatusSnapshot } from '../lib/api';
import {
  PRIVACY_DISCLOSURE_COPY,
  SELF_CHAT_COMMAND_GUIDE,
  evaluateKeyStrength,
} from '../lib/privacyCrypto';

export function PrivacyEncryptionPanel() {
  const [status, setStatus] = useState<PrivacyStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const strength = evaluateKeyStrength(passphrase);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPrivacySettings();
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load privacy settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function patchSettings(patch: {
    autoReplyEnabled?: boolean;
    autoPauseOnOwnerReply?: boolean;
    ownerTakeoverCooldownMinutes?: number;
    zeroPlaintextLogs?: boolean;
  }) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updatePrivacySettings(patch);
      setStatus(res.status);
      setNotice('Privacy & auto-reply settings updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveKey(e: FormEvent) {
    e.preventDefault();
    if (!strength.acceptable) {
      setError(strength.suggestions[0] || 'Choose a stronger passphrase (8+ characters).');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.setPrivacyEncryptionKey(passphrase);
      setStatus(res.status);
      setPassphrase('');
      setShowKey(false);
      setNotice(
        `AES-256-GCM key active (ID ${res.status.encryption.fingerprint}). Your raw passphrase was cleared from the form and never saved.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not activate encryption key.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.clearPrivacyEncryptionKey();
      setStatus(res.status);
      setNotice('Custom encryption key removed from active memory.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not clear encryption key.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestRoundtrip() {
    setError(null);
    setNotice(null);
    try {
      const res = await api.testPrivacyEncryptionRoundtrip();
      if (res.ok) {
        setNotice(
          `Encryption check passed · ${res.algorithm} (ID ${res.fingerprint}, ~${res.grover_margin_bits}-bit post-quantum margin).`
        );
      } else {
        setError('Encryption verification did not match.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Activate an encryption key first.');
    }
  }

  async function handleResumeChat(scopeKey: string, contactKey: string) {
    setError(null);
    try {
      const res = await api.updateChatTakeover({
        action: 'resume',
        scope_key: scopeKey,
        contact_key: contactKey,
      });
      setStatus(res.status);
      setNotice(`Resumed bot replies for ${contactKey}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not resume chat.');
    }
  }

  function handleCopyCommand(cmd: string) {
    void navigator.clipboard?.writeText(cmd).then(() => {
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd(null), 1500);
    });
  }

  if (loading && !status) {
    return <div className="h-48 rounded-xl border border-slate-200 bg-white animate-pulse" />;
  }

  return (
    <section
      aria-label="Privacy, self-chat control, and end-to-end encryption"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-start gap-2.5">
          <Lock className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
              Privacy, Self-Chat Control &amp; End-to-End Encryption
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              {PRIVACY_DISCLOSURE_COPY.policyCompliance}
            </p>
          </div>
        </div>
        {status && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void patchSettings({ autoReplyEnabled: !status.autoReplyEnabled })}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold cursor-pointer shrink-0 transition-colors ${
              status.autoReplyEnabled
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200'
            }`}
          >
            {status.autoReplyEnabled ? (
              <>
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                <span>Auto-Reply ON</span>
              </>
            ) : (
              <>
                <PauseCircle className="h-4 w-4" aria-hidden="true" />
                <span>Auto-Reply Paused</span>
              </>
            )}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* Privacy Pillars */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {PRIVACY_DISCLOSURE_COPY.pillars.map((p) => (
          <div key={p.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>{p.title}</span>
            </div>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">{p.description}</p>
          </div>
        ))}
      </div>

      {/* Controls Grid */}
      {status && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={status.autoPauseOnOwnerReply}
              disabled={saving}
              onChange={(e) => void patchSettings({ autoPauseOnOwnerReply: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-emerald-600"
            />
            <span className="text-xs">
              <span className="font-semibold text-slate-900 block">Yield when I reply</span>
              <span className="text-slate-500">Stop bot replies in any chat where you respond.</span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={status.zeroPlaintextLogs}
              disabled={saving}
              onChange={(e) => void patchSettings({ zeroPlaintextLogs: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-emerald-600"
            />
            <span className="text-xs">
              <span className="font-semibold text-slate-900 block">Minimize stored previews</span>
              <span className="text-slate-500">Keep secrets redacted and avoid saving raw passphrases.</span>
            </span>
          </label>

          <label className="block rounded-lg border border-slate-200 p-3 space-y-1">
            <span className="text-xs font-semibold text-slate-900 block">Owner-reply pause window</span>
            <select
              value={status.ownerTakeoverCooldownMinutes}
              disabled={saving}
              onChange={(e) =>
                void patchSettings({ ownerTakeoverCooldownMinutes: Number(e.target.value) })
              }
              className="w-full min-h-[36px] rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
            >
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour (recommended)</option>
              <option value={240}>4 hours</option>
              <option value={1440}>24 hours</option>
            </select>
          </label>
        </div>
      )}

      {/* AES-256-GCM Custom Key Form */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
              End-to-End Encryption Key (AES-256-GCM + PBKDF2-SHA256)
            </h3>
          </div>
          {status?.encryption.enabled && (
            <span className="text-[11px] font-mono font-semibold text-emerald-800">
              {status.encryption.unlocked ? 'LOCK ACTIVE' : 'KEY LOCKED'} · ID {status.encryption.fingerprint}
            </span>
          )}
        </div>

        <form onSubmit={handleSaveKey} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <input
              type={showKey ? 'text' : 'password'}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter strong encryption passphrase (min 8 chars)"
              aria-label="Encryption passphrase"
              autoComplete="new-password"
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3.5 pr-16 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <button
            type="submit"
            disabled={saving || !passphrase}
            className="min-h-[42px] rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {status?.encryption.enabled ? 'Rotate Key' : 'Activate Key'}
          </button>
          {status?.encryption.enabled && (
            <>
              <button
                type="button"
                disabled={saving || !status.encryption.unlocked}
                onClick={() => void handleTestRoundtrip()}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                Verify Lock
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClearKey()}
                aria-label="Clear active encryption key"
                className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          )}
        </form>

        {passphrase && (
          <div className="space-y-1">
            <div className="grid grid-cols-4 gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((step) => (
                <div
                  key={step}
                  className={`h-1 rounded-full ${
                    strength.score >= step
                      ? strength.score >= 3
                        ? 'bg-emerald-600'
                        : 'bg-amber-500'
                      : 'bg-slate-200'
                  }`}
                />
              ))}
            </div>
            <p className="text-[11px] text-slate-600">
              Strength: <span className="font-semibold text-slate-900">{strength.label}</span> · ~{strength.estimatedBits}-bit classical / ~{strength.groverMarginBits}-bit post-quantum Grover margin
              {strength.suggestions[0] ? ` · ${strength.suggestions[0]}` : ''}
            </p>
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          Your raw passphrase is never stored on disk or echoed back. Only a derived SHA-256 verification fingerprint stays saved while the derived 256-bit key lives in active server memory.
        </p>
      </div>

      {/* Self-Chat Control Commands */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-slate-900">
          Self-Chat Quick Commands (WhatsApp &ldquo;Message yourself&rdquo; or Assistant Chat)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {SELF_CHAT_COMMAND_GUIDE.map((item) => (
            <button
              key={item.command}
              type="button"
              onClick={() => handleCopyCommand(item.command)}
              className="text-left rounded-lg border border-slate-200 bg-white px-3 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="min-w-0">
                <code className="text-[11px] font-mono font-semibold text-emerald-800 block truncate">
                  {item.command}
                </code>
                <span className="text-[11px] text-slate-500 block truncate">
                  {item.description}
                </span>
              </span>
              {copiedCmd === item.command ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Active Paused Chats */}
      {status && status.pausedChats.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <h3 className="text-xs font-semibold text-slate-900">
            Paused Conversations ({status.pausedChats.length})
          </h3>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 overflow-hidden">
            {status.pausedChats.map((c) => (
              <li
                key={`${c.scopeKey}:${c.contactKey}`}
                className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-slate-900 truncate block">
                    {c.contactKey}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {c.reason === 'owner_replied' ? 'Paused after your reply' : 'Manually paused'} · until{' '}
                    {new Date(c.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleResumeChat(c.scopeKey, c.contactKey)}
                  className="min-h-[32px] rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer shrink-0"
                >
                  Resume
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
