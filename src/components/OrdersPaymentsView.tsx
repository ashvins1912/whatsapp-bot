import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  Eye,
  ImagePlus,
  Link2,
  PackageCheck,
  QrCode,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, api, type WhatsAppDevice } from '../lib/api';
import { CHANNEL_META } from '../lib/channelMeta';
import { CURRENCY_CATALOG, formatCurrencyAmount, resolveLocalCurrencyCode } from '../lib/geoCurrency';
import { useLocale } from '../lib/LocaleContext';
import { DIAL_COUNTRY_OPTIONS, validatePhoneInput, type PhoneValidationResult } from '../lib/phoneNumber';
import { PhoneNumberField } from './PhoneNumberField';
import {
  FOLLOWUP_TRIGGER_META,
  FOLLOWUP_TRIGGER_ORDER,
  PAYMENT_MODE_LABELS,
  createDefaultFollowupRules,
  createDefaultPaymentProfile,
  formatPaymentInstructionsText,
  formatShortTaskRef,
  getEnabledPaymentModes,
  isValidQrImageDataUrl,
  renderFollowupTemplate,
  type CustomerFollowupTask,
  type CustomerPaymentProfile,
  type FollowupRuleConfig,
  type FollowupStatus,
  type FollowupTriggerType,
  type OwnerConfirmMode,
  type PaymentModeKey,
} from '../lib/commerceFollowup';
import {
  OWNER_COMMAND_LABELS,
  formatAmountWithCurrency,
  parseOwnerCommandChain,
  shouldConfirmOwnerCommandBatch,
} from '../lib/ownerCommands';

interface OrdersPaymentsViewProps {
  devices: WhatsAppDevice[];
  onRefreshDashboard: () => Promise<void>;
}

type InnerTab = 'requests' | 'payment_modes' | 'automation_rules';
type ComposerMode = 'single' | 'self_chain';

const DELAY_CHOICES = [
  { label: 'Send right away', hours: 0 },
  { label: '1 hour later', hours: 1 },
  { label: '24 hours later', hours: 24 },
  { label: '2 days later', hours: 48 },
  { label: '3 days later', hours: 72 },
  { label: '30 days later (Reorder)', hours: 720 },
];

const STATUS_BADGE: Record<FollowupStatus, { label: string; classes: string }> = {
  SCHEDULED: { label: 'Ready to Send', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
  PENDING_CONFIRMATION: { label: 'Awaiting Confirmation', classes: 'bg-violet-50 text-violet-800 border-violet-200' },
  SENT: { label: 'Sent by Bot', classes: 'bg-sky-50 text-sky-800 border-sky-200' },
  REPLIED: { label: 'Customer Replied', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  PAID: { label: 'Paid', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  COMPLETED: { label: 'Completed', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  CANCELLED: { label: 'Cancelled', classes: 'bg-slate-100 text-slate-600 border-slate-200' },
};

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!isValidQrImageDataUrl(result)) {
        reject(new Error('Selected file could not be loaded as a QR image.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Failed to read the selected image.'));
    reader.readAsDataURL(file);
  });
}

async function readImageFileAsSafeDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPG, or WebP QR code image.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('QR image must be under 8 MB.');
  }
  if (file.size <= 240_000 && file.type !== 'image/webp') {
    return readBlobAsDataUrl(file);
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(img.width || maxSide, img.height || maxSide));
        const width = Math.max(1, Math.round((img.width || 480) * scale));
        const height = Math.max(1, Math.round((img.height || 480) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Could not process QR image in browser.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const candidates = [
          canvas.toDataURL('image/png'),
          canvas.toDataURL('image/jpeg', 0.9),
          canvas.toDataURL('image/jpeg', 0.78),
        ];
        URL.revokeObjectURL(objectUrl);
        const valid = candidates.find((c) => isValidQrImageDataUrl(c));
        if (!valid) {
          reject(new Error('QR image is too complex; please crop closer to the QR square.'));
          return;
        }
        resolve(valid);
      } catch {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Failed to prepare QR image for WhatsApp delivery.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file could not be decoded as an image.'));
    };
    img.src = objectUrl;
  });
}

export function OrdersPaymentsView({ devices, onRefreshDashboard }: OrdersPaymentsViewProps) {
  const { currency, dialCountry, language } = useLocale();
  const [innerTab, setInnerTab] = useState<InnerTab>('requests');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [paymentProfile, setPaymentProfile] = useState<CustomerPaymentProfile>(() =>
    createDefaultPaymentProfile()
  );
  const [savingPayment, setSavingPayment] = useState(false);

  const [rules, setRules] = useState<FollowupRuleConfig[]>(() => createDefaultFollowupRules(''));
  const [savingRuleType, setSavingRuleType] = useState<FollowupTriggerType | null>(null);

  const [tasks, setTasks] = useState<CustomerFollowupTask[]>([]);
  const [creatingTask, setCreatingTask] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [previewTask, setPreviewTask] = useState<CustomerFollowupTask | null>(null);

  // Create request form state
  const [formDeviceId, setFormDeviceId] = useState<string>(
    () => devices.find((d) => d.bot_active)?.id || devices[0]?.id || ''
  );
  const [formTrigger, setFormTrigger] = useState<FollowupTriggerType>('PAYMENT_REQUEST');
  const [formCustomerName, setFormCustomerName] = useState('');
  const [formCustomerContact, setFormCustomerContact] = useState('');
  const [formContactValidation, setFormContactValidation] = useState<PhoneValidationResult | null>(null);
  const [showContactValidation, setShowContactValidation] = useState(false);
  const [formOrderId, setFormOrderId] = useState('');
  const [formProduct, setFormProduct] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formCustomLink, setFormCustomLink] = useState('');
  const [formCustomNote, setFormCustomNote] = useState('');
  const [formCustomQr, setFormCustomQr] = useState('');
  const [formModes, setFormModes] = useState<PaymentModeKey[]>([]);
  const [showRequestExtras, setShowRequestExtras] = useState(false);
  const [confirmInSelfFirst, setConfirmInSelfFirst] = useState(false);

  // Self-Message / Chained batch composer state
  const [composerMode, setComposerMode] = useState<ComposerMode>('single');
  const [selfChainText, setSelfChainText] = useState('');
  const [selfDialOverride, setSelfDialOverride] = useState('');
  const [runningSelfChain, setRunningSelfChain] = useState(false);
  const [pendingAmountOverride, setPendingAmountOverride] = useState('');
  const [processingBatchAction, setProcessingBatchAction] = useState<'CONFIRM' | 'CANCEL' | null>(null);

  // Optional store connection helper
  const [showStoreConnect, setShowStoreConnect] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [testingStoreEvent, setTestingStoreEvent] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [payRes, rulesRes, tasksRes] = await Promise.all([
        api.getPaymentProfile(),
        api.listFollowupRules(),
        api.listFollowupTasks(),
      ]);
      setPaymentProfile(payRes.profile);
      setConfirmInSelfFirst(payRes.profile.owner_confirm_mode === 'always');
      setRules(rulesRes.rules);
      setTasks(tasksRes.tasks);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not load order & payment settings.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!formDeviceId && devices.length > 0) {
      setFormDeviceId(devices.find((d) => d.bot_active)?.id || devices[0].id);
    }
  }, [devices, formDeviceId]);

  const activePaymentModes = getEnabledPaymentModes(paymentProfile);
  const enabledRulesCount = rules.filter((r) => r.enabled).length;
  const paidOrCompletedCount = tasks.filter((t) => t.status === 'PAID' || t.status === 'COMPLETED').length;
  const pendingConfirmTasks = tasks.filter((t) => t.status === 'PENDING_CONFIRMATION');
  const pendingNeedsAmount = pendingConfirmTasks.some((t) => !t.amount_display);

  const selectedChannel = devices.find((d) => d.id === formDeviceId) || devices[0];
  const linkedPhoneDigits = selectedChannel?.phone_number?.replace(/\D/g, '') || '';
  const activeLocalDialCode =
    selfDialOverride ||
    (linkedPhoneDigits.length > 10
      ? linkedPhoneDigits.slice(0, linkedPhoneDigits.length - 10)
      : dialCountry.dialCode);
  const syntheticOwnerDigits =
    (!selfDialOverride && linkedPhoneDigits) || `${activeLocalDialCode}0000000000`;
  const effectiveCurrency = resolveLocalCurrencyCode({
    profileCurrency: paymentProfile.default_currency,
    requestCurrency: currency,
    phoneDigits: formContactValidation?.gowaDigits || linkedPhoneDigits || syntheticOwnerDigits,
  });
  const selfChainCurrency = resolveLocalCurrencyCode({
    profileCurrency: paymentProfile.default_currency,
    requestCurrency: currency,
    phoneDigits: syntheticOwnerDigits,
  });
  const parsedSelfChain = parseOwnerCommandChain(selfChainText, {
    chat: 'self',
    ownerDigits: syntheticOwnerDigits,
  });
  const confirmMode = paymentProfile.owner_confirm_mode || 'smart';
  const selfChainNeedsConfirm =
    parsedSelfChain.kind === 'chain' &&
    shouldConfirmOwnerCommandBatch(
      parsedSelfChain.commands,
      parsedSelfChain.confirm_override || confirmMode
    );

  async function handleQrProfileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageFileAsSafeDataUrl(file);
      const nextProfile: CustomerPaymentProfile = {
        ...paymentProfile,
        qr_enabled: true,
        qr_image_data_url: dataUrl,
      };
      setPaymentProfile(nextProfile);
      try {
        const res = await api.savePaymentProfile(nextProfile);
        setPaymentProfile(res.profile);
        setNotice({ kind: 'success', text: 'Payment QR image uploaded and saved! Ready for payment chats.' });
      } catch {
        setNotice({ kind: 'success', text: 'QR code image ready! Click Save Payment Modes to publish it.' });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not read QR code image.',
      });
    }
  }

  async function handleTaskQrUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageFileAsSafeDataUrl(file);
      setFormCustomQr(dataUrl);
      setNotice(null);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not read custom QR code.',
      });
    }
  }

  async function handleSavePaymentProfile(e: FormEvent) {
    e.preventDefault();
    setSavingPayment(true);
    setNotice(null);
    try {
      const res = await api.savePaymentProfile(paymentProfile);
      setPaymentProfile(res.profile);
      setNotice({
        kind: 'success',
        text: 'Customer payment modes saved! Your bot will now share enabled options automatically.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save payment modes.',
      });
    } finally {
      setSavingPayment(false);
    }
  }

  async function handleSaveRule(rule: FollowupRuleConfig) {
    setSavingRuleType(rule.trigger_type);
    setNotice(null);
    try {
      const res = await api.saveFollowupRule(rule.trigger_type, {
        enabled: rule.enabled,
        device_id: rule.device_id,
        delay_hours: rule.delay_hours,
        message_template: rule.message_template,
        include_payment_modes: rule.include_payment_modes,
      });
      setRules((prev) => prev.map((r) => (r.trigger_type === rule.trigger_type ? res.rule : r)));
      setNotice({
        kind: 'success',
        text: `Saved "${FOLLOWUP_TRIGGER_META[rule.trigger_type].title}" automation settings.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save follow-up flow.',
      });
    } finally {
      setSavingRuleType(null);
    }
  }

  function updateLocalRule(triggerType: FollowupTriggerType, patch: Partial<FollowupRuleConfig>) {
    setRules((prev) => prev.map((r) => (r.trigger_type === triggerType ? { ...r, ...patch } : r)));
  }

  async function handleCreateFollowup(sendNow: boolean) {
    if (!formDeviceId) {
      setNotice({ kind: 'error', text: 'Please connect and select a messaging channel first.' });
      return;
    }
    const contactValidation =
      formContactValidation ||
      validatePhoneInput(formCustomerContact, dialCountry.countryCode, {
        allowHandle: true,
        required: true,
      });

    if (!contactValidation.valid) {
      setShowContactValidation(true);
      setNotice({
        kind: 'error',
        text: contactValidation.error || 'Please enter a valid customer mobile number or chat handle.',
      });
      return;
    }

    setCreatingTask(true);
    setNotice(null);
    try {
      const formattedAmount = formAmount.trim()
        ? formatAmountWithCurrency(formAmount.trim(), effectiveCurrency)
        : '';
      const res = await api.createFollowupTask({
        device_id: formDeviceId,
        trigger_type: formTrigger,
        customer_name: formCustomerName.trim() || 'Customer',
        customer_contact: contactValidation.e164,
        order_id: formOrderId.trim() || `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
        product_name: formProduct.trim() || 'Order Item',
        amount_display: formattedAmount,
        currency_code: effectiveCurrency,
        custom_payment_note: formCustomNote.trim(),
        custom_qr_data_url: formCustomQr,
        custom_payment_link: formCustomLink.trim(),
        selected_payment_modes: formModes,
        send_now: sendNow,
        confirm_in_self_chat: sendNow ? confirmInSelfFirst : false,
        skip_self_confirm: sendNow ? !confirmInSelfFirst : false,
      });
      setTasks((prev) => [res.task, ...prev]);
      setFormCustomerName('');
      setFormCustomerContact('');
      setFormContactValidation(null);
      setShowContactValidation(false);
      setFormOrderId('');
      setFormProduct('');
      setFormAmount('');
      setFormCustomLink('');
      setFormCustomNote('');
      setFormCustomQr('');
      setFormModes([]);
      if (sendNow) {
        await onRefreshDashboard();
        if (res.confirmation_required) {
          setNotice({
            kind: 'success',
            text: res.self_prompt_dispatched
              ? 'Confirmation with message body dropped to your WhatsApp self number. Tap Confirm / Send or Reject there (or on the right).'
              : 'Request queued for confirmation. Review and click Confirm / Send or Reject on the right.',
          });
        } else {
          setNotice({
            kind: 'success',
            text: res.dispatched
              ? 'Message and payment options sent to your customer!'
              : 'Follow-up prepared and logged by your bot (connect a live phone/Telegram channel to deliver outside preview).',
          });
        }
      } else {
        setNotice({ kind: 'success', text: 'Order follow-up saved and ready to send anytime.' });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not create order follow-up.',
      });
    } finally {
      setCreatingTask(false);
    }
  }

  async function handleSendTaskNow(taskId: string) {
    setBusyTaskId(taskId);
    setNotice(null);
    try {
      const res = await api.sendFollowupTask(taskId);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      await onRefreshDashboard();
      setNotice(
        res.dispatched
          ? {
              kind: 'success',
              text: 'Follow-up sent to customer right now!',
            }
          : res.task?.status === 'SENT'
            ? {
                kind: 'success',
                text: 'Follow-up prepared with your enabled payment modes and recorded in message history.',
              }
            : {
                kind: 'error',
                text: 'Request confirmed, but WhatsApp gateway could not deliver right now. Check Connect & Test and retry with Send Now.',
              }
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not send follow-up right now.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkStatus(taskId: string, status: FollowupStatus) {
    setBusyTaskId(taskId);
    setNotice(null);
    try {
      const res = await api.updateFollowupTaskStatus(taskId, { status });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      setNotice({ kind: 'success', text: `Updated order status to ${STATUS_BADGE[status].label}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update status.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleDeleteTask(taskId: string) {
    setBusyTaskId(taskId);
    try {
      await api.deleteFollowupTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not remove request.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleChangeConfirmMode(nextMode: OwnerConfirmMode) {
    const previous = paymentProfile;
    const updatedLocal = { ...paymentProfile, owner_confirm_mode: nextMode };
    setPaymentProfile(updatedLocal);
    try {
      const res = await api.savePaymentProfile(updatedLocal);
      setPaymentProfile(res.profile);
    } catch (err) {
      setPaymentProfile(previous);
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update confirmation rule.',
      });
    }
  }

  async function handleRunSelfChain(confirmOverride?: OwnerConfirmMode) {
    if (!formDeviceId) {
      setNotice({ kind: 'error', text: 'Please connect and select a messaging channel first.' });
      return;
    }
    if (!selfChainText.trim()) {
      setNotice({
        kind: 'error',
        text: 'Enter a mobile number and optional payment due details first.',
      });
      return;
    }
    setRunningSelfChain(true);
    setNotice(null);
    try {
      const res = await api.runSelfCommand({
        device_id: formDeviceId,
        raw_message: selfChainText.trim(),
        default_dial_digits: activeLocalDialCode,
        prefer_dial_digits: Boolean(selfDialOverride),
        currency_code: selfChainCurrency,
        confirm_mode_override: confirmOverride,
      });

      if (res.kind === 'error' || res.kind === 'not_command') {
        setNotice({
          kind: 'error',
          text: res.error || 'Could not extract a valid customer mobile number.',
        });
        return;
      }

      if (res.kind === 'confirmation_required' && res.tasks) {
        setTasks((prev) => [...res.tasks!, ...prev]);
        setSelfChainText('');
        await onRefreshDashboard();
        setNotice({
          kind: 'success',
          text: res.self_prompt_dispatched
            ? `Confirmation with message body dropped to your WhatsApp self number for ${res.tasks.length} ${res.tasks.length === 1 ? 'request' : 'requests'}. Tap Confirm / Send or Reject there (or on the right).`
            : `Queued ${res.tasks.length} ${res.tasks.length === 1 ? 'request' : 'requests'} for confirmation. Review and click Confirm All & Send or Reject on the right.`,
        });
      } else if (res.kind === 'sent' && res.tasks) {
        setTasks((prev) => [...res.tasks!, ...prev]);
        setSelfChainText('');
        await onRefreshDashboard();
        const allSentOffline = res.tasks.every((t) => t.status === 'SENT');
        setNotice(
          (res.dispatched_count || 0) > 0
            ? {
                kind: 'success',
                text: `Sent ${res.sent_count} customer ${res.sent_count === 1 ? 'message' : 'messages'} directly!`,
              }
            : allSentOffline
              ? {
                  kind: 'success',
                  text: `Prepared ${res.sent_count} destination ${res.sent_count === 1 ? 'message' : 'messages'} in preview mode (connect WhatsApp in Devices to deliver live).`,
                }
              : {
                  kind: 'error',
                  text: `Saved ${res.sent_count} ${res.sent_count === 1 ? 'request' : 'requests'} as Ready to Send, but WhatsApp gateway was unreachable.`,
                }
        );
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not run self-message command.',
      });
    } finally {
      setRunningSelfChain(false);
    }
  }

  async function handleConfirmPendingBatch(action: 'CONFIRM' | 'CANCEL') {
    setProcessingBatchAction(action);
    setNotice(null);
    try {
      const res = await api.confirmPendingFollowups({
        action,
        device_id: formDeviceId || undefined,
        amount_override: action === 'CONFIRM' ? pendingAmountOverride.trim() || undefined : undefined,
      });
      await loadAll();
      await onRefreshDashboard();
      setPendingAmountOverride('');
      if (action === 'CANCEL') {
        setNotice({
          kind: 'success',
          text: `Rejected ${res.cancelled_count || 0} pending requests. Nothing was sent.`,
        });
      } else {
        const allMarkedSent = (res.tasks || []).length > 0 && res.tasks!.every((t) => t.status === 'SENT');
        setNotice(
          (res.dispatched_count || 0) > 0
            ? {
                kind: 'success',
                text: `Confirmed and sent to ${res.dispatched_count} destination numbers!`,
              }
            : allMarkedSent
              ? {
                  kind: 'success',
                  text: `Confirmed ${res.sent_count || 0} requests in preview mode.`,
                }
              : {
                  kind: 'error',
                  text: `Confirmed ${res.sent_count || 0} request(s), but WhatsApp gateway could not deliver right now. Moved to Ready to Send to retry with Send Now.`,
                }
        );
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not process pending requests.',
      });
    } finally {
      setProcessingBatchAction(null);
    }
  }

  async function handleSimulateStoreOrder() {
    const targetDev = devices.find((d) => d.id === formDeviceId) || devices[0];
    if (!targetDev) {
      setNotice({ kind: 'error', text: 'Connect at least one messaging channel first.' });
      return;
    }
    setTestingStoreEvent(true);
    setNotice(null);
    try {
      const resp = await fetch(`/api/webhooks/orders/${encodeURIComponent(targetDev.gowa_device_id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'order_delivered',
          order_id: `ORD-${Math.floor(2000 + Math.random() * 8000)}`,
          customer_name: 'Sample Store Buyer',
          customer_phone: dialCountry.sampleE164,
          product_name: 'Artisan Coffee Beans (500g)',
          total_price: String(Math.round(36 * (CURRENCY_CATALOG[currency]?.fxRateFromUsd || 1))),
          currency,
        }),
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Store event test failed');
      }
      await loadAll();
      await onRefreshDashboard();
      setNotice({
        kind: 'success',
        text: 'Simulated a store delivery event! Your new customer follow-up is listed above.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not simulate store event.',
      });
    } finally {
      setTestingStoreEvent(false);
    }
  }

  const firstChannelSlug = devices.find((d) => d.id === formDeviceId)?.gowa_device_id || 'your-channel';
  const storeWebhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/orders/${firstChannelSlug}`
      : `/api/webhooks/orders/${firstChannelSlug}`;

  async function handleCopyStoreUrl() {
    await navigator.clipboard.writeText(storeWebhookUrl);
    setCopiedWebhook(true);
    window.setTimeout(() => setCopiedWebhook(false), 2000);
  }

  function toggleFormPaymentMode(mode: PaymentModeKey) {
    setFormModes((prev) =>
      prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]
    );
  }

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        Loading your order follow-ups and customer payment options...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Friendly Overview Header + Quick Stats */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Order Follow-Ups &amp; Customer Payments
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Let your bot automatically check on delivered packages, ask for product reviews, send reorder reminders, and collect payments with your QR code, UPI, payment link, or bank details.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3 shrink-0">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 sm:px-3.5 py-2 text-center">
              <div className="text-lg font-bold text-slate-900 tabular-nums">{enabledRulesCount}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Auto Flows</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 sm:px-3.5 py-2 text-center">
              <div className="text-lg font-bold text-emerald-700 tabular-nums">{activePaymentModes.length}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Pay Modes</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 sm:px-3.5 py-2 text-center">
              <div className="text-lg font-bold text-slate-900 tabular-nums">{paidOrCompletedCount}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Paid / Done</div>
            </div>
          </div>
        </div>

        {/* Clean Inner Navigation */}
        <div className="mt-4 sm:mt-5 grid grid-cols-3 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 border-t border-slate-200 pt-3.5 sm:pt-4" role="tablist" aria-label="Orders and Payments sections">
          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'requests'}
            onClick={() => setInnerTab('requests')}
            className={`inline-flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 rounded-lg border px-2 sm:px-4 min-h-[44px] sm:min-h-0 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer ${
              innerTab === 'requests'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 hidden min-[400px]:inline sm:inline" aria-hidden="true" />
            <span>Requests ({tasks.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'payment_modes'}
            onClick={() => setInnerTab('payment_modes')}
            className={`inline-flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 rounded-lg border px-2 sm:px-4 min-h-[44px] sm:min-h-0 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer ${
              innerTab === 'payment_modes'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <QrCode className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 hidden min-[400px]:inline sm:inline" aria-hidden="true" />
            <span className="sm:hidden">Pay ({activePaymentModes.length})</span>
            <span className="hidden sm:inline">Payment Modes ({activePaymentModes.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={innerTab === 'automation_rules'}
            onClick={() => setInnerTab('automation_rules')}
            className={`inline-flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 rounded-lg border px-2 sm:px-4 min-h-[44px] sm:min-h-0 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer ${
              innerTab === 'automation_rules'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 hidden min-[400px]:inline sm:inline" aria-hidden="true" />
            <span className="sm:hidden">Flows ({enabledRulesCount}/5)</span>
            <span className="hidden sm:inline">Auto Flows ({enabledRulesCount}/5)</span>
          </button>
        </div>
      </section>

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-sm ${
            notice.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* TAB 1: CUSTOMER REQUESTS */}
      {innerTab === 'requests' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Assign New Follow-Up or Payment Request */}
            <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Send Order Check-In or Payment Request
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Region default {dialCountry.flag} +{dialCountry.dialCode} and {effectiveCurrency} applied automatically.
                  </p>
                </div>

                <div
                  className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto rounded-lg border border-slate-200 bg-slate-50 p-0.5"
                  role="tablist"
                  aria-label="Composer mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={composerMode === 'single'}
                    onClick={() => setComposerMode('single')}
                    className={`rounded-md px-2.5 min-h-[40px] sm:min-h-0 py-1.5 sm:py-1 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      composerMode === 'single'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Single Customer
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={composerMode === 'self_chain'}
                    onClick={() => setComposerMode('self_chain')}
                    className={`rounded-md px-2.5 min-h-[40px] sm:min-h-0 py-1.5 sm:py-1 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      composerMode === 'self_chain'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Self-Message / Chain
                  </button>
                </div>
              </div>

              {composerMode === 'self_chain' ? (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="self-chain-channel" className="block text-xs font-medium text-slate-700">
                        Channel
                      </label>
                      <select
                        id="self-chain-channel"
                        value={formDeviceId}
                        onChange={(e) => setFormDeviceId(e.target.value)}
                        className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      >
                        {devices.length === 0 ? (
                          <option value="">No channel connected</option>
                        ) : (
                          devices.map((d) => (
                            <option key={d.id} value={d.id}>
                              {CHANNEL_META[d.channel_type || 'WHATSAPP_GOWA'].shortLabel} · {d.gowa_device_id}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="self-chain-dial" className="block text-xs font-medium text-slate-700">
                        Default Code (10-digit numbers)
                      </label>
                      <select
                        id="self-chain-dial"
                        value={activeLocalDialCode}
                        onChange={(e) => setSelfDialOverride(e.target.value)}
                        className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                      >
                        {DIAL_COUNTRY_OPTIONS.filter(
                          (c, idx, arr) => arr.findIndex((x) => x.dialCode === c.dialCode) === idx
                        ).map((c) => (
                          <option key={c.countryCode} value={c.dialCode}>
                            {c.flag} +{c.dialCode} ({c.countryName})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label htmlFor="self-chain-input" className="text-xs font-medium text-slate-700">
                        Paste Single or Chained Customer Messages
                      </label>
                      <div className="flex flex-wrap gap-1">
                        {[
                          {
                            label: 'Due 100 sample',
                            text: '9674222014 payment due amount of 100',
                          },
                          {
                            label: '+91 96742 22014',
                            text: '+91 96742 22014',
                          },
                          {
                            label: 'Multi-line chain',
                            text: '9674222014 payment due amount of 100\n+91 96742 22014 due 250',
                          },
                        ].map((ex) => (
                          <button
                            key={ex.label}
                            type="button"
                            onClick={() => setSelfChainText(ex.text)}
                            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 sm:px-2 sm:py-0.5 text-xs sm:text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            {ex.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      id="self-chain-input"
                      rows={4}
                      value={selfChainText}
                      onChange={(e) => setSelfChainText(e.target.value)}
                      placeholder={'9674222014 payment due amount of 100\n+91 96742 22014 due 250'}
                      className="block w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-base sm:text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Separate multiple customers by new line, <code className="font-mono">;</code>, or{' '}
                      <code className="font-mono">then</code>. Bare numbers inherit prior action/amount if omitted.
                    </p>
                  </div>

                  {/* Confirmation Rule Picker */}
                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1.5">
                      Confirmation Before Sending to Customer
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-1.5">
                      {(
                        [
                          {
                            mode: 'smart' as OwnerConfirmMode,
                            label: 'Smart Confirm',
                            hint: 'Payments & chains',
                          },
                          {
                            mode: 'always' as OwnerConfirmMode,
                            label: 'Always Confirm',
                            hint: 'Confirm / Send or Reject',
                          },
                          {
                            mode: 'never' as OwnerConfirmMode,
                            label: 'Not Required',
                            hint: 'Send directly',
                          },
                        ]
                      ).map((opt) => (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => void handleChangeConfirmMode(opt.mode)}
                          className={`rounded-lg border px-3 sm:px-2 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-left transition-colors cursor-pointer ${
                            confirmMode === opt.mode
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <div className="text-xs sm:text-[11px] font-semibold">{opt.label}</div>
                          <div
                            className={`text-[11px] sm:text-[10px] ${
                              confirmMode === opt.mode ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            {opt.hint}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Live Breakdown Table */}
                  {selfChainText.trim() && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                      {parsedSelfChain.kind === 'chain' ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-800">
                              Detected {parsedSelfChain.commands.length}{' '}
                              {parsedSelfChain.commands.length === 1 ? 'destination' : 'destinations'}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                selfChainNeedsConfirm ? 'text-violet-700' : 'text-emerald-700'
                              }`}
                            >
                              {selfChainNeedsConfirm
                                ? 'Sends self-number Confirm / Send & Reject prompt'
                                : 'Sends directly to customer'}
                            </span>
                          </div>
                          <ul className="space-y-1.5">
                            {parsedSelfChain.commands.map((cmd, idx) => (
                              <li
                                key={`${cmd.target_phone}-${idx}`}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-semibold text-slate-900">
                                    +{cmd.target_phone}
                                  </span>
                                  <span className="text-slate-600">
                                    {OWNER_COMMAND_LABELS[cmd.action === 'HELP' ? 'PAYMENT_REQUEST' : cmd.action]}
                                  </span>
                                </div>
                                <div className="font-mono text-slate-800">
                                  {cmd.amount_display
                                    ? formatAmountWithCurrency(cmd.amount_display, selfChainCurrency)
                                    : 'No amount'}
                                </div>
                              </li>
                            ))}
                          </ul>
                          {parsedSelfChain.commands.length > 0 && (() => {
                            const firstCmd = parsedSelfChain.commands[0];
                            const trigger = firstCmd.action === 'HELP' ? 'PAYMENT_REQUEST' : firstCmd.action;
                            const rule = rules.find((r) => r.trigger_type === trigger);
                            const formattedAmt = formatAmountWithCurrency(
                              firstCmd.amount_display,
                              selfChainCurrency
                            );
                            const previewBody = renderFollowupTemplate({
                              template:
                                rule?.message_template || FOLLOWUP_TRIGGER_META[trigger].defaultTemplate,
                              customerName: 'Customer',
                              orderId: firstCmd.order_id || 'ORD-NEW',
                              productName: firstCmd.note || 'Payment Reminder',
                              amountDisplay: formattedAmt,
                              paymentInstructions: formatPaymentInstructionsText(paymentProfile, {
                                orderId: firstCmd.order_id || 'ORD-NEW',
                                amountDisplay: formattedAmt,
                                currencyCode: selfChainCurrency,
                                omitLinksInText: true,
                              }),
                            });
                            return (
                              <div className="rounded-md border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-700">
                                <span className="font-semibold text-slate-900">Message body preview: </span>
                                <span className="whitespace-pre-line">{previewBody}</span>
                              </div>
                            );
                          })()}
                          {parsedSelfChain.errors.length > 0 && (
                            <p className="text-[11px] text-amber-800">
                              {parsedSelfChain.errors.length} line(s) missing a valid 10-digit mobile number.
                            </p>
                          )}
                        </>
                      ) : parsedSelfChain.kind === 'error' ? (
                        <p className="text-xs text-amber-800 whitespace-pre-wrap">
                          {parsedSelfChain.help_prompt}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-600">
                          Type or paste a mobile number like <code className="font-mono">9674222014</code> or{' '}
                          <code className="font-mono">+91 96742 22014</code> with an optional due amount.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={
                        runningSelfChain ||
                        devices.length === 0 ||
                        parsedSelfChain.kind !== 'chain'
                      }
                      onClick={() => void handleRunSelfChain()}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 min-h-[44px] py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {runningSelfChain
                          ? 'Processing...'
                          : selfChainNeedsConfirm
                            ? `Queue Confirmation (${parsedSelfChain.kind === 'chain' ? parsedSelfChain.commands.length : 0})`
                            : `Send Directly (${parsedSelfChain.kind === 'chain' ? parsedSelfChain.commands.length : 0})`}
                      </span>
                    </button>

                    {selfChainNeedsConfirm && (
                      <button
                        type="button"
                        disabled={runningSelfChain || devices.length === 0}
                        onClick={() => void handleRunSelfChain('never')}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        Send Without Confirm
                      </button>
                    )}
                  </div>
                </div>
              ) : (
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="req-trigger" className="block text-xs font-medium text-slate-700">
                      Message Type
                    </label>
                    <select
                      id="req-trigger"
                      value={formTrigger}
                      onChange={(e) => setFormTrigger(e.target.value as FollowupTriggerType)}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {FOLLOWUP_TRIGGER_ORDER.map((key) => (
                        <option key={key} value={key}>
                          {FOLLOWUP_TRIGGER_META[key].title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="req-channel" className="block text-xs font-medium text-slate-700">
                      Channel
                    </label>
                    <select
                      id="req-channel"
                      value={formDeviceId}
                      onChange={(e) => setFormDeviceId(e.target.value)}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {devices.length === 0 ? (
                        <option value="">No channel connected</option>
                      ) : (
                        devices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {CHANNEL_META[d.channel_type || 'WHATSAPP_GOWA'].shortLabel} · {d.gowa_device_id}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>

                <PhoneNumberField
                  id="req-contact"
                  label="Customer WhatsApp or Chat Handle"
                  allowHandle
                  required
                  value={formCustomerContact}
                  forceShowValidation={showContactValidation}
                  onChange={(raw, val) => {
                    setFormCustomerContact(raw);
                    setFormContactValidation(val);
                  }}
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="req-name" className="block text-xs font-medium text-slate-700">
                      Customer Name
                    </label>
                    <input
                      id="req-name"
                      type="text"
                      value={formCustomerName}
                      onChange={(e) => setFormCustomerName(e.target.value)}
                      placeholder="Priya Sharma"
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-product" className="block text-xs font-medium text-slate-700">
                      Item / Service
                    </label>
                    <input
                      id="req-product"
                      type="text"
                      value={formProduct}
                      onChange={(e) => setFormProduct(e.target.value)}
                      placeholder="Gift Hamper"
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="req-amount" className="block text-xs font-medium text-slate-700">
                      Amount ({effectiveCurrency})
                    </label>
                    <input
                      id="req-amount"
                      type="text"
                      value={formAmount}
                      onChange={(e) => setFormAmount(e.target.value)}
                      placeholder={formatCurrencyAmount(
                        Math.round(49 * (CURRENCY_CATALOG[effectiveCurrency]?.fxRateFromUsd || 1)),
                        effectiveCurrency,
                        language
                      )}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 font-mono text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Progressive Disclosure for Optional Overrides */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={showRequestExtras}
                    onClick={() => setShowRequestExtras((prev) => !prev)}
                    className="w-full px-3.5 min-h-[44px] py-2.5 bg-slate-50 flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100/70 cursor-pointer"
                  >
                    <span>
                      Customize Order #, Payment Modes or QR (Optional)
                      {formModes.length > 0 || formCustomLink || formCustomQr || formCustomNote || formOrderId
                        ? ' · Customized'
                        : ''}
                    </span>
                    {showRequestExtras ? (
                      <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {showRequestExtras && (
                    <div className="p-3.5 border-t border-slate-200 bg-white space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor="req-order" className="block text-[11px] font-medium text-slate-700">
                            Custom Order # (Auto-generated if blank)
                          </label>
                          <input
                            id="req-order"
                            type="text"
                            value={formOrderId}
                            onChange={(e) => setFormOrderId(e.target.value)}
                            placeholder="ORD-1055"
                            className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-2.5 py-2 sm:py-1.5 font-mono text-base sm:text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="req-custom-link" className="block text-[11px] font-medium text-slate-700">
                            One-Time Payment Link
                          </label>
                          <input
                            id="req-custom-link"
                            type="url"
                            value={formCustomLink}
                            onChange={(e) => setFormCustomLink(e.target.value)}
                            placeholder="https://pay.yourstore.com/inv-1055"
                            className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="req-custom-note" className="block text-[11px] font-medium text-slate-700">
                          Note for Customer
                        </label>
                        <input
                          id="req-custom-note"
                          type="text"
                          value={formCustomNote}
                          onChange={(e) => setFormCustomNote(e.target.value)}
                          placeholder="Reply with payment screenshot"
                          className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] font-semibold text-slate-700">
                          Payment Modes
                        </span>
                        <button
                          type="button"
                          onClick={() => setInnerTab('payment_modes')}
                          className="text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
                        >
                          Edit Defaults
                        </button>
                      </div>

                      {activePaymentModes.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No saved payment modes enabled yet.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {activePaymentModes.map((mode) => {
                            const checked = formModes.includes(mode);
                            return (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => toggleFormPaymentMode(mode)}
                                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                  checked
                                    ? 'border-emerald-600 bg-emerald-600 text-white'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {checked ? '✓ ' : ''}
                                {PAYMENT_MODE_LABELS[mode]}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer">
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formCustomQr ? 'Change Order QR Image' : 'Upload Order QR Code'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={handleTaskQrUpload}
                            className="sr-only"
                          />
                        </label>
                        {formCustomQr && (
                          <div className="inline-flex items-center gap-2">
                            <img
                              src={formCustomQr}
                              alt="Uploaded custom payment QR"
                              className="h-10 w-10 rounded border border-slate-300 object-contain bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => setFormCustomQr('')}
                              className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                            >
                              Remove QR
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <label className="flex items-start sm:items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 min-h-[44px] py-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmInSelfFirst}
                    onChange={(e) => setConfirmInSelfFirst(e.target.checked)}
                    className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span>Drop message body to my self number first to confirm (Confirm / Send or Reject)</span>
                </label>

                <div className="flex flex-col sm:flex-row flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={creatingTask || devices.length === 0}
                    onClick={() => void handleCreateFollowup(true)}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 min-h-[44px] py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {creatingTask
                        ? 'Sending...'
                        : confirmInSelfFirst
                          ? 'Drop to Self for Confirm'
                          : 'Assign & Send Now'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={creatingTask || devices.length === 0}
                    onClick={() => void handleCreateFollowup(false)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 min-h-[44px] py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <span>Save for Later</span>
                  </button>
                </div>
              </div>
              )}
            </section>

            {/* Customer Follow-Up Queue */}
            <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Assigned Customer Orders &amp; Payment Requests
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Preview what your customer sees, confirm pending batches, or mark orders paid once settled.
                  </p>
                </div>
              </div>

              {pendingConfirmTasks.length > 0 && (
                <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-violet-950">
                      <strong>{pendingConfirmTasks.length}</strong>{' '}
                      {pendingConfirmTasks.length === 1 ? 'request is' : 'requests are'} awaiting confirmation before sending to customer numbers.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={processingBatchAction !== null}
                        onClick={() => void handleConfirmPendingBatch('CONFIRM')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {processingBatchAction === 'CONFIRM' ? 'Sending...' : 'Confirm All & Send'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={processingBatchAction !== null}
                        onClick={() => void handleConfirmPendingBatch('CANCEL')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <span>
                          {processingBatchAction === 'CANCEL' ? 'Rejecting...' : 'Reject Pending'}
                        </span>
                      </button>
                    </div>
                  </div>
                  {pendingNeedsAmount && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label htmlFor="pending-override-amt" className="text-[11px] font-medium text-violet-900">
                        Fill missing due amount (optional):
                      </label>
                      <input
                        id="pending-override-amt"
                        type="text"
                        value={pendingAmountOverride}
                        onChange={(e) => setPendingAmountOverride(e.target.value)}
                        placeholder={`e.g. 500 (${effectiveCurrency})`}
                        className="w-40 rounded-lg border border-violet-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {tasks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <PackageCheck className="h-8 w-8 text-slate-400 mx-auto" aria-hidden="true" />
                  <p className="mt-2 text-sm font-medium text-slate-800">No customer order requests yet</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Assign a delivery check-in, review request, or payment reminder on the left.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {tasks.map((task) => {
                    const meta = FOLLOWUP_TRIGGER_META[task.trigger_type];
                    const badge = STATUS_BADGE[task.status];
                    const hasQr =
                      Boolean(task.custom_qr_data_url) ||
                      ((paymentProfile.qr_enabled ||
                        (paymentProfile.upi_enabled && Boolean(paymentProfile.upi_id)) ||
                        (paymentProfile.payment_link_enabled && Boolean(paymentProfile.payment_link_url))) &&
                        (task.trigger_type === 'PAYMENT_REQUEST' ||
                          task.selected_payment_modes.includes('qr_code') ||
                          task.selected_payment_modes.includes('upi') ||
                          task.selected_payment_modes.includes('payment_link')));
                    return (
                      <div
                        key={task.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {task.customer_name || 'Customer'}
                              </span>
                              <span className="text-xs text-slate-500 font-mono">
                                #{task.order_id || 'ORD'}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.classes}`}
                              >
                                {badge.label}
                              </span>
                              {hasQr && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                  <QrCode className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                                  QR Ready
                                </span>
                              )}
                            </div>
                            <div className="mt-1 text-xs text-slate-600 break-words">
                              <strong className="text-slate-800">{meta.title}</strong> · {task.product_name}
                              {task.amount_display ? ` · ${task.amount_display}` : ''} ·{' '}
                              <span className="font-mono">{task.customer_contact}</span> ·{' '}
                              <span className="font-mono text-[11px] text-slate-500" title={`Internal UUID: ${task.id}`}>
                                Ref: {formatShortTaskRef(task.id)}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 sm:gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewTask(task)}
                              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 sm:px-2.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Preview</span>
                            </button>

                            <button
                              type="button"
                              disabled={busyTaskId === task.id}
                              onClick={() => void handleSendTaskNow(task.id)}
                              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 sm:px-2.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {task.status === 'PENDING_CONFIRMATION'
                                  ? 'Confirm / Send'
                                  : task.status === 'SCHEDULED'
                                    ? 'Send Now'
                                    : 'Send Reminder'}
                              </span>
                            </button>

                            {task.status === 'PENDING_CONFIRMATION' ? (
                              <button
                                type="button"
                                disabled={busyTaskId === task.id}
                                onClick={() => void handleMarkStatus(task.id, 'CANCELLED')}
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 sm:px-2.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <span>Reject</span>
                              </button>
                            ) : (
                              task.status !== 'PAID' &&
                              task.status !== 'COMPLETED' &&
                              task.status !== 'CANCELLED' && (
                                <button
                                  type="button"
                                  disabled={busyTaskId === task.id}
                                  onClick={() =>
                                    void handleMarkStatus(
                                      task.id,
                                      task.trigger_type === 'PAYMENT_REQUEST' ? 'PAID' : 'COMPLETED'
                                    )
                                  }
                                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 sm:px-2.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {task.trigger_type === 'PAYMENT_REQUEST' ? 'Mark Paid' : 'Mark Done'}
                                  </span>
                                </button>
                              )
                            )}

                            <button
                              type="button"
                              disabled={busyTaskId === task.id}
                              onClick={() => void handleDeleteTask(task.id)}
                              aria-label={`Remove order ${task.order_id}`}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {task.customer_feedback && (
                          <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-900">
                            <strong>Customer Reply / Review:</strong> “{task.customer_feedback}”
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Optional Collapsed Automatic Online Store Connection */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              aria-expanded={showStoreConnect}
              onClick={() => setShowStoreConnect((p) => !p)}
              className="w-full px-4 sm:px-6 min-h-[56px] py-4 flex items-center justify-between gap-3 sm:gap-4 text-left hover:bg-slate-50 cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Link2 className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900">
                    Connect Your Online Store Automatically (Shopify, WooCommerce, or Custom Store)
                  </div>
                  <div className="text-xs text-slate-500">
                    Optional — receive delivered order events automatically or test a sample store delivery right here.
                  </div>
                </div>
              </div>
              {showStoreConnect ? (
                <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
              )}
            </button>

            {showStoreConnect && (
              <div className="px-4 sm:px-6 pb-5 sm:pb-6 pt-3 border-t border-slate-200 space-y-4">
                <p className="text-xs text-slate-600">
                  Paste this link inside your Shopify, WooCommerce, or store checkout notification settings for delivered orders, payment reminders, or review triggers:
                </p>
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
                  <code className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 break-all">
                    {storeWebhookUrl}
                  </code>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={handleCopyStoreUrl}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      {copiedWebhook ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedWebhook ? 'Copied Link' : 'Copy Store Link'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={testingStoreEvent || devices.length === 0}
                      onClick={handleSimulateStoreOrder}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{testingStoreEvent ? 'Testing...' : 'Test Sample Store Delivery'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMER PAYMENT MODES */}
      {innerTab === 'payment_modes' && (
        <form onSubmit={handleSavePaymentProfile} className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="xl:col-span-8 space-y-4">
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Your Customer Payment Modes
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Turn on any combination of payment methods below. Your bot automatically shares them when a customer asks to pay or when you send a payment request.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={savingPayment}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 min-h-[44px] sm:min-h-0 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>{savingPayment ? 'Saving...' : 'Save Payment Modes'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="pay-biz-name" className="block text-xs font-medium text-slate-700">
                    Business / Payee Name
                  </label>
                  <input
                    id="pay-biz-name"
                    type="text"
                    value={paymentProfile.business_display_name}
                    onChange={(e) =>
                      setPaymentProfile((p) => ({ ...p, business_display_name: e.target.value }))
                    }
                    className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="pay-default-currency" className="block text-xs font-medium text-slate-700">
                    Local Currency
                  </label>
                  <select
                    id="pay-default-currency"
                    value={paymentProfile.default_currency || 'USD'}
                    onChange={(e) =>
                      setPaymentProfile((p) => ({ ...p, default_currency: e.target.value }))
                    }
                    className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {Object.values(CURRENCY_CATALOG).map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <label className="w-full flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 min-h-[44px] sm:min-h-0 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <span>Let customers pick mode in chat</span>
                    <input
                      type="checkbox"
                      checked={paymentProfile.allow_customer_choice}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, allow_customer_choice: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label htmlFor="pay-confirm-mode" className="block text-xs font-medium text-slate-700">
                    Self-Message Confirmation Rule
                  </label>
                  <select
                    id="pay-confirm-mode"
                    value={paymentProfile.owner_confirm_mode || 'smart'}
                    onChange={(e) =>
                      setPaymentProfile((p) => ({
                        ...p,
                        owner_confirm_mode: e.target.value as OwnerConfirmMode,
                      }))
                    }
                    className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="smart">Smart (ask YES/CANCEL for payments, chains &amp; bare numbers)</option>
                    <option value="always">Always ask confirmation in self-chat before sending</option>
                    <option value="never">Not required — send directly to customer number</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <label className="w-full flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 min-h-[44px] sm:min-h-0 py-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <span>Send delivery confirmation receipt to self-chat</span>
                    <input
                      type="checkbox"
                      checked={paymentProfile.owner_send_self_receipt !== false}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, owner_send_self_receipt: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                  </label>
                </div>
              </div>

              {/* 1. Payment QR Code Upload */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <QrCode className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    <span className="text-sm font-semibold text-slate-900">Payment QR Code</span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentProfile.qr_enabled}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, qr_enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>Enable QR Code</span>
                  </label>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="h-24 w-24 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden">
                    {paymentProfile.qr_image_data_url ? (
                      <img
                        src={paymentProfile.qr_image_data_url}
                        alt="Saved store payment QR code"
                        className="h-full w-full object-contain bg-white"
                      />
                    ) : (
                      <ImagePlus className="h-6 w-6 text-slate-400" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer">
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{paymentProfile.qr_image_data_url ? 'Replace QR Image' : 'Upload QR Image (PNG / JPG)'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleQrProfileUpload}
                          className="sr-only"
                        />
                      </label>
                      {paymentProfile.qr_image_data_url && (
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentProfile((p) => ({ ...p, qr_enabled: false, qr_image_data_url: '' }))
                          }
                          className="min-h-[44px] sm:min-h-0 px-2 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                        >
                          Remove Image
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={paymentProfile.qr_caption}
                      onChange={(e) => setPaymentProfile((p) => ({ ...p, qr_caption: e.target.value }))}
                      placeholder="Short scan instruction for customers"
                      aria-label="QR code scan instruction"
                      className="block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 px-3 py-2 sm:py-1.5 text-base sm:text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Online Payment Link */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900">Online Payment Link (Stripe, Razorpay, PayPal)</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentProfile.payment_link_enabled}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, payment_link_enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>Enable Link</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="pay-link-url" className="block text-xs font-medium text-slate-700">
                      Checkout / Payment URL
                    </label>
                    <input
                      id="pay-link-url"
                      type="url"
                      value={paymentProfile.payment_link_url}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, payment_link_url: e.target.value }))
                      }
                      placeholder="https://pay.yourstore.com/checkout"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-link-label" className="block text-xs font-medium text-slate-700">
                      Link Title
                    </label>
                    <input
                      id="pay-link-label"
                      type="text"
                      value={paymentProfile.payment_link_label}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, payment_link_label: e.target.value }))
                      }
                      placeholder="Pay Online Now"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* 3. UPI ID */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900">UPI / Instant Wallet ID</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentProfile.upi_enabled}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, upi_enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>Enable UPI</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pay-upi-id" className="block text-xs font-medium text-slate-700">
                      UPI ID (Google Pay, PhonePe, Paytm)
                    </label>
                    <input
                      id="pay-upi-id"
                      type="text"
                      value={paymentProfile.upi_id}
                      onChange={(e) => setPaymentProfile((p) => ({ ...p, upi_id: e.target.value }))}
                      placeholder="yourstore@upi"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-upi-name" className="block text-xs font-medium text-slate-700">
                      Payee Display Name
                    </label>
                    <input
                      id="pay-upi-name"
                      type="text"
                      value={paymentProfile.upi_payee_name}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, upi_payee_name: e.target.value }))
                      }
                      placeholder="Maya Crafts Studio"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Bank Transfer Details */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900">Bank Transfer Details</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentProfile.bank_enabled}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, bank_enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>Enable Bank Details</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="pay-bank-name" className="block text-xs font-medium text-slate-700">
                      Bank Name
                    </label>
                    <input
                      id="pay-bank-name"
                      type="text"
                      value={paymentProfile.bank_name}
                      onChange={(e) => setPaymentProfile((p) => ({ ...p, bank_name: e.target.value }))}
                      placeholder="e.g. HDFC / Chase"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-bank-holder" className="block text-xs font-medium text-slate-700">
                      Account Holder Name
                    </label>
                    <input
                      id="pay-bank-holder"
                      type="text"
                      value={paymentProfile.bank_account_holder}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, bank_account_holder: e.target.value }))
                      }
                      placeholder="Store Legal Name"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-bank-acct" className="block text-xs font-medium text-slate-700">
                      Account Number / IBAN
                    </label>
                    <input
                      id="pay-bank-acct"
                      type="text"
                      value={paymentProfile.bank_account_number}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, bank_account_number: e.target.value }))
                      }
                      placeholder="1234567890"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 font-mono text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-bank-routing" className="block text-xs font-medium text-slate-700">
                      IFSC / Routing / SWIFT Code
                    </label>
                    <input
                      id="pay-bank-routing"
                      type="text"
                      value={paymentProfile.bank_routing_code}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, bank_routing_code: e.target.value }))
                      }
                      placeholder="HDFC0001234"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 font-mono text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* 5. Pay on Delivery */}
              <div className="pt-4 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900">Cash / Pay on Delivery</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentProfile.cod_enabled}
                      onChange={(e) =>
                        setPaymentProfile((p) => ({ ...p, cod_enabled: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                    />
                    <span>Enable Pay on Delivery</span>
                  </label>
                </div>
                <input
                  type="text"
                  value={paymentProfile.cod_note}
                  onChange={(e) => setPaymentProfile((p) => ({ ...p, cod_note: e.target.value }))}
                  aria-label="Pay on delivery customer instructions"
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 min-h-[44px] sm:min-h-0 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </section>
          </div>

          {/* Live Customer View Preview */}
          <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              How Customers See Your Payment Options
            </h3>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-700">
                {paymentProfile.business_display_name || 'Your Store'} · Payment Options
              </div>
              <p className="text-xs text-slate-800 whitespace-pre-wrap bg-white border border-slate-200 rounded-lg p-3 leading-relaxed">
                {formatPaymentInstructionsText(paymentProfile)}
              </p>
              {paymentProfile.qr_enabled && paymentProfile.qr_image_data_url && (
                <div className="bg-white border border-slate-200 rounded-lg p-3 text-center">
                  <img
                    src={paymentProfile.qr_image_data_url}
                    alt="Customer payment QR preview"
                    className="h-36 w-36 mx-auto object-contain"
                  />
                  <div className="mt-1 text-[11px] text-slate-500">{paymentProfile.qr_caption}</div>
                </div>
              )}
              {paymentProfile.allow_customer_choice && activePaymentModes.length > 0 && (
                <div>
                  <div className="text-[11px] text-slate-500 mb-1.5">Customer quick-tap buttons:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activePaymentModes.map((mode) => (
                      <span
                        key={mode}
                        className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800"
                      >
                        {PAYMENT_MODE_LABELS[mode]}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </form>
      )}

      {/* TAB 3: AUTOMATIC ORDER FLOWS */}
      {innerTab === 'automation_rules' && (
        <div className="space-y-4">
          {rules.map((rule) => {
            const meta = FOLLOWUP_TRIGGER_META[rule.trigger_type];
            return (
              <section
                key={rule.trigger_type}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {meta.title}
                      </h3>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          rule.enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {rule.enabled ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{meta.subtitle}</p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3">
                    <label className="inline-flex items-center gap-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateLocalRule(rule.trigger_type, { enabled: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      <span>Enable Flow</span>
                    </label>
                    <button
                      type="button"
                      disabled={savingRuleType === rule.trigger_type}
                      onClick={() => void handleSaveRule(rule)}
                      className="rounded-lg bg-slate-900 px-4 sm:px-3.5 min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {savingRuleType === rule.trigger_type ? 'Saving...' : 'Save Flow'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Assign to Bot Channel
                    </label>
                    <select
                      value={rule.device_id}
                      onChange={(e) => updateLocalRule(rule.trigger_type, { device_id: e.target.value })}
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      <option value="">Use store channel automatically</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {CHANNEL_META[d.channel_type || 'WHATSAPP_GOWA'].shortLabel} · {d.gowa_device_id}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">When to Send</label>
                    <select
                      value={rule.delay_hours}
                      onChange={(e) =>
                        updateLocalRule(rule.trigger_type, { delay_hours: Number(e.target.value) })
                      }
                      className="mt-1 block w-full min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {DELAY_CHOICES.map((d) => (
                        <option key={d.hours} value={d.hours}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end">
                    <label className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Include saved Customer Payment Modes</span>
                      <input
                        type="checkbox"
                        checked={rule.include_payment_modes}
                        onChange={(e) =>
                          updateLocalRule(rule.trigger_type, { include_payment_modes: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-medium text-slate-700">Bot Message Template</label>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: '+ Name', tag: '{customer}' },
                        { label: '+ Order #', tag: '{order_id}' },
                        { label: '+ Product', tag: '{product}' },
                        { label: '+ Amount', tag: '{amount}' },
                        { label: '+ Payment Info', tag: '{payment_details}' },
                      ].map((chip) => (
                        <button
                          key={chip.tag}
                          type="button"
                          onClick={() =>
                            updateLocalRule(rule.trigger_type, {
                              message_template: `${rule.message_template} ${chip.tag}`.trim(),
                            })
                          }
                          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 sm:px-2 sm:py-0.5 text-xs sm:text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={rule.message_template}
                    onChange={(e) =>
                      updateLocalRule(rule.trigger_type, { message_template: e.target.value })
                    }
                    className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Customer Preview Modal */}
      {previewTask && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-preview-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto safe-bottom bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl shadow-xl">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <div className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
            </div>
            <div className="sticky top-0 z-10 bg-white px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 id="customer-preview-title" className="font-display text-base font-bold text-slate-900 truncate">
                  Customer Chat View · #{previewTask.order_id}
                </h3>
                <p className="text-xs text-slate-500">
                  {FOLLOWUP_TRIGGER_META[previewTask.trigger_type].title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTask(null)}
                aria-label="Close customer preview"
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 sm:p-6 bg-slate-50 space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed break-words">
                  {previewTask.last_message_sent ||
                    (() => {
                      const previewCurrency = resolveLocalCurrencyCode({
                        explicitCurrency: previewTask.currency_code,
                        profileCurrency: paymentProfile.default_currency,
                        requestCurrency: currency,
                        phoneDigits: previewTask.customer_contact,
                      });
                      const previewAmount = previewTask.amount_display
                        ? formatAmountWithCurrency(previewTask.amount_display, previewCurrency)
                        : '';
                      return renderFollowupTemplate({
                        template:
                          rules.find((r) => r.trigger_type === previewTask.trigger_type)?.message_template ||
                          FOLLOWUP_TRIGGER_META[previewTask.trigger_type].defaultTemplate,
                        customerName: previewTask.customer_name,
                        orderId: previewTask.order_id,
                        productName: previewTask.product_name,
                        amountDisplay: previewAmount,
                        paymentInstructions:
                          previewTask.trigger_type === 'PAYMENT_REQUEST' ||
                          previewTask.selected_payment_modes.length > 0 ||
                          previewTask.custom_payment_link ||
                          previewTask.custom_qr_data_url
                            ? formatPaymentInstructionsText(paymentProfile, {
                                custom_payment_link: previewTask.custom_payment_link || undefined,
                                custom_qr_data_url: previewTask.custom_qr_data_url || undefined,
                                custom_payment_note: previewTask.custom_payment_note || undefined,
                                selected_payment_modes:
                                  previewTask.selected_payment_modes.length > 0
                                    ? previewTask.selected_payment_modes
                                    : undefined,
                                orderId: previewTask.order_id,
                                amountDisplay: previewAmount,
                                currencyCode: previewCurrency,
                                taskId: previewTask.id,
                              })
                            : '',
                      });
                    })()}
                </p>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-slate-600 space-y-0.5 break-all">
                  <div>Customer Ref: {formatShortTaskRef(previewTask.id)} · Internal UUID: {previewTask.id}</div>
                  {previewTask.outbound_message_id && (
                    <div>WhatsApp Msg ID: {previewTask.outbound_message_id}</div>
                  )}
                </div>

                {(previewTask.custom_qr_data_url ||
                  (paymentProfile.qr_enabled && paymentProfile.qr_image_data_url)) && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-center">
                    <img
                      src={previewTask.custom_qr_data_url || paymentProfile.qr_image_data_url}
                      alt="Order payment QR code"
                      className="h-40 w-40 mx-auto object-contain bg-white rounded border border-slate-200 p-1"
                    />
                    <div className="mt-1.5 text-xs text-slate-600">
                      {paymentProfile.qr_caption || 'Scan QR to pay instantly'}
                    </div>
                  </div>
                )}

                {getEnabledPaymentModes(paymentProfile, {
                  custom_qr_data_url: previewTask.custom_qr_data_url,
                  custom_payment_link: previewTask.custom_payment_link,
                  selected_payment_modes: previewTask.selected_payment_modes,
                }).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {getEnabledPaymentModes(paymentProfile, {
                      custom_qr_data_url: previewTask.custom_qr_data_url,
                      custom_payment_link: previewTask.custom_payment_link,
                      selected_payment_modes: previewTask.selected_payment_modes,
                    }).map((m) => (
                      <span
                        key={m}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800"
                      >
                        {PAYMENT_MODE_LABELS[m]}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewTask(null)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
