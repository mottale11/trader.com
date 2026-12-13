import React, { useState } from "react";
import { ArrowRight, Check, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, User } from "lucide-react";
import { TraderprofxLogo } from "../ui/TraderprofxLogo";
import { requireSupabase, supabase } from "../../lib/supabase";

type AuthMode = "login" | "signup";

interface AuthPageProps {
  mode: AuthMode;
  onSuccess: () => void;
  onModeChange: (mode: AuthMode) => void;
  admin?: boolean;
}

export const AuthPage: React.FC<AuthPageProps> = ({ mode, onSuccess, onModeChange, admin = false }) => {
  const isSignup = mode === "signup";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");

    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter a valid email address.");
      return;
    }
    if (isSignup && fullName.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
    if (password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }
    if (isSignup && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (isSignup && !acceptedTerms) {
      setError("Accept the terms to continue.");
      return;
    }

    setLoading(true);
    try {
      const supabase = requireSupabase();
      if (isSignup) {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: window.location.origin,
          },
        });
        if (authError) throw authError;
        if (data.session) {
          onSuccess();
        } else {
          setNotice("Check your email for a confirmation link to finish creating your account.");
        }
      } else {
        const { data, error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (authError) throw authError;
        if (!data.session) {
          throw new Error("Sign-in completed without an active session. Try again.");
        }
        onSuccess();
      }
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const requestPasswordReset = async () => {
    setError("");
    setNotice("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter your account email address first.");
      return;
    }

    setLoading(true);
    try {
      const { error: resetError } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/login`,
      });
      if (resetError) throw resetError;
      setNotice("If the account exists, a password reset link will be sent to its email address.");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not request a password reset.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] lg:grid lg:grid-cols-[minmax(420px,54%)_46%]">
      <main className="order-2 flex min-h-screen flex-col px-5 py-5 sm:px-8 lg:px-12 xl:px-16">
        <div className="flex h-12 items-center justify-between">
          <button type="button" onClick={() => onModeChange("login")} aria-label="Go to login" className="rounded-lg">
            <TraderprofxLogo size={36} showWordmark />
          </button>
          <button type="button" onClick={() => admin ? window.location.assign("/") : onModeChange(isSignup ? "login" : "signup")} className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--gold-primary)]">
            {admin ? "Return to terminal" : isSignup ? "Sign in" : "Create account"}
          </button>
        </div>

        <div className="mx-auto flex w-full max-w-[430px] flex-1 flex-col justify-center py-10">
          <div className="mb-8">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[var(--gold-border)] bg-[var(--gold-tint)] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--gold-primary)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              {admin ? "Admin console" : "Secure account access"}
            </div>
            <h1 className="text-[30px] font-bold tracking-tight sm:text-[36px]">
              {isSignup ? "Create your account" : admin ? "Admin sign in" : "Welcome back"}
            </h1>
            <p className="mt-2 text-[13px] leading-6 text-[var(--text-secondary)]">
              {admin
                ? "This development-only sign-in does not provide production authentication or authorization."
                : isSignup
                ? "Set up your Traderprofx profile to explore the trading terminal."
                : "Sign in to continue to your Traderprofx trading workspace."}
            </p>
          </div>

          <form onSubmit={submit} noValidate className="space-y-4">
            {!admin && !supabase && (
              <div role="alert" className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-3 text-[12px] text-[var(--danger)]">
                Supabase is not configured. Add the project URL and publishable key to the ignored environment file before enabling sign-in.
              </div>
            )}
            {isSignup && (
              <label className="block">
                <span className="mb-2 block text-[12px] font-semibold">Full name</span>
                <span className="relative block">
                  <User className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    autoComplete="name"
                    placeholder="Alex Morgan"
                    className="h-12 w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] pl-11 pr-4 text-[13px] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--gold-border)]"
                  />
                </span>
              </label>
            )}

            <label className="block">
              <span className="mb-2 block text-[12px] font-semibold">Email address</span>
              <span className="relative block">
                <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  className="h-12 w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] pl-11 pr-4 text-[13px] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--gold-border)]"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-2 block text-[12px] font-semibold">Password</span>
              <span className="relative block">
                <LockKeyhole className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type={showPassword ? "text" : "password"}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  placeholder={isSignup ? "Minimum 8 characters" : "Enter your password"}
                  className="h-12 w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] pl-11 pr-12 text-[13px] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--gold-border)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </span>
            </label>

            {isSignup && (
              <label className="block">
                <span className="mb-2 block text-[12px] font-semibold">Confirm password</span>
                <span className="relative block">
                  <LockKeyhole className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Re-enter your password"
                    className="h-12 w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] pl-11 pr-4 text-[13px] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--gold-border)]"
                  />
                </span>
              </label>
            )}

            {!isSignup ? (
              <div className="flex justify-end">
                <button type="button" onClick={() => void requestPasswordReset()} className="text-[12px] font-semibold text-[var(--gold-primary)] hover:text-[var(--gold-hover)]">
                  Forgot password?
                </button>
              </div>
            ) : (
              <label className="flex items-start gap-2.5 text-[12px] leading-5 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(event) => setAcceptedTerms(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--gold-primary)]"
                />
                <span>
                  I confirm that I am at least 18 and accept the{" "}
                  <a
                    href="/terms"
                    className="font-semibold text-[var(--gold-primary)] underline decoration-[var(--gold-border)] underline-offset-2 hover:text-[var(--gold-hover)]"
                  >
                    Terms of Service
                  </a>{" "}
                  and{" "}
                  <a
                    href="/privacy"
                    className="font-semibold text-[var(--gold-primary)] underline decoration-[var(--gold-border)] underline-offset-2 hover:text-[var(--gold-hover)]"
                  >
                    Privacy Policy
                  </a>
                  .
                </span>
              </label>
            )}

            {error && (
              <div role="alert" className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-3 text-[12px] text-[var(--danger)]">
                {error}
              </div>
            )}
            {notice && (
              <div role="status" className="rounded-xl border border-[var(--gold-border)] bg-[var(--gold-tint)] px-3.5 py-3 text-[12px] text-[var(--text-primary)]">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--gold-primary)] text-[13px] font-bold text-[#111318] transition-colors hover:bg-[var(--gold-hover)] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {loading ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#111318]/30 border-t-[#111318]" />
                  {isSignup ? "Creating account..." : "Signing in..."}
                </>
              ) : (
                <>
                  {isSignup ? "Create account" : "Sign in"}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {!admin && <p className="mt-6 text-center text-[12px] text-[var(--text-secondary)]">
            {isSignup ? "Already have an account?" : "New to Traderprofx?"}{" "}
            <button type="button" onClick={() => onModeChange(isSignup ? "login" : "signup")} className="font-bold text-[var(--gold-primary)] hover:text-[var(--gold-hover)]">
              {isSignup ? "Sign in" : "Create account"}
            </button>
          </p>}
        </div>
      </main>

      <aside className="order-1 relative hidden min-h-screen overflow-hidden border-r border-[var(--border-main)] bg-[var(--bg-secondary)] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="absolute right-[-180px] top-[-180px] h-[420px] w-[420px] rounded-full border border-[var(--gold-border)] bg-[var(--gold-tint)]" />
        <div className="absolute bottom-[-220px] left-[-180px] h-[520px] w-[520px] rounded-full border border-[var(--border-main)]" />

        <div className="relative ml-auto rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] px-4 py-3 text-right">
          <div className="text-[10px] uppercase tracking-[0.14em] text-[var(--text-muted)]">Traderprofx services</div>
          <div className="mt-1 flex items-center justify-end gap-2 text-[12px] font-semibold">
            <span className="h-2 w-2 rounded-full bg-[var(--success)]" />
            Trading and M-Pesa enabled
          </div>
        </div>

        <div className="relative max-w-[600px]">
          <div className="mb-6 grid h-12 w-12 place-items-center rounded-xl border border-[var(--gold-border)] bg-[var(--gold-tint)] text-[var(--gold-primary)]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          {isSignup ? (
            <>
              <h2 className="text-[clamp(2rem,3.5vw,3.5rem)] font-bold leading-[1.12] tracking-tight">
                Create a secure Traderprofx account
              </h2>
              <p className="mt-5 max-w-[520px] text-[15px] leading-7 text-[var(--text-secondary)]">
                Manage your profile and preferences, trade with live market data, fund by M-Pesa, and request manual M-Pesa withdrawals.
              </p>
              <ul className="mt-7 space-y-4">
                {[
                  "Secure email and password authentication",
                  "Profile and preferences synced to your account",
                  "Private account data protected by row-level security",
                  "Live market data and server-settled trades",
                  "M-Pesa deposits through PayHero STK Push",
                  "Manual M-Pesa withdrawals reviewed by an admin",
                ].map((benefit) => (
                  <li key={benefit} className="flex items-center gap-3 text-[13px] font-semibold text-[var(--text-primary)]">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[var(--gold-border)] bg-[var(--gold-tint)]">
                      <Check className="h-3.5 w-3.5 text-[var(--gold-primary)]" />
                    </span>
                    {benefit}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h2 className="text-[clamp(2rem,3.5vw,3.5rem)] font-bold leading-[1.12] tracking-tight">
                Your trading workspace, securely
              </h2>
              <p className="mt-5 max-w-[520px] text-[15px] leading-7 text-[var(--text-secondary)]">
                Sign in to manage your Traderprofx profile, trade with live market data, and use M-Pesa deposits and manual withdrawals.
              </p>
              <div className="mt-8 grid grid-cols-3 gap-3">
                {[
                  ["Secure", "Account access"],
                  ["Live", "Market data"],
                  ["M-Pesa", "Cashier"],
                ].map(([value, label]) => (
                  <div key={label} className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
                    <div className="text-[22px] font-bold text-[var(--gold-primary)]">{value}</div>
                    <div className="mt-1 text-[11px] text-[var(--text-secondary)]">{label}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="relative flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <Check className="h-3.5 w-3.5 text-[var(--success)]" />
          Authentication is handled by Supabase Auth
        </div>
      </aside>
    </div>
  );
};
