import { useState, type FormEvent } from 'react';
import { ArrowRight, Check, Lock, MessageSquare, ShieldCheck } from 'lucide-react';
import { ApiError, api, type SubscriptionInfo, type UserProfile } from '../lib/api';
import { validatePasswordStrength } from '../lib/securityRules';

interface AuthPageProps {
  onSuccess: (user: UserProfile, subscription: SubscriptionInfo) => void;
}

export function AuthPage({ onSuccess }: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const strength = validatePasswordStrength(password);

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    setError(null);
  }

  function fillDemoCredentials() {
    setMode('login');
    setEmail('demo@relaywa.app');
    setPassword('RelayDemo#2026!');
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid work or personal email address.');
      return;
    }

    if (mode === 'register') {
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
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        {/* Left narrative column */}
        <div className="lg:col-span-6 flex flex-col justify-between py-4 pr-0 lg:pr-6">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="font-display text-xl font-bold tracking-tight text-slate-900">
                RelayWA
              </span>
            </div>

            <h1 className="mt-8 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              Multi-tenant WhatsApp automation with strict quota control
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-lg">
              Connect WhatsApp numbers via live QR pairing, configure keyword and AI Agent workflows in n8n, and enforce monthly outbound limits atomically per tenant.
            </p>

            <dl className="mt-8 space-y-4 border-t border-slate-200 pt-6">
              <div className="flex items-start gap-3">
                <Check className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    Isolated GOWA Multi-Device Sessions
                  </dt>
                  <dd className="text-sm text-slate-600">
                    Every tenant pairs their own WhatsApp device inside the portal while Basic Auth stays on the backend.
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    AES-256-GCM &amp; Revocable Session Security
                  </dt>
                  <dd className="text-sm text-slate-600">
                    Scrypt password hashing, 15-minute revocable tokens with refresh rotation, and encrypted tenant prompts at rest.
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <dt className="text-sm font-semibold text-slate-900">
                    TLS Database &amp; Brute-Force Protection
                  </dt>
                  <dd className="text-sm text-slate-600">
                    TLS-enforced PostgreSQL connections, parameterized queries, and automatic account lockout after 5 failed attempts.
                  </dd>
                </div>
              </div>
            </dl>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center gap-2">
            <span>Free tier starts at 100 replies/mo</span>
            <span aria-hidden="true">·</span>
            <span>Pro $29/mo (2,500 replies)</span>
            <span aria-hidden="true">·</span>
            <span>Business $99/mo (15,000 replies)</span>
          </div>
        </div>

        {/* Right auth card */}
        <div className="lg:col-span-6 flex items-center">
          <div className="w-full bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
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
                className={`py-2 px-4 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => switchMode('register')}
                className={`py-2 px-4 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="mt-6">
              <h2 className="font-display text-xl font-semibold text-slate-900">
                {mode === 'login' ? 'Sign in to your workspace' : 'Start with a free WhatsApp bot'}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {mode === 'login'
                  ? 'Manage connected WhatsApp numbers, bot rules, and monthly usage.'
                  : 'New accounts automatically receive the Free tier (1 device, 100 replies/month).'}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Maya Lin"
                    className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700">
                  Password
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? '10+ chars, upper, lower, number, symbol' : 'Enter your password'}
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />

                {mode === 'register' && (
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

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>
                  {submitting
                    ? mode === 'login'
                      ? 'Signing in...'
                      : 'Creating workspace...'
                    : mode === 'login'
                      ? 'Sign In'
                      : 'Create Free Account'}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>

            {mode === 'login' && (
              <div className="mt-5 pt-5 border-t border-slate-200 flex items-center justify-between gap-4">
                <span className="text-xs text-slate-500">
                  Want to inspect a pre-populated workspace?
                </span>
                <button
                  type="button"
                  onClick={fillDemoCredentials}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Fill Demo Account
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
