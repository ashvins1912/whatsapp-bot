import QRCode from 'qrcode';
import {
  isValidQrImageDataUrl,
  type CustomerFollowupTask,
  type CustomerPaymentProfile,
} from '../../src/lib/commerceFollowup';

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName?: string;
  amountDisplay?: string;
  currencyCode?: string;
  orderId?: string;
  shortRef?: string;
}): string {
  const pa = params.upiId.trim();
  const qp = new URLSearchParams();
  qp.set('pa', pa);
  if (params.payeeName?.trim()) {
    qp.set('pn', params.payeeName.trim().slice(0, 60));
  }

  const amtClean = String(params.amountDisplay || '').replace(/,/g, '');
  const numMatch = /(\d+(?:\.\d{1,2})?)/.exec(amtClean);
  if (numMatch && Number(numMatch[1]) > 0) {
    qp.set('am', numMatch[1]);
  }
  const cu = String(params.currencyCode || 'INR').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(cu)) {
    qp.set('cu', cu);
  }
  const noteParts = [
    params.orderId?.trim() ? `Order ${params.orderId.trim().replace(/^#/, '')}` : '',
    params.shortRef?.trim() ? `Ref ${params.shortRef.trim()}` : '',
  ].filter(Boolean);
  if (noteParts.length > 0) {
    qp.set('tn', noteParts.join(' ').slice(0, 80));
  }
  return `upi://pay?${qp.toString()}`;
}

export async function generateQrPngDataUrl(payload: string): Promise<string> {
  const data = String(payload || '').trim();
  if (!data) return '';
  return QRCode.toDataURL(data, {
    type: 'image/png',
    width: 360,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export async function resolvePaymentQrImageDataUrl(params: {
  profile: CustomerPaymentProfile | null | undefined;
  task?: Partial<CustomerFollowupTask> | null;
  amountDisplay?: string;
  currencyCode?: string;
  orderId?: string;
  shortRef?: string;
  forceGenerate?: boolean;
}): Promise<{ qrDataUrl: string; source: 'task_qr' | 'profile_qr' | 'generated_upi' | 'generated_link' | 'none' }> {
  const taskQr = params.task?.custom_qr_data_url?.trim() || '';
  if (taskQr && isValidQrImageDataUrl(taskQr)) {
    return { qrDataUrl: taskQr, source: 'task_qr' };
  }

  const profile = params.profile;
  if (!profile) {
    return { qrDataUrl: '', source: 'none' };
  }

  const profileQr = profile.qr_image_data_url?.trim() || '';
  if (profileQr && (profile.qr_enabled || params.forceGenerate) && isValidQrImageDataUrl(profileQr)) {
    return { qrDataUrl: profileQr, source: 'profile_qr' };
  }

  const upiId = profile.upi_id?.trim() || '';
  if (upiId && (profile.upi_enabled || params.forceGenerate)) {
    try {
      const uri = buildUpiPaymentUri({
        upiId,
        payeeName: profile.upi_payee_name || profile.business_display_name,
        amountDisplay: params.amountDisplay ?? params.task?.amount_display,
        currencyCode: params.currencyCode ?? params.task?.currency_code ?? profile.default_currency,
        orderId: params.orderId ?? params.task?.order_id,
        shortRef: params.shortRef,
      });
      const png = await generateQrPngDataUrl(uri);
      if (png && isValidQrImageDataUrl(png)) {
        return { qrDataUrl: png, source: 'generated_upi' };
      }
    } catch {
      // Fall through cleanly if QR generation fails
    }
  }

  const linkUrl =
    params.task?.custom_payment_link?.trim() ||
    ((profile.payment_link_enabled || params.forceGenerate) ? profile.payment_link_url?.trim() || '' : '');
  if (linkUrl) {
    try {
      const png = await generateQrPngDataUrl(linkUrl);
      if (png && isValidQrImageDataUrl(png)) {
        return { qrDataUrl: png, source: 'generated_link' };
      }
    } catch {
      // Fall through cleanly
    }
  }

  return { qrDataUrl: '', source: 'none' };
}
