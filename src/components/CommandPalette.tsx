// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState } from "react";

import { api, errorMessage } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import { copyText, cx, shortModel } from "../lib/format";
import type { EngineView, ModelRow, PageId } from "../lib/types";
import { useApp } from "../store";
import { Icon, type IconName } from "./Icon";
import { EngineMark, Pill, usePresence } from "./ui";

interface PaletteItem {
  id: string;
  group: "页面导航" | "快捷操作" | "切换本机模型";
  label: string;
  subtitle?: string;
  keywords?: string;
  icon?: IconName;
  engine?: EngineView;
  model?: ModelRow;
  loaded?: boolean;
  active?: boolean;
  shortcut?: string;
  run: () => void | Promise<void>;
}

const pageShortcuts: Array<{
  id: PageId;
  label: string;
  icon: IconName;
  shortcut: string;
  keywords: string;
}> = [
  { id: "chat", label: "对话", icon: "chat", shortcut: "⌘1", keywords: "chat 对话 聊天" },
  { id: "gallery", label: "画廊", icon: "image", shortcut: "⌘2", keywords: "gallery 画廊 图片 视频" },
  { id: "memory", label: "记忆", icon: "brain", shortcut: "⌘7", keywords: "memory 记忆 点滴 长期记忆 画像" },
  { id: "overview", label: "概览", icon: "overview", shortcut: "⌘3", keywords: "overview 概览 遥测 监控" },
  { id: "models", label: "模型", icon: "models", shortcut: "⌘4", keywords: "models 模型 权重 广场" },
  { id: "engines", label: "引擎", icon: "engines", shortcut: "⌘5", keywords: "engines 引擎 运行时" },
  { id: "logs", label: "日志", icon: "logs", shortcut: "⌘6", keywords: "logs 日志 终端" },
  { id: "plugins", label: "插件与技能", icon: "plugins", shortcut: "", keywords: "plugins 插件 技能 skill skills 工具箱" },
  { id: "settings", label: "设置", icon: "settings", shortcut: "⌘,", keywords: "settings 设置 偏好 外观" },
];

export function CommandPalette() {
  const open = useApp((state) => state.commandPaletteOpen);
  const setOpen = useApp((state) => state.setCommandPaletteOpen);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const gatewayPort = useApp((state) => state.snapshot?.settings.gatewayPort ?? 9000);
  const appearance = useApp((state) => state.snapshot?.settings.appearance ?? "system");
  const memoryEnabled = useApp((state) => state.snapshot?.settings.memoryEnabled ?? true);
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const switchModel = useApp((state) => state.switchModel);
  const selectedModel = useApp((state) => state.selectedModel);
  const sidebarCollapsed = useApp((state) => state.sidebarCollapsed);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const setSidebarCollapsed = useApp((state) => state.setSidebarCollapsed);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);
  const setSettingsSection = useApp((state) => state.setSettingsSection);
  const browserDockOpen = useApp((state) => state.browserDockOpen);
  const setBrowserDockOpen = useApp((state) => state.setBrowserDockOpen);
  const updateSettings = useApp((state) => state.updateSettings);
  const startNewChat = useApp((state) => state.startNewChat);
  const toast = useApp((state) => state.toast);

  const { mounted, state } = usePresence(open, 160);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const running = engines.find((engine) => engine.runtime.state === "ready");
    const starting = engines.find(
      (engine) =>
        engine.runtime.state === "starting" || engine.runtime.state === "loading",
    );
    const powerTarget =
      running ??
      starting ??
      engines.find((engine) => engine.active) ??
      engines.find((engine) => engine.installed) ??
      null;

    const gatewayBase =
      gateway?.baseUrl || `http://127.0.0.1:${gatewayPort}/v1`;

    const navItems: PaletteItem[] = pageShortcuts.map((item) => ({
      id: `nav:${item.id}`,
      group: "页面导航",
      label: item.label,
      subtitle: page === item.id ? "当前所在页面" : undefined,
      keywords: item.keywords,
      icon: item.icon,
      active: page === item.id,
      shortcut: item.shortcut || undefined,
      run: () => setPage(item.id),
    }));

    const actions: PaletteItem[] = [
      {
        id: "action:new-chat",
        group: "快捷操作",
        label: "新建对话",
        subtitle: "创建空白对话并跳转",
        keywords: "new chat 新建 对话",
        icon: "compose",
        shortcut: "⌘N",
        run: () => startNewChat(),
      },
      {
        id: "action:hub",
        group: "快捷操作",
        label: "打开模型广场",
        subtitle: "搜索 Hugging Face / ModelScope 仓库",
        keywords: "hub market 模型广场 搜索 下载",
        icon: "search",
        run: () => {
          setPage("models");
          setModelSquareOpen(true);
        },
      },
      {
        id: "action:sidebar",
        group: "快捷操作",
        label: sidebarCollapsed ? "显示边栏" : "隐藏边栏",
        keywords: "sidebar toggle 边栏 折叠",
        icon: "sidebar",
        shortcut: "⌃⌘S",
        run: () => setSidebarCollapsed(!sidebarCollapsed),
      },
      {
        id: "action:immersive-fullscreen",
        group: "快捷操作",
        label:
          fullscreenMode === "immersive"
            ? "退出突破刘海全屏"
            : "突破刘海全屏（沉浸模式）",
        subtitle: "铺满屏幕最顶端与刘海两侧，不创建独立全屏桌面",
        keywords: "fullscreen notch immersive 全屏 沉浸 刘海 顶栏",
        icon: "eye",
        shortcut: "⌃⌥⌘F",
        run: async () => {
          try {
            await api.toggleImmersiveFullscreen();
          } catch (error) {
            toast("info", errorMessage(error));
          }
        },
      },
      {
        id: "action:browser-dock",
        group: "快捷操作",
        label: browserDockOpen ? "收起浏览器侧栏" : "打开浏览器侧栏",
        subtitle: browserDockOpen
          ? "回到只有对话的布局"
          : "在右侧打开网页，和 AI 同时看",
        keywords: "browser 浏览器 侧栏 网页 web ai 上网 冲浪",
        icon: "globe",
        shortcut: "⌘8",
        active: browserDockOpen,
        run: () => setBrowserDockOpen(!browserDockOpen),
      },
      {
        id: "action:toggle-memory",
        group: "快捷操作",
        label: memoryEnabled ? "关闭长期记忆" : "开启长期记忆",
        subtitle: memoryEnabled ? "当前已启用跨对话记忆" : "当前已暂停记忆注入与记录",
        keywords: "memory toggle 记忆 长期记忆 开关",
        icon: "brain",
        active: memoryEnabled,
        run: async () => {
          await updateSettings({ memoryEnabled: !memoryEnabled });
          toast("success", !memoryEnabled ? "已开启长期记忆" : "已关闭长期记忆");
        },
      },
      {
        id: "action:manage-personas",
        group: "快捷操作",
        label: "管理人格预设",
        subtitle: "切换、编辑或新建聊天人格与去 AI 味提示词",
        keywords: "persona 人格 预设 角色 去AI味 提示词",
        icon: "persona",
        run: () => {
          setSettingsSection("personas");
          setPage("settings");
        },
      },
      {
        id: "action:manage-voices",
        group: "快捷操作",
        label: "管理语音音色",
        subtitle: "切换、编辑、新建或试听语音音色预设",
        keywords: "voice speech tts 声音 音色 语音 预设",
        icon: "speaker",
        run: () => {
          setSettingsSection("voice");
          setPage("settings");
        },
      },
      {
        id: "action:copy-gateway",
        group: "快捷操作",
        label: "复制本机网关地址",
        subtitle: gatewayBase,
        keywords: "gateway copy url openai claude 接口",
        icon: "copy",
        run: async () => {
          if (await copyText(gatewayBase)) {
            toast("success", "网关地址已复制");
          }
        },
      },
    ];

    if (powerTarget) {
      const isStopped =
        powerTarget.runtime.state === "stopped" ||
        powerTarget.runtime.state === "failed";
      actions.push({
        id: "action:power",
        group: "快捷操作",
        label: isStopped ? `启动 ${powerTarget.name}` : `停止 ${powerTarget.name}`,
        subtitle: powerTarget.lastModel ?? powerTarget.runtime.model ?? undefined,
        keywords: `engine power start stop 启动 停止 ${powerTarget.name}`,
        icon: "power",
        run: async () => {
          try {
            if (isStopped) {
              await api.startEngine(
                powerTarget.id,
                powerTarget.lastModel ?? powerTarget.runtime.model ?? null,
              );
              toast("info", `${powerTarget.name} 正在启动`);
            } else {
              await api.stopEngine(powerTarget.id);
              toast("success", `${powerTarget.name} 已停止`);
            }
          } catch (error) {
            toast("error", errorMessage(error));
          }
        },
      });
    }

    const appearances: Array<{
      id: "system" | "light" | "dark";
      label: string;
    }> = [
      { id: "system", label: "外观：跟随系统" },
      { id: "light", label: "外观：日间模式" },
      { id: "dark", label: "外观：夜间模式" },
    ];
    for (const mode of appearances) {
      const active = appearance === mode.id;
      actions.push({
        id: `appearance:${mode.id}`,
        group: "快捷操作",
        label: mode.label,
        keywords: `theme appearance 主题 外观 日间 夜间 ${mode.id}`,
        icon: "sliders",
        active,
        run: async () => {
          await updateSettings({ appearance: mode.id });
          toast("success", "外观已切换");
        },
      });
    }

    const modelItems: PaletteItem[] = [];
    for (const engine of engines) {
      for (const model of engine.models) {
        // Image weights are a capability, not a chat model to switch to.
        if (isImageModel(model)) continue;
        const loaded =
          engine.runtime.model === model.id ||
          engine.runtime.loadedModels.includes(model.id);
        const active = selectedModel === model.id;
        modelItems.push({
          id: `model:${engine.id}:${model.id}`,
          group: "切换本机模型",
          label: shortModel(model.id),
          subtitle: engine.name,
          keywords: `${model.id} ${engine.name} ${model.family ?? ""} ${model.quantization ?? ""}`,
          engine,
          model,
          loaded,
          active,
          run: () => {
            setPage("chat");
            void switchModel(engine.id, model.id);
          },
        });
      }
    }

    return [...navItems, ...actions, ...modelItems];
  }, [
    engines,
    gateway,
    gatewayPort,
    appearance,
    memoryEnabled,
    page,
    selectedModel,
    sidebarCollapsed,
    fullscreenMode,
    setPage,
    switchModel,
    setSidebarCollapsed,
    setModelSquareOpen,
    updateSettings,
    startNewChat,
    toast,
  ]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    const tokens = needle.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.label} ${item.subtitle ?? ""} ${item.keywords ?? ""}`.toLowerCase();
      return tokens.every((token) => hay.includes(token));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (!filtered.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % filtered.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + filtered.length) % filtered.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const chosen = filtered[activeIndex];
        if (chosen) {
          setOpen(false);
          void chosen.run();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, activeIndex, setOpen]);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    target?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, filtered.length]);

  const grouped = useMemo(() => {
    const order: PaletteItem["group"][] = ["页面导航", "快捷操作", "切换本机模型"];
    const sections: Array<{ group: PaletteItem["group"]; rows: Array<{ item: PaletteItem; index: number }> }> = [];
    let cursor = 0;
    const indexMap = new Map<string, number>();
    for (const item of filtered) {
      indexMap.set(item.id, cursor);
      cursor += 1;
    }
    for (const group of order) {
      const rows = filtered
        .filter((item) => item.group === group)
        .map((item) => ({ item, index: indexMap.get(item.id) ?? 0 }));
      if (rows.length) sections.push({ group, rows });
    }
    return sections;
  }, [filtered]);

  if (!mounted) return null;
  const closing = state === "closing";

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[14vh]">
      <div
        className={cx(
          "glass-scrim-soft absolute inset-0",
          closing ? "animate-backdrop-out" : "animate-backdrop-in",
        )}
        onClick={closing ? undefined : () => setOpen(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        className={cx(
          "glass-panel relative flex w-full max-w-[580px] flex-col overflow-hidden rounded-[18px]",
          closing ? "animate-modal-out pointer-events-none" : "animate-modal-in",
        )}
      >
        <div className="flex h-[52px] items-center gap-3 border-b border-line px-4">
          <Icon name="search" size={16} className="shrink-0 text-ink3" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="跳转页面、执行操作或切换本机模型…"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink3"
          />
          <kbd className="rounded-[6px] border border-line bg-well px-1.5 py-0.5 font-mono text-[10.5px] text-ink3">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[410px] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-[12.5px] text-ink3">
              没有匹配的命令或模型
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="mb-2.5 last:mb-0">
                <div className="px-2.5 py-1 text-[11px] font-medium tracking-[0.02em] text-ink3">
                  {section.group}
                </div>
                {section.rows.map(({ item, index }) => {
                  const selected = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-idx={index}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        setOpen(false);
                        void item.run();
                      }}
                      className={cx(
                        "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors duration-100 tactile",
                        selected
                          ? "bg-well text-ink"
                          : "border border-transparent text-ink2 hover:bg-well/55",
                      )}
                    >
                      {item.engine ? (
                        <EngineMark
                          engine={item.engine.id}
                          accent={item.engine.accent}
                          size={22}
                        />
                      ) : item.icon ? (
                        <span
                          className={cx(
                            "flex h-6 w-6 shrink-0 items-center justify-center",
                            selected ? "text-accent" : "text-ink3",
                          )}
                        >
                          <Icon name={item.icon} size={14} />
                        </span>
                      ) : null}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-ink">
                            {item.label}
                          </span>
                          {item.model?.quantization ? (
                            <Pill tone="neutral" className="h-[18px] px-1.5 font-mono text-[10px]">
                              {item.model.quantization}
                            </Pill>
                          ) : null}
                          {item.loaded ? (
                            <Pill tone="good" dot className="h-[18px] px-1.5 text-[10px]">
                              常驻
                            </Pill>
                          ) : null}
                        </div>
                        {item.subtitle ? (
                          <div className="truncate text-[11px] text-ink3">
                            {item.subtitle}
                          </div>
                        ) : null}
                      </div>

                      {item.active ? (
                        <Icon name="check" size={13} className="shrink-0 text-accent" />
                      ) : null}
                      {item.shortcut ? (
                        <kbd className="tactile-pill-well shrink-0 rounded-[5px] px-1.5 py-0.5 font-mono text-[10.5px] text-ink2">
                          {item.shortcut}
                        </kbd>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-well/35 px-4 py-2 text-[11px] text-ink3">
          <span>↑↓ 选择 · ↵ 执行 · Esc 关闭</span>
          <span className="num">{filtered.length} 项</span>
        </div>
      </div>
    </div>
  );
}
