import React, { useState } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { requireSupabase, supabase } from "../../lib/supabase";
import { TraderprofxLogo } from "../ui/TraderprofxLogo";
import { reportClientError } from "../../lib/backendApi";

export const AdminLoginPage: React.FC = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your admin email and password.");
      return;
    }

    setLoading(true);
    try {
      const client = requireSupabase();
      const { data, error: signInError } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) throw signInError;
      if (!data.user) throw new Error("Sign-in completed without a user. Try again.");

      const { data: admin, error: roleError } = await client
        .from("admin_users")
        .select("user_id")
        .eq("user_id", data.user.id)
        .maybeSingle();
      if (roleError) {
        await client.auth.signOut();
        throw new Error("Admin access is not set up yet. Run the SQL in supabase/admin_access.sql.");
      }
      if (!admin) {
        await client.auth.signOut();
        throw new Error("This account is not authorized for the admin dashboard.");
      }

      window.location.assign("/admin/dashboard");
    } catch (authError) {
      setError(reportClientError("Admin sign-in failed", authError, "Unable to sign in. Check your email and password, then try again."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative grid min-h-screen overflow-hidden bg-[#0c0f14] text-white lg:grid-cols-[1.08fr_.92fr]">
      <div className="pointer-events-none absolute -left-36 -top-40 h-[460px] w-[460px] rounded-full bg-[#f5c542]/[0.08] blur-3xl" />
      <section className="relative hidden flex-col justify-between border-r border-white/[0.07] p-12 lg:flex xl:p-16">
        <TraderprofxLogo size={40} showWordmark />
        <div className="max-w-xl">
          <div className="mb-6 grid h-12 w-12 place-items-center rounded-2xl border border-[#f5c542]/25 bg-[#f5c542]/[0.08] text-[#f5c542]"><ShieldCheck size={23} /></div>
          <p className="text-xs font-bold uppercase tracking-[.22em] text-[#f5c542]">Traderprofx administration</p>
          <h1 className="mt-4 text-5xl font-semibold leading-[1.12] tracking-tight xl:text-6xl">Your operations, in one place.</h1>
          <p className="mt-5 max-w-md text-base leading-7 text-white/55">Sign in with an authorized administrator account to continue to the control dashboard.</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-white/40"><LockKeyhole size={14} /> Protected administrator access</div>
      </section>

      <main className="relative flex min-h-screen items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[410px]">
          <div className="mb-12 flex items-center justify-between lg:hidden"><TraderprofxLogo size={36} showWordmark /><span className="rounded-full border border-[#f5c542]/20 bg-[#f5c542]/[0.07] px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-[#f5c542]">Admin</span></div>
          <div className="mb-8">
            <div className="mb-5 hidden h-11 w-11 place-items-center rounded-xl border border-[#f5c542]/20 bg-[#f5c542]/[0.07] text-[#f5c542] lg:grid"><KeyRound size={20} /></div>
            <p className="text-xs font-bold uppercase tracking-[.2em] text-[#f5c542]">Admin dashboard</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight">Sign in</h2>
            <p className="mt-2 text-sm leading-6 text-white/50">Use your administrator credentials to access the dashboard.</p>
          </div>

          {!supabase && <div role="status" className="mb-5 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-xs leading-5 text-white/60">Sign-in is temporarily unavailable. Please try again later.</div>}

          <form onSubmit={submit} className="space-y-5">
            <label className="block">
              <span className="mb-2 block text-xs font-semibold text-white/75">Email address</span>
              <span className="relative block"><Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-white/35" size={17} /><input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@example.com" className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-4 text-sm outline-none transition placeholder:text-white/25 focus:border-[#f5c542]/60 focus:ring-2 focus:ring-[#f5c542]/10" /></span>
            </label>
            <label className="block">
              <span className="mb-2 block text-xs font-semibold text-white/75">Password</span>
              <span className="relative block"><LockKeyhole className="absolute left-4 top-1/2 -translate-y-1/2 text-white/35" size={17} /><input type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-12 text-sm outline-none transition placeholder:text-white/25 focus:border-[#f5c542]/60 focus:ring-2 focus:ring-[#f5c542]/10" /><button type="button" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-white/40 hover:bg-white/[0.06] hover:text-white">{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></span>
            </label>
            {error && <div role="alert" className="rounded-xl border border-red-400/20 bg-red-400/[0.08] px-3.5 py-3 text-xs leading-5 text-red-200">{error}</div>}
            <button type="submit" disabled={loading || !supabase} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#f5c542] text-sm font-bold text-[#111318] transition hover:bg-[#ffda68] disabled:cursor-not-allowed disabled:opacity-50">{loading ? "Verifying access…" : <>Continue to dashboard <ArrowRight size={16} /></>}</button>
          </form>

          <p className="mt-7 text-center text-xs text-white/35">Admin accounts are provisioned by an existing project administrator.</p>
        </div>
      </main>
    </div>
  );
};
