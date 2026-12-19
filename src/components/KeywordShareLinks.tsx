import { useEffect, useState } from 'react';
import type { KeywordRule } from '../lib/quotaRules';
import { keywordChatLink } from '../lib/whatsappLinks';

/** Generate links and printable QR codes locally from saved, public triggers. */
export function KeywordShareLinks({ phone, rules }: { phone?: string | null; rules: KeywordRule[] }) {
  const keywords = [...new Set(rules.filter(r => r.reply.trim() && keywordChatLink(phone, r.trigger)).map(r => r.trigger.trim()))];
  const [selected, setSelected] = useState('');
  const keyword = keywords.includes(selected) ? selected : keywords[0] || '';
  const link = keywordChatLink(phone, keyword);
  const [qr, setQr] = useState<{ link: string; image: string } | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let cancelled = false;
    setStatus('');
    setQr(null);
    if (showQr && link) {
      import('qrcode').then(({ toDataURL }) => toDataURL(link, { width: 320, margin: 4, errorCorrectionLevel: 'M' }))
        .then(image => { if (!cancelled) setQr({link, image}); })
        .catch(() => { if (!cancelled) setStatus('Could not generate the QR code. Copy the link instead.'); });
    }
    return () => { cancelled = true; };
  }, [link, showQr]);

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setStatus('Link copied.');
    } catch {
      setStatus('Copy the link from the text field.');
    }
  }

  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 p-4">
      <legend className="text-sm font-semibold text-slate-900">Share keyword links and QR codes</legend>
      <p className="text-xs text-slate-600">Share a link for a saved keyword. It opens WhatsApp with text ready for the customer to send. No microphone needed.</p>
      {!link ? <p className="text-xs text-slate-600">Connect a device with an international phone number and save at least one keyword rule.</p> : <>
        <label className="block text-sm">Keyword
          <select className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm"
            value={keyword} onChange={e => setSelected(e.target.value)}>
            {keywords.map(word => <option key={word} value={word}>{word}</option>)}
          </select>
        </label>
        <label className="block text-xs text-slate-600">Shareable link
          <input className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs font-mono"
            value={link} readOnly onFocus={e => e.target.select()} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="inline-flex items-center justify-center rounded-lg bg-emerald-700 px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-white cursor-pointer" onClick={copyLink}>Copy link</button>
          <button type="button" className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-slate-800 cursor-pointer" onClick={() => setShowQr(prev => !prev)}>{showQr ? 'Hide QR' : 'Show QR'}</button>
          <a className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-slate-800" href={link} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>
        </div>
        {showQr && qr?.link === link && <div className="flex flex-col items-center gap-2 pt-1">
          <img src={qr.image} alt={'WhatsApp QR code for ' + keyword} width={200} height={200} />
          <a className="inline-flex items-center min-h-[44px] sm:min-h-0 px-2 text-xs font-semibold text-emerald-700 underline" href={qr.image} download="relaywa-keyword-qr.png">Download QR code</a>
        </div>}
        {status && <p className="text-xs text-slate-700" role="status">{status}</p>}
      </>}
    </fieldset>
  );
}
