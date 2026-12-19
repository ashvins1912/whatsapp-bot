import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  Trash2,
  UserCheck,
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
  const [assignPhone, setAssignPhone] = useState('');
  const [assignMode, setAssignMode] = useState<'new_only' | 'reply_and_new'>('reply_and_new');
  const [assignScope, setAssignScope] = useState('');
  const [devices, setDevices] = useState<Array<{ slug: string; label: string }>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const strength = evaluateKeyStrength(passphrase);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, devRes] = await Promise.all([
        api.getPrivacySettings(),
        api.listDevices().catch(() => ({ devices: [], gowa_mode: 'sandbox' as const })),
      ]);
      setStatus(res.status);
      const waDevices = (Array.isArray(devRes?.devices) ? devRes.devices : [])
        .filter((d) => Boolean(d.gowa_device_id))
        .map((d) => ({
          slug: String(d.gowa_device_id),
          label: d.phone_number
            ? `${d.phone_number} (${d.channel_type})`
            : String(d.channel_summary?.widget_title || d.gowa_device_id),
        }));
      setDevices(waDevices);
      setAssignScope((prev) => prev || waDevices[0]?.slug || 'assistant');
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
    autoAssignUnansweredEnabled?: boolean;
    autoAssignAfterMinutes?: number;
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

  async function handleAssignBot(e: FormEvent) {
    e.preventDefault();
    const digits = assignPhone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      setError('Enter a valid contact phone number (7–15 digits, include country code).');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.assignBotToChat({
        action: assignMode === 'reply_and_new' ? 'reply_now' : 'assign',
        scope_key: assignScope || 'assistant',
        contact_key: digits,
        mode: assignMode,
      });
      setStatus(res.status);
      setAssignPhone('');
      if (assignMode === 'reply_and_new') {
        setNotice(
          res.result?.replied
            ? `Bot assigned to +${digits} and replied to their waiting message.`
            : `Bot assigned to +${digits}. It will handle new messages automatically (no waiting message to reply to yet).`
        );
      } else {
        setNotice(`Bot assigned to +${digits} for upcoming new messages.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not assign bot to contact.');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickAssignAction(payload: {
    action: 'assign' | 'unassign' | 'reply_now' | 'assign_all';
    scope_key?: string;
    contact_key?: string;
  }) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.assignBotToChat(payload);
      setStatus(res.status);
      if (payload.action === 'unassign') {
        setNotice(`Bot unassigned from +${payload.contact_key}. You have control again.`);
      } else if (payload.action === 'assign_all') {
        setNotice(
          res.batch && res.batch.totalWaiting > 0
            ? `Assigned bot to ${res.batch.processed} waiting chat(s); sent ${res.batch.repliedCount} immediate reply(s).`
            : 'No unanswered chats are waiting right now.'
        );
      } else if (payload.action === 'reply_now') {
        setNotice(
          res.result?.replied
            ? `Bot replied to +${payload.contact_key} and took over new messages.`
            : `Bot assigned to +${payload.contact_key} for upcoming messages.`
        );
      } else {
        setNotice(`Bot assigned to +${payload.contact_key} for new messages only.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update bot assignment.');
    } finally {
      setSaving(false);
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

      {/* Bot Assignment & Auto-Assign Unanswered Chats */}
      {status && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start gap-2">
              <Bot className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
                  Bot Handoff &amp; Auto-Assign Unanswered Chats
                </h3>
                <p className="text-[11px] text-slate-600">
                  Assign the bot to a specific number (seen message or new messages only), or let it step in automatically if you haven&apos;t replied.
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={status.autoAssignUnansweredEnabled}
                disabled={saving}
                onChange={(e) =>
                  void patchSettings({ autoAssignUnansweredEnabled: e.target.checked })
                }
                className="h-4 w-4 accent-emerald-600"
              />
              <span>Auto-assign if no reply</span>
            </label>
          </div>

          {status.autoAssignUnansweredEnabled && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Clock className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span className="text-slate-600">Assign unanswered chats to bot after</span>
              <select
                aria-label="Auto-assign delay"
                value={status.autoAssignAfterMinutes}
                disabled={saving}
                onChange={(e) =>
                  void patchSettings({ autoAssignAfterMinutes: Number(e.target.value) })
                }
                className="min-h-[32px] rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800"
              >
                <option value={1}>1 minute</option>
                <option value={2}>2 minutes</option>
                <option value={5}>5 minutes (recommended)</option>
                <option value={10}>10 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={60}>1 hour</option>
              </select>
            </div>
          )}

          <form onSubmit={handleAssignBot} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="tel"
              value={assignPhone}
              onChange={(e) => setAssignPhone(e.target.value)}
              placeholder="+919876543210"
              aria-label="Contact number to assign bot"
              className="sm:col-span-4 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
            />
            <select
              aria-label="Bot reply mode"
              value={assignMode}
              onChange={(e) =>
                setAssignMode(e.target.value === 'new_only' ? 'new_only' : 'reply_and_new')
              }
              className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
            >
              <option value="reply_and_new">Reply to seen + new</option>
              <option value="new_only">New messages only</option>
            </select>
            {devices.length > 0 ? (
              <select
                aria-label="WhatsApp channel for assignment"
                value={assignScope}
                onChange={(e) => setAssignScope(e.target.value)}
                className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
              >
                {devices.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.label}
                  </option>
                ))}
              </select>
            ) : (
              <div className="sm:col-span-3 flex items-center rounded-lg border border-dashed border-slate-300 bg-white/70 px-3 text-[11px] text-slate-500">
                Assistant / default channel
              </div>
            )}
            <button
              type="submit"
              disabled={saving || !assignPhone.trim()}
              className="sm:col-span-2 min-h-[40px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              Assign Bot
            </button>
          </form>

          {status.waitingChats.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-800">
                  Waiting for Reply ({status.waitingChats.length})
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleQuickAssignAction({ action: 'assign_all' })}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Assign all to bot
                </button>
              </div>
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white overflow-hidden">
                {status.waitingChats.map((w) => (
                  <li
                    key={`${w.scopeKey}:${w.contactKey}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-900">
                        +{w.contactKey.replace(/^\+/, '')}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-500">
                        {w.messageCount} msg · waiting since{' '}
                        {new Date(w.waitingSince).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void handleQuickAssignAction({
                            action: 'reply_now',
                            scope_key: w.scopeKey,
                            contact_key: w.contactKey,
                          })
                        }
                        className="min-h-[30px] rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        Reply Now
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void handleQuickAssignAction({
                            action: 'assign',
                            scope_key: w.scopeKey,
                            contact_key: w.contactKey,
                          })
                        }
                        className="min-h-[30px] rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        New Only
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {status.assignedChats.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
                <UserCheck className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>Assigned to Bot ({status.assignedChats.length})</span>
              </div>
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white overflow-hidden">
                {status.assignedChats.map((a) => (
                  <li
                    key={`${a.scopeKey}:${a.contactKey}`}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-900">
                        +{a.contactKey.replace(/^\+/, '')}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-500">
                        {a.mode === 'reply_and_new' ? 'Seen + new' : 'New messages only'}
                        {a.assignedBy === 'auto_timeout' ? ' · Auto-assigned' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        void handleQuickAssignAction({
                          action: 'unassign',
                          scope_key: a.scopeKey,
                          contact_key: a.contactKey,
                        })
                      }
                      className="min-h-[30px] rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                    >
                      Hand Back
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
