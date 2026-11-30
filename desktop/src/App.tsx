// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect } from "react";

import { BootScreen, ThemeSync, ToastHost, Topbar } from "./components/Chrome";
import { Sidebar } from "./components/Sidebar";
import { ToolApprovalModal } from "./components/ToolApproval";
import { useApp } from "./store";
import { ChatPage } from "./pages/Chat";
import { EnginesPage } from "./pages/Engines";
import { GalleryPage } from "./pages/Gallery";
import { LogsPage } from "./pages/Logs";
import { ModelsPage } from "./pages/Models";
import { OverviewPage } from "./pages/Overview";
import { PluginsPage } from "./pages/Plugins";
import { SettingsPage } from "./pages/Settings";

export default function App() {
  const init = useApp((state) => state.init);
  const loading = useApp((state) => state.loading);
  const snapshot = useApp((state) => state.snapshot);
  const page = useApp((state) => state.page);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    document.documentElement.classList.toggle(
      "reduce-motion",
      snapshot?.settings.reduceMotion ?? false,
    );
  }, [snapshot?.settings.reduceMotion]);

  if (loading || !snapshot) {
    return (
      <>
        <ThemeSync />
        <BootScreen />
      </>
    );
  }

  return (
    <div className="flex h-screen min-h-0 bg-canvas text-ink">
      <ThemeSync />
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="min-h-0 flex-1 overflow-hidden">
          {page === "overview" ? <OverviewPage /> : null}
          {page === "chat" ? <ChatPage /> : null}
          {page === "gallery" ? <GalleryPage /> : null}
          {page === "models" ? <ModelsPage /> : null}
          {page === "engines" ? <EnginesPage /> : null}
          {page === "plugins" ? <PluginsPage /> : null}
          {page === "logs" ? <LogsPage /> : null}
          {page === "settings" ? <SettingsPage /> : null}
        </main>
      </div>
      <ToastHost />
      <ToolApprovalModal />
    </div>
  );
}
