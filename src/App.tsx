import React, { useEffect, useState } from "react";
import { TradingProvider, useTrading } from "./context/TradingContext";
import { Header } from "./components/layout/Header";
import { MobileHeader } from "./components/layout/MobileHeader";
import { MobileBottomNav } from "./components/layout/MobileBottomNav";
import { MobileDrawer } from "./components/layout/MobileDrawer";
import { LiveChatDrawer } from "./components/layout/LiveChatDrawer";
import { ActivitySidebar } from "./components/trading/ActivitySidebar";
import { TradingChart } from "./components/chart/TradingChart";
import { ExecutionPanel } from "./components/trading/ExecutionPanel";
import { MobileTradingView } from "./components/trading/MobileTradingView";
import { LandingPage } from "./components/pages/LandingPage";
import { TradersHubPage } from "./components/pages/TradersHubPage";
import { MpesaDepositPage } from "./components/pages/MpesaDepositPage";
import { AdminDepositsPage } from "./components/pages/AdminDepositsPage";
import { AdminMarketControlsPage } from "./components/pages/AdminMarketControlsPage";
import { HistoryPage } from "./components/pages/HistoryPage";
import { PositionsPage } from "./components/pages/PositionsPage";
import { AIPage } from "./components/pages/AIPage";
import { ChatPage } from "./components/pages/ChatPage";
import { SettingsPage } from "./components/pages/SettingsPage";
import { ReferEarnPage } from "./components/pages/ReferEarnPage";
import { HelpCentrePage } from "./components/pages/HelpCentrePage";
import { ResponsibleTradingPage } from "./components/pages/ResponsibleTradingPage";
import { ToastContainer } from "./components/ui/ToastContainer";
import { LogoutModal } from "./components/ui/LogoutModal";
import { AuthPage } from "./components/pages/AuthPage";
import { TermsPage } from "./components/pages/TermsPage";
import { PrivacyPage } from "./components/pages/PrivacyPage";
import { AdminLoginPage } from "./components/pages/AdminLoginPage";
import { AdminDashboard } from "./components/pages/AdminDashboard";
import { AdminWithdrawalsPage } from "./components/pages/AdminWithdrawalsPage";
import { WithdrawPage } from "./components/pages/WithdrawPage";
import { requireSupabase } from "./lib/supabase";
import { reportClientError } from "./lib/backendApi";

const AuthShell: React.FC = () => {
  const { isAuthenticated, authLoading } = useTrading();
  const [mode, setMode] = useState<"login" | "signup">(
    window.location.pathname === "/" || window.location.pathname.startsWith("/signup")
      ? "signup"
      : "login",
  );

  const changeMode = (nextMode: "login" | "signup") => {
    setMode(nextMode);
    window.history.pushState({}, "", nextMode === "signup" ? "/signup" : "/login");
  };

  const completeAuth = () => {
    window.history.replaceState({}, "", "/");
  };

  useEffect(() => {
    if (!authLoading && isAuthenticated) window.location.replace("/");
  }, [authLoading, isAuthenticated]);

  if (authLoading || isAuthenticated) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg-main)] text-[var(--text-secondary)]">
        Checking your secure session…
      </div>
    );
  }

  return <AuthPage mode={mode} onSuccess={completeAuth} onModeChange={changeMode} />;
};

const TerminalShell: React.FC = () => {
  const { activePage, isAuthenticated, authLoading, logout, pushToast } = useTrading();
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  if (authLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg-main)] text-[var(--text-secondary)]">
        Checking your secure session…
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AuthPage mode="signup" onSuccess={() => window.location.assign("/")} onModeChange={(mode) => {
      window.location.assign(mode === "signup" ? "/signup" : "/login");
    }} />;
  }

  if (activePage === "landing") {
    return (
      <>
        <LandingPage />
        <LiveChatDrawer />
        <ToastContainer />
      </>
    );
  }

  return (
    <div className="min-h-screen md:h-screen flex flex-col bg-[var(--bg-main)] text-[var(--text-primary)] md:overflow-hidden">
      <Header onRequestLogout={() => setLogoutModalOpen(true)} />
      <MobileHeader />

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col md:flex-row min-h-0 min-w-0">
        {activePage === "trade" && (
          <>
            {/* Desktop Three-Section Trading Terminal */}
            <div className="hidden md:flex flex-1 min-h-0 min-w-0">
              <ActivitySidebar />
              <TradingChart />
              <ExecutionPanel />
            </div>

            {/* Dedicated Mobile Trading Layout */}
            <MobileTradingView />
          </>
        )}

        {activePage === "hub" && <TradersHubPage />}
        {activePage === "deposit" && <MpesaDepositPage />}
        {activePage === "withdraw" && <WithdrawPage />}
        {activePage === "history" && <HistoryPage />}
        {activePage === "positions" && <PositionsPage />}
        {activePage === "ai" && <AIPage />}
        {activePage === "chat" && <ChatPage />}
        {activePage === "settings" && <SettingsPage />}
        {activePage === "refer" && <ReferEarnPage />}
        {activePage === "help" && <HelpCentrePage />}
        {activePage === "responsible" && <ResponsibleTradingPage />}
      </main>

      <MobileBottomNav />
      <MobileDrawer onRequestLogout={() => setLogoutModalOpen(true)} />
      <LiveChatDrawer />
      <LogoutModal
        open={logoutModalOpen}
        onCancel={() => setLogoutModalOpen(false)}
        onConfirm={() => {
          setLogoutModalOpen(false);
          void logout().catch((error: unknown) => {
            pushToast({
              title: "Sign out failed",
              description: reportClientError("Sign-out failed", error, "We could not sign you out. Please try again."),
              variant: "danger",
            });
          });
        }}
      />
      <ToastContainer />
    </div>
  );
};

const AdminDepositsShell: React.FC = () => {
  const { isAuthenticated, authLoading } = useTrading();

  if (authLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg-main)] text-[var(--text-secondary)]">
        Checking your secure session…
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AdminLoginPage />;
  }

  return <AdminRoleGate><AdminDepositsPage /></AdminRoleGate>;
};

const AdminMarketControlsShell: React.FC = () => {
  const { isAuthenticated, authLoading } = useTrading();

  if (authLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg-main)] text-[var(--text-secondary)]">
        Checking your secure session…
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AdminLoginPage />;
  }

  return <AdminRoleGate><AdminMarketControlsPage /></AdminRoleGate>;
};

const AdminRoleGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, authLoading } = useTrading();
  const [accessState, setAccessState] = useState<"checking" | "allowed" | "denied">("checking");

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      setAccessState("denied");
      return;
    }
    let active = true;
    void (async () => {
      try {
        const client = requireSupabase();
        const { data: { user } } = await client.auth.getUser();
        if (!user) throw new Error("Missing authenticated user");
        const { data, error } = await client.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
        if (error || !data) throw new Error("Admin access required");
        if (active) setAccessState("allowed");
      } catch {
        if (active) {
          setAccessState("denied");
          if (isAuthenticated) await requireSupabase().auth.signOut();
        }
      }
    })();
    return () => { active = false; };
  }, [authLoading, isAuthenticated]);

  useEffect(() => {
    if (!authLoading && accessState === "denied") window.location.replace("/admin/login");
  }, [authLoading, accessState]);

  if (authLoading || accessState !== "allowed") {
    return <div className="grid min-h-screen place-items-center bg-[var(--bg-main)] text-[var(--text-secondary)]">Checking administrator access…</div>;
  }
  return <>{children}</>;
};

const AdminDashboardShell: React.FC = () => {
  return <AdminRoleGate><AdminDashboard /></AdminRoleGate>;
};
const AdminWithdrawalsShell: React.FC = () => <AdminRoleGate><AdminWithdrawalsPage /></AdminRoleGate>;

export default function App() {
  if (window.location.pathname === "/terms" || window.location.pathname === "/terms/") {
    return <TermsPage />;
  }

  if (window.location.pathname === "/privacy" || window.location.pathname === "/privacy/") {
    return <PrivacyPage />;
  }

  const isAdminDepositsRoute =
    window.location.pathname === "/admin/deposits" ||
    window.location.pathname === "/admin/deposits/";
  const isAdminMarketsRoute =
    window.location.pathname === "/admin/markets" ||
    window.location.pathname === "/admin/markets/";
  const isAdminLoginRoute = window.location.pathname === "/admin/login" || window.location.pathname === "/admin/login/";
  const isAdminDashboardRoute = window.location.pathname === "/admin" ||
    window.location.pathname === "/admin/" ||
    window.location.pathname === "/admin/dashboard" ||
    window.location.pathname === "/admin/dashboard/";
  const isAdminWithdrawalsRoute = window.location.pathname === "/admin/withdrawals" || window.location.pathname === "/admin/withdrawals/";

  const isAuthRoute =
    window.location.pathname === "/login" ||
    window.location.pathname === "/login/" ||
    window.location.pathname === "/signup" ||
    window.location.pathname === "/signup/";

  return (
    <TradingProvider>
      {isAdminLoginRoute ? (
        <AdminLoginPage />
      ) : isAdminDashboardRoute ? (
        <AdminDashboardShell />
      ) : isAdminWithdrawalsRoute ? (
        <AdminWithdrawalsShell />
      ) : isAdminDepositsRoute ? (
        <AdminDepositsShell />
      ) : isAdminMarketsRoute ? (
        <AdminMarketControlsShell />
      ) : isAuthRoute ? (
        <AuthShell />
      ) : (
        <TerminalShell />
      )}
    </TradingProvider>
  );
}
