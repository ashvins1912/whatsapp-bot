import { useMemo, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Search, ShieldAlert, XCircle } from 'lucide-react';
import type { MessageLogEntry } from '../lib/api';
import { buildLogsCsv } from '../lib/botTemplates';
import { useLocale } from '../lib/LocaleContext';

interface MessageLogsTableProps {
  logs: MessageLogEntry[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  error: boolean;
  updatedAt: number | null;
}

export function MessageLogsTable({ logs, loading, onRefresh, error, updatedAt }: MessageLogsTableProps) {
  const { t, language } = useLocale();
  const [filter, setFilter] = useState<'ALL' | 'SENT' | 'BLOCKED_QUOTA_EXCEEDED'>('ALL');
  const [query, setQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter !== 'ALL' && entry.status !== filter) return false;
      if (!q) return true;
      return (
        entry.recipient_phone.toLowerCase().includes(q) ||
        (entry.gowa_device_id || '').toLowerCase().includes(q) ||
        entry.message_preview.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  const dateLocale = language === 'hi-Latn' ? 'en-IN' : language;

  return (
    <section aria-label={t('logs_title')} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {t('logs_title')}
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            {t('logs_subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            {(
              [
                { key: 'ALL', label: t('logs_all') },
                { key: 'SENT', label: t('logs_sent') },
                { key: 'BLOCKED_QUOTA_EXCEEDED', label: t('logs_blocked') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  filter === tab.key
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              aria-label={t('logs_search_placeholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('logs_search_placeholder')}
              className="pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none w-44 sm:w-48"
            />
          </div>

          <button type="button" onClick={()=>void onRefresh()} disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer">
            <RefreshCw className={`h-3.5 w-3.5 ${loading?'animate-spin':''}`} aria-hidden="true" />
            <span>{t('logs_refresh')}</span>
          </button>
          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={() => {
              const csv = buildLogsCsv(filteredLogs);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'relaywa-audit-logs.csv';
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('logs_export_csv')}</span>
          </button>
        </div>
      </div>

      <div className="px-6 py-2 text-xs text-slate-500 border-b border-slate-100" role="status">
        {error ? t('logs_refresh_error') : updatedAt ? t('logs_last_updated',{time:new Date(updatedAt).toLocaleTimeString(dateLocale)}) : t('logs_refreshing')}
      </div>
      {loading && logs.length===0 ? (
        <div className="p-6 space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="px-6 py-12 text-center text-sm text-slate-500">
          {logs.length === 0 ? t('logs_empty') : t('logs_empty_filtered')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-3 pl-6 pr-3">{t('logs_col_device')}</th>
                <th scope="col" className="py-3 px-3">{t('logs_col_recipient')}</th>
                <th scope="col" className="py-3 px-3">{t('logs_col_preview')}</th>
                <th scope="col" className="py-3 px-3">{t('logs_col_status')}</th>
                <th scope="col" className="py-3 pl-3 pr-6 text-right">{t('logs_col_time')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {filteredLogs.map((log) => {
                const isSent = log.status === 'SENT';
                const isBlocked = log.status === 'BLOCKED_QUOTA_EXCEEDED';

                return (
                  <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 pl-6 pr-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {log.gowa_device_id || log.device_id.slice(0, 8)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {log.recipient_phone}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 min-w-52 max-w-sm whitespace-pre-wrap break-words">
                      {log.message_preview || (isSent?t('logs_preview_unavailable'):'—')}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          isSent
                            ? 'text-emerald-700'
                            : isBlocked
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {isSent ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : isBlocked ? (
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isSent ? t('logs_sent') : isBlocked ? t('logs_blocked') : 'Failed'}
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString(dateLocale, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
