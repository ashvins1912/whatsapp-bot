import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileKey2,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ApiError,
  api,
  type DbSslConfigResponse,
  type DbSslSecurityLevel,
} from '../lib/api';

const SECURITY_LEVEL_OPTIONS: Array<{
  value: DbSslSecurityLevel;
  label: string;
  summary: string;
}> = [
  {
    value: 'auto',
    label: 'Auto (Recommended)',
    summary: 'Uses Verify Full automatically whenever certificates exist, or follows deployment env.',
  },
  {
    value: 'verify-full',
    label: 'Verify Full (Strict CA + Hostname)',
    summary: 'Highest protection: validates TLS, trusted X.509 CA chain, and database hostname.',
  },
  {
    value: 'verify-ca',
    label: 'Verify CA Only',
    summary: 'Validates TLS and trusted CA chain while allowing private IP or proxy hostnames.',
  },
  {
    value: 'require',
    label: 'Require Encrypted TLS',
    summary: 'Encrypts database traffic in transit without enforcing CA chain validation.',
  },
  {
    value: 'disable',
    label: 'Disable SSL',
    summary: 'Plaintext connection. Use only on trusted localhost or isolated internal Docker networks.',
  },
];

const EFFECTIVE_MODE_LABELS: Record<DbSslConfigResponse['effective_mode'], string> = {
  'verify-full': 'Verify Full (CA + Hostname)',
  'verify-ca': 'Verify CA Chain',
  require: 'Require Encrypted TLS',
  disabled: 'SSL Disabled',
};

const SOURCE_LABELS: Record<'uploaded' | 'folder' | 'env_path' | 'env_pem', string> = {
  uploaded: 'Uploaded',
  folder: 'Drop-In Folder',
  env_path: 'Env Path',
  env_pem: 'Env PEM',
};

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function DbSslManagerCard() {
  const [config, setConfig] = useState<DbSslConfigResponse | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<DbSslSecurityLevel>('auto');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteFilename, setPasteFilename] = useState('custom-ca.crt');
  const [pastePem, setPastePem] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminDbSslConfig();
      setConfig(res);
      setSelectedLevel(res.security_level);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to load database SSL configuration.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > 256 * 1024) {
      setError('Certificate file is too large (maximum 256 KB).');
      return;
    }

    setBusyAction('upload');
    setNotice(null);
    setError(null);

    try {
      const buffer = await file.arrayBuffer();
      const content_base64 = arrayBufferToBase64(buffer);
      const res = await api.uploadAdminDbSslCertificate({
        filename: file.name,
        content_base64,
      });
      setConfig(res);
      setSelectedLevel(res.security_level);
      setNotice(
        res.test_ok === false && res.test_error
          ? `Saved ${file.name}, but live DB handshake check reported: ${res.test_error}`
          : `Certificate "${file.name}" validated and applied.`
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to upload certificate file.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePasteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pasteFilename.trim() || !pastePem.trim()) {
      setError('Enter both a certificate filename (e.g., rds-ca.crt) and PEM certificate text.');
      return;
    }

    setBusyAction('paste');
    setNotice(null);
    setError(null);
    try {
      const res = await api.uploadAdminDbSslCertificate({
        filename: pasteFilename.trim(),
        pem_content: pastePem,
      });
      setConfig(res);
      setSelectedLevel(res.security_level);
      setPastePem('');
      setPasteOpen(false);
      setNotice(
        res.test_ok === false && res.test_error
          ? `Saved ${pasteFilename.trim()}, but live DB handshake check reported: ${res.test_error}`
          : `Certificate "${pasteFilename.trim()}" validated and applied.`
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to save pasted certificate.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteCert(filename: string) {
    setBusyAction(`delete:${filename}`);
    setNotice(null);
    setError(null);
    try {
      const res = await api.deleteAdminDbSslCertificate(filename);
      setConfig(res);
      setSelectedLevel(res.security_level);
      setNotice(`Removed certificate "${filename}".`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(`Failed to remove certificate "${filename}".`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleApplySecurityLevel() {
    setBusyAction('policy');
    setNotice(null);
    setError(null);
    try {
      const res = await api.updateAdminDbSslPolicy(selectedLevel);
      setConfig(res);
      setSelectedLevel(res.security_level);
      if (res.test_ok === false && res.test_error) {
        setError(`Security level saved (${selectedLevel}), but DB TLS handshake failed: ${res.test_error}`);
      } else {
        setNotice(`DB SSL security level updated to "${selectedLevel}" (${EFFECTIVE_MODE_LABELS[res.effective_mode]}).`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to update DB SSL security level.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRescanFolder() {
    setBusyAction('reload');
    setNotice(null);
    setError(null);
    try {
      const res = await api.reloadAdminDbSslFolders();
      setConfig(res);
      setSelectedLevel(res.security_level);
      if (res.test_ok === false && res.test_error) {
        setError(`Rescanned certificate folders (${res.cert_count} certs), but DB handshake reported: ${res.test_error}`);
      } else {
        setNotice(`Rescanned folders successfully (${res.cert_count} X.509 certificate(s) active).`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to rescan certificate folders.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  const levelChanged = config ? selectedLevel !== config.security_level : false;
  const activeOption = SECURITY_LEVEL_OPTIONS.find((opt) => opt.value === selectedLevel);

  return (
    <section
      aria-label="Database SSL and Certificates"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <Database className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Database SSL &amp; Certificates (.crt)
            </h2>
            <p className="text-xs text-slate-600">
              Upload X.509 root/CA certificates or place .crt files in the server folder, and enforce TLS verification strictness.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-stretch sm:self-auto">
          <button
            type="button"
            disabled={busyAction !== null || loading}
            onClick={handleRescanFolder}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${busyAction === 'reload' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{busyAction === 'reload' ? 'Rescanning...' : 'Rescan Folder & Apply'}</span>
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-start gap-2.5"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {loading && !config ? (
          <div className="space-y-3">
            <div className="h-20 rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-28 rounded-lg bg-slate-100 animate-pulse" />
          </div>
        ) : (
          config && (
            <>
              {/* Current Posture Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="text-xs font-medium text-slate-500">Active Engine</div>
                  <div className="mt-1 text-xs font-semibold text-slate-900">
                    {config.engine === 'postgres' ? 'PostgreSQL (Live Pool)' : 'Local SQLite (TLS Ready for Postgres)'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="text-xs font-medium text-slate-500">Effective Security Level</div>
                  <div className="mt-1 text-xs font-semibold text-slate-900">
                    {EFFECTIVE_MODE_LABELS[config.effective_mode]}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="text-xs font-medium text-slate-500">Loaded Certificates</div>
                  <div className="mt-1 text-xs font-semibold text-slate-900 tabular-nums">
                    {config.cert_count} trusted X.509 cert(s)
                  </div>
                </div>
              </div>

              {/* SSL Security Level Control */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
                  <div className="flex-1 space-y-1.5">
                    <label
                      htmlFor="db-ssl-security-level"
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-900"
                    >
                      <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Database TLS Security Level</span>
                    </label>
                    <select
                      id="db-ssl-security-level"
                      value={selectedLevel}
                      onChange={(e) => setSelectedLevel(e.target.value as DbSslSecurityLevel)}
                      className="w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {SECURITY_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={busyAction !== null || (!levelChanged && config.engine === 'sqlite')}
                    onClick={handleApplySecurityLevel}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <span>{busyAction === 'policy' ? 'Applying...' : 'Apply Security Level'}</span>
                  </button>
                </div>

                {activeOption && (
                  <p className="text-xs text-slate-600">{activeOption.summary}</p>
                )}
              </div>

              {/* Two Ways to Add .crt Certificates */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Method 1: Upload .crt or Paste PEM */}
                <div className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <Upload className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <span>Option 1: Upload Certificate (.crt / .pem / .cer)</span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Upload a public root or intermediate X.509 certificate from your database provider. Private keys are rejected automatically.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={fileInputRef}
                      id="db-ssl-cert-upload"
                      type="file"
                      accept=".crt,.pem,.cer,application/x-x509-ca-cert,application/pkix-cert"
                      onChange={handleFileSelect}
                      className="sr-only"
                    />
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{busyAction === 'upload' ? 'Validating...' : 'Choose .crt / .pem File'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPasteOpen((prev) => !prev)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 sm:px-3 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <FileKey2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{pasteOpen ? 'Hide PEM Input' : 'Paste PEM Text'}</span>
                    </button>
                  </div>
                </div>

                {/* Method 2: Place in Server Folder */}
                <div className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3 bg-slate-50/40">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <FolderOpen className="h-4 w-4 text-slate-700" aria-hidden="true" />
                      <span>Option 2: Place .crt Files in Server Folder</span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Mount or copy any <span className="font-mono">.crt</span>, <span className="font-mono">.pem</span>, or <span className="font-mono">.cer</span> files into either directory, then click <strong>Rescan Folder &amp; Apply</strong>:
                    </p>
                    <div className="space-y-1.5 text-xs">
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="text-slate-500">Persistent Volume</span>
                        <code className="font-mono text-slate-900 truncate">{config.certs_folder_display}</code>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="text-slate-500">Drop-In Folder</span>
                        <code className="font-mono text-slate-900 truncate">{config.dropin_folder_display}</code>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional Paste PEM Drawer */}
              {pasteOpen && (
                <form
                  onSubmit={handlePasteSubmit}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-1">
                      <label htmlFor="db-ssl-paste-name" className="block text-xs font-medium text-slate-700 mb-1">
                        Certificate Filename
                      </label>
                      <input
                        id="db-ssl-paste-name"
                        type="text"
                        value={pasteFilename}
                        onChange={(e) => setPasteFilename(e.target.value)}
                        placeholder="rds-global-bundle.crt"
                        className="w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="db-ssl-paste-pem" className="block text-xs font-medium text-slate-700 mb-1">
                        X.509 PEM Certificate Content
                      </label>
                      <textarea
                        id="db-ssl-paste-pem"
                        rows={4}
                        value={pastePem}
                        onChange={(e) => setPastePem(e.target.value)}
                        placeholder={'-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----'}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPasteOpen(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 sm:px-3 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="rounded-lg bg-emerald-600 px-3.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {busyAction === 'paste' ? 'Validating & Saving...' : 'Validate & Save Certificate'}
                    </button>
                  </div>
                </form>
              )}

              {/* Loaded Certificates List */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Active Trusted Certificates ({config.certificates.length} source(s))
                  </h3>
                  <span className="text-xs text-slate-500 font-mono">TLSv1.2+</span>
                </div>

                {config.certificates.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    No custom .crt files loaded yet. Upload a .crt file or place it in <code className="font-mono text-slate-700">{config.certs_folder_display}</code>.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {config.certificates.map((entry) => {
                      const primaryCert = entry.certs[0];
                      return (
                        <div
                          key={`${entry.source}:${entry.filename}`}
                          className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-semibold text-slate-900">
                                {entry.filename}
                              </span>
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                {SOURCE_LABELS[entry.source]}
                              </span>
                              {entry.certs.length > 1 && (
                                <span className="text-[11px] text-slate-500">
                                  ({entry.certs.length} certs in bundle)
                                </span>
                              )}
                              {primaryCert?.is_expired && (
                                <span className="text-[11px] font-semibold text-red-700">
                                  Expired
                                </span>
                              )}
                            </div>

                            {primaryCert && (
                              <div className="text-xs text-slate-600 space-y-0.5">
                                <div className="truncate">
                                  <span className="text-slate-500">Subject:</span> {primaryCert.subject}
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono">
                                  <span>
                                    Expires:{' '}
                                    {new Date(primaryCert.valid_to).toLocaleDateString('en-US', {
                                      year: 'numeric',
                                      month: 'short',
                                      day: 'numeric',
                                    })}
                                  </span>
                                  <span>SHA-256: {primaryCert.fingerprint256.slice(0, 23)}...</span>
                                </div>
                              </div>
                            )}
                          </div>

                          {entry.removable && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => handleDeleteCert(entry.filename)}
                              aria-label={`Remove certificate ${entry.filename}`}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 sm:px-3 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap self-start sm:self-center cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )
        )}
      </div>
    </section>
  );
}
