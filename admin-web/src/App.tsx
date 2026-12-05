import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { LoginPage } from "@/pages/LoginPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { WorkersPage } from "@/pages/WorkersPage";
import { AnalyticsPage } from "@/pages/AnalyticsPage";
import { ZonesPage } from "@/pages/ZonesPage";
import { AlertsPage } from "@/pages/AlertsPage";
import { BroadcastPage } from "@/pages/BroadcastPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { useAppStore } from "@/store/useAppStore";

const ProtectedShell: React.FC = () => {
  const user = useAppStore((s) => s.user);
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <AppShell />;
};

export const App: React.FC = () => {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<ProtectedShell />}>
            <Route index element={<Navigate to="/overview" replace />} />
            <Route path="overview" element={<OverviewPage />} />
            <Route path="workers" element={<WorkersPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="zones" element={<ZonesPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="broadcast" element={<BroadcastPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  );
};

export default App;
