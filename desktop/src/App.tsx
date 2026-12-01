// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect } from "react";

import { BootScreen, SidebarToggle, ThemeSync, ToastHost, Topbar } from "./components/Chrome";
import { CommandPalette } from "./components/CommandPalette";
import { Sidebar } from "./components/Sidebar";
import { ToolApprovalModal } from "./components/ToolApproval";
import { api, errorMessage } from "./lib/api";
import type { PageId } from "./lib/types";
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

  // 全局快捷键：⌘K 命令面板、⌃⌘S 边栏、⌘N 新对话、⌘, 设置、⌘1..6 切页。
  useEffect(() => {
    const numberPages: Record<string, PageId> = {
      Digit1: "chat",
      Digit2: "gallery",
      Digit3: "overview",
      Digit4: "models",
      Digit5: "engines",
      Digit6: "logs",
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (!event.metaKey || event.altKey || event.shiftKey) return;
      const state = useApp.getState();

      if (event.ctrlKey && event.code === "KeyS") {
        event.preventDefault();
        state.setSidebarCollapsed(!state.sidebarCollapsed);
        return;
      }
      if (event.ctrlKey) return;

      if (event.code === "KeyK") {
        event.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }
      if (event.code === "Comma") {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        state.setPage("settings");
        return;
      }
      if (event.code === "KeyN") {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        void api
          .newChat(null)
          .then((chat) => {
            state.applyChat(chat);
            state.setPage("chat");
          })
          .catch((error) => state.toast("error", errorMessage(error)));
        return;
      }
      const targetPage = numberPages[event.code];
      if (targetPage) {
        event.preventDefault();
        state.setCommandPaletteOpen(false);
        state.setPage(targetPage);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (loading || !snapshot) {
    return (
      <>
        <ThemeSync />
        <BootScreen />
      </>
    );
  }

  return (
    <div className="relative flex h-screen min-h-0 bg-canvas text-ink">
      <ThemeSync />
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="min-h-0 flex-1 overflow-hidden">
          <div key={page} className="h-full min-h-0 animate-page-enter">
            {page === "overview" ? <OverviewPage /> : null}
            {page === "chat" ? <ChatPage /> : null}
            {page === "gallery" ? <GalleryPage /> : null}
            {page === "models" ? <ModelsPage /> : null}
            {page === "engines" ? <EnginesPage /> : null}
            {page === "plugins" ? <PluginsPage /> : null}
            {page === "logs" ? <LogsPage /> : null}
            {page === "settings" ? <SettingsPage /> : null}
          </div>
        </main>
      </div>
      <SidebarToggle />
      <ToastHost />
      <CommandPalette />
      <ToolApprovalModal />
    </div>
  );
}
