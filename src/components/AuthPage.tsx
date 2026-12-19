import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Lock, MessageSquare, ShieldCheck } from 'lucide-react';
import { ApiError, api, type SubscriptionInfo, type UserProfile } from '../lib/api';
import { getSupabaseClient } from '../lib/supabase';
import { validatePasswordStrength } from '../lib/securityRules';
import { useLocale } from '../lib/LocaleContext';
import { LocaleCurrencyBar } from './LocaleCurrencyBar';
import { PRIVACY_DISCLOSURE_COPY } from '../lib/privacyCrypto';

interface AuthPageProps {
  onSuccess: (user: UserProfile, subscription: SubscriptionInfo) => void;
}

export function AuthPage({ onSuccess }: AuthPageProps) {
  const { t } = useLocale();
  const [mode, setMode] = useState<'login' | 'register' | 'claim-admin'>('login');
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [supabaseConfig, setSupabaseConfig] = useState<{
    enabled: boolean;
    url: string;
    anonKey: string;
  }>({ enabled: false, url: '', anonKey: '' });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const strength = validatePasswordStrength(password);

  useEffect(() => {
    let active = true;
    Promise.allSettled([api.getAdminStatus(), api.getAuthProviders()]).then(
      ([adminRes, providerRes]) => {
        if (!active) return;
        if (adminRes.status === 'fulfilled') {
          setAdminConfigured(adminRes.value.admin_configured);
        }
        if (providerRes.status === 'fulfilled' && providerRes.value.supabase_enabled) {
          setSupabaseConfig({
            enabled: true,
            url: providerRes.value.supabase_url,
            anonKey: providerRes.value.supabase_anon_key,
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  function switchMode(next: 'login' | 'register' | 'claim-admin') {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  function fillDemoCredentials() {
    setMode('login');
    setEmail('demo@relaywa.app');
    setPassword('RelayDemo#2026!');
    setError(null);
    setNotice(null);
  }

  async function handleForgotPassword() {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter your email address above first to receive a password reset link.');
      return;
    }
    const sb = getSupabaseClient({
      url: supabaseConfig.url,
      anonKey: supabaseConfig.anonKey,
    });
    if (!sb) {
      setError('Password reset service is temporarily unavailable.');
      return;
    }
    setSubmitting(true);
    try {
      const { error: resetError } = await sb.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: window.location.origin,
      });
      if (resetError) {
        setError(resetError.message);
        return;
      }
      setNotice(`Password reset instructions have been sent to ${trimmedEmail}.`);
    } catch {
      setError('Unable to send password reset email. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid work or personal email address.');
      return;
    }

    if (mode === 'register' || mode === 'claim-admin') {
      if (name.trim().length < 2) {
        setError('Enter your full name to create your workspace.');
        return;
      }
      if (!strength.valid) {
        setError(`Password requires: ${strength.errors.join(', ')}.`);
        return;
      }
    } else if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'claim-admin') {
        const result = await api.claimAdmin({
          name: name.trim(),
          email: trimmedEmail,
          password,
          passcode: passcode.trim() || undefined,
        });
        onSuccess(result.user, result.subscription);
        return;
      }

      if (supabaseConfig.enabled) {
        const sb = getSupabaseClient({
          url: supabaseConfig.url,
          anonKey: supabaseConfig.anonKey,
        });
        if (!sb) {
          setError('Supabase client could not be initialized.');
          return;
        }

        if (mode === 'register') {
          const { data, error: signUpError } = await sb.auth.signUp({
            email: trimmedEmail,
            password,
            options: {
              data: { full_name: name.trim() },
              emailRedirectTo: window.location.origin,
            },
          });
          if (signUpError) {
            setError(signUpError.message);
            return;
          }
          if (data.session?.access_token) {
            const result = await api.supabaseSyncSession(
              data.session.access_token,
              name.trim()
            );
            onSuccess(result.user, result.subscription);
            return;
          }
          setNotice(
            `Confirmation email sent to ${trimmedEmail}. Please verify your inbox, then sign in.`
          );
          setMode('login');
          setPassword('');
          return;
        }

        const { data, error: signInError } = await sb.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (signInError) {
          setError(signInError.message);
          return;
        }
        if (!data.session?.access_token) {
          setError('Please confirm your email address in Supabase before signing in.');
          return;
        }
        const result = await api.supabaseSyncSession(data.session.access_token);
        onSuccess(result.user, result.subscription);
        return;
      }

      const result =
        mode === 'register'
          ? await api.register({ name: name.trim(), email: trimmedEmail, password })
          : await api.login({ email: trimmedEmail, password });
      onSuccess(result.user, result.subscription);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach authentication server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-start lg:justify-center py-4 sm:py-10 lg:py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <MessageSquare className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </div>
          <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900">
            {t('brand_name')}
          </span>
        </div>
        <LocaleCurrencyBar variant="auth" />
      </div>

      <div className="mx-auto w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        {/* Left narrative column (below form on mobile so sign-in is immediately above the fold) */}
        <div className="order-2 lg:order-1 lg:col-span-6 flex flex-col justify-between py-2 lg:pe-6">
          <div>
            <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              {t('auth_hero_title')}
            </h1>
            <p className="mt-3 sm:mt-4 text-sm sm:text-base text-slate-600 leading-relaxed max-w-lg">
              {t('auth_hero_desc')}
            </p>

            <dl className="mt-8 space-y-4 border-t border-slate-200 pt-6">
              <div className="flex items-start gap-3">
                <Check className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    {t('auth_feat_1_title')}
                  </dt>
                  <dd className="text-sm text-slate-600">
                    {t('auth_feat_1_desc')}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    {t('auth_feat_2_title')}
                  </dt>
                  <dd className="text-sm text-slate-600">
                    {t('auth_feat_2_desc')}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    {t('auth_feat_3_title')}
                  </dt>
                  <dd className="text-sm text-slate-600">
                    {t('auth_feat_3_desc')}
                  </dd>
                </div>
              </div>
            </dl>
          </div>

          <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-950">
              <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>{PRIVACY_DISCLOSURE_COPY.headline}</span>
            </div>
            <p className="text-xs text-emerald-900/90 leading-relaxed">
              {PRIVACY_DISCLOSURE_COPY.pillars[0].description}
            </p>
            <p className="text-[11px] text-emerald-800/90 leading-relaxed">
              {PRIVACY_DISCLOSURE_COPY.pillars[2].description} {PRIVACY_DISCLOSURE_COPY.policyCompliance}
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-200 text-xs text-slate-500">
            {t('auth_tiers_line')}
          </div>
        </div>

        {/* Right auth card (first above the fold on mobile) */}
        <div className="order-1 lg:order-2 lg:col-span-6 flex items-center">
          <div className="w-full bg-white border border-slate-200 rounded-2xl sm:rounded-xl p-5 sm:p-8">
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => switchMode('login')}
                className={`min-h-[44px] sm:min-h-0 py-2 px-4 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('auth_tab_signin')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => switchMode('register')}
                className={`min-h-[44px] sm:min-h-0 py-2 px-4 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('auth_tab_signup')}
              </button>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-slate-900">
                  {mode === 'login'
                    ? t('auth_title_login')
                    : mode === 'claim-admin'
                      ? t('auth_title_admin')
                      : t('auth_title_register')}
                </h2>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 shrink-0">
                  Secure Sign-In
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                {mode === 'login'
                  ? t('auth_sub_login')
                  : mode === 'claim-admin'
                    ? t('auth_sub_admin')
                    : t('auth_sub_register')}
              </p>
            </div>

            {notice && (
              <div
                role="status"
                className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
              >
                {notice}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              {(mode === 'register' || mode === 'claim-admin') && (
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700">
                    {t('auth_name_label')}
                  </label>
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Maya Lin"
                    className="mt-1.5 block w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700">
                  {t('auth_email_label')}
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="mt-1.5 block w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700">
                    {t('auth_password_label')}
                  </label>
                  {mode === 'login' && supabaseConfig.enabled && (
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={submitting}
                      className="text-xs font-medium text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                    >
                      {t('auth_forgot_password')}
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode !== 'login' ? '10+ chars, upper, lower, number, symbol' : '••••••••'}
                  className="mt-1.5 block w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />

                {mode !== 'login' && (
                  <div className="mt-2 space-y-1.5">
                    <div className="grid grid-cols-4 gap-1" aria-hidden="true">
                      {[0, 1, 2, 3].map((step) => (
                        <div
                          key={step}
                          className={`h-1 rounded-full ${
                            strength.score > step
                              ? strength.valid
                                ? 'bg-emerald-600'
                                : 'bg-amber-500'
                              : 'bg-slate-200'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-xs text-slate-500">
                      {strength.valid
                        ? 'Strong password verified.'
                        : `Requires: ${strength.errors.join(' · ')}`}
                    </p>
                  </div>
                )}
              </div>

              {mode === 'claim-admin' && (
                <div>
                  <label htmlFor="auth-passcode" className="block text-sm font-medium text-slate-700">
                    {t('auth_passcode_label')}
                  </label>
                  <input
                    id="auth-passcode"
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Optional admin setup code"
                    className="mt-1.5 block w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap active:scale-[0.99]"
              >
                <span>
                  {submitting
                    ? mode === 'login'
                      ? t('auth_submitting_login')
                      : mode === 'claim-admin'
                        ? t('auth_submitting_admin')
                        : t('auth_submitting_register')
                    : mode === 'login'
                      ? t('auth_submit_login')
                      : mode === 'claim-admin'
                        ? t('auth_submit_admin')
                        : t('auth_submit_register')}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>

            {mode === 'login' && (
              <div className="mt-5 pt-5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  {supabaseConfig.enabled
                    ? t('auth_supabase_footer')
                    : t('auth_demo_prompt')}
                </span>
                <div className="flex items-center gap-4">
                  {!adminConfigured && (
                    <button
                      type="button"
                      onClick={() => switchMode('claim-admin')}
                      className="min-h-[36px] text-xs font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap cursor-pointer"
                    >
                      {t('auth_claim_admin_btn')}
                    </button>
                  )}
                  {!supabaseConfig.enabled && (
                    <button
                      type="button"
                      onClick={fillDemoCredentials}
                      className="min-h-[36px] text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t('auth_fill_demo')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {mode === 'claim-admin' && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                >
                  {t('auth_back_signin')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
