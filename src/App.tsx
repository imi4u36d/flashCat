// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect } from "react";

import {
  BootScreen,
  FullscreenSync,
  GlassRepaintSync,
  ThemeSync,
  ToastHost,
  Topbar,
} from "./components/Chrome";
import { CommandPalette } from "./components/CommandPalette";
import { api, errorMessage } from "./lib/api";
import type { PageId } from "./lib/types";
import { useApp } from "./store";
import { ChatPage } from "./pages/Chat";
import { OverviewPage } from "./pages/Overview";
import { SettingsPage } from "./pages/Settings";

export default function App() {
  const init = useApp((state) => state.init);
  const loading = useApp((state) => state.loading);
  const hasSnapshot = useApp((state) => state.snapshot !== null);
  // App 是 Topbar / 当前页的父节点：这里不能再订阅整个 snapshot，
  // 否则下载进度、引擎状态、聊天落盘都会把整棵 UI 重新渲染一遍。
  const reduceMotion = useApp((state) => state.snapshot?.settings.reduceMotion ?? false);
  const page = useApp((state) => state.page);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    document.documentElement.classList.toggle("reduce-motion", reduceMotion);
  }, [reduceMotion]);

  // 全局快捷键：⌘K 命令面板、⌃⌥⌘F 突破刘海全屏、⌘N 新对话、⌘, 设置、⌘1/⌘2 切页。
  useEffect(() => {
    const numberPages: Record<string, PageId> = {
      Digit1: "chat",
      Digit2: "overview",
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (!event.metaKey || event.shiftKey) return;
      const state = useApp.getState();

      if (event.ctrlKey && event.altKey && event.code === "KeyF") {
        event.preventDefault();
        void api
          .toggleImmersiveFullscreen()
          .catch((error) => state.toast("info", errorMessage(error)));
        return;
      }
      if (event.altKey) return;

      if (event.ctrlKey && event.code === "KeyF") {
        if (state.fullscreenMode === "immersive") {
          event.preventDefault();
          void api.exitFullscreen().catch(() => undefined);
        }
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
        void state.startNewChat();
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

  if (loading || !hasSnapshot) {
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
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
        <Topbar />
        <div className="flex min-h-0 flex-1">
          <main className="min-h-0 flex-1 overflow-hidden">
            <div key={page} className="h-full min-h-0 animate-page-enter">
              {page === "overview" ? <OverviewPage /> : null}
              {page === "chat" ? <ChatPage /> : null}
              {page === "settings" ? <SettingsPage /> : null}
            </div>
          </main>
        </div>
      </div>
      <FullscreenSync />
      <GlassRepaintSync />
      <ToastHost />
      <CommandPalette />
    </div>
  );
}
