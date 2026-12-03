// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import {
  Button,
  Card,
  CopyButton,
  Field,
  IconButton,
  Input,
  Modal,
  Pill,
  Segmented,
  Switch,
  Textarea,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { accentPresets } from "../lib/accent";
import { copyText } from "../lib/format";
import type { Settings } from "../lib/types";
import { useApp } from "../store";

const sections = [
  { id: "general", label: "通用", icon: "sliders" },
  { id: "type", label: "大小/字体", icon: "book" },
  { id: "source", label: "模型来源", icon: "globe" },
  { id: "interface", label: "接口", icon: "link" },
  { id: "chat", label: "对话", icon: "chat" },
  { id: "plugins", label: "插件", icon: "plugins" },
  { id: "about", label: "关于", icon: "info" },
] as const;

type SectionId = (typeof sections)[number]["id"];

export function SettingsPage() {
  const settings = useApp((state) => state.snapshot?.settings);
  const enginesAll = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const plugins = useApp((state) => state.snapshot?.plugins) ?? [];
  const skills = useApp((state) => state.snapshot?.skills) ?? [];
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const version = useApp((state) => state.snapshot?.version) ?? "";
  const defaultEngine = useApp((state) => state.snapshot?.defaultEngine ?? null);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const updateSettings = useApp((state) => state.updateSettings);
  const setPage = useApp((state) => state.setPage);
  const setSidebarCollapsed = useApp((state) => state.setSidebarCollapsed);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const setPluginsTab = useApp((state) => state.setPluginsTab);

  const [section, setSection] = useState<SectionId>("general");
  const navRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [navIndicator, setNavIndicator] = useState<{
    top: number;
    height: number;
    ready: boolean;
  }>({ top: 6, height: 34, ready: false });

  useLayoutEffect(() => {
    const activeEl = navRefs.current[section];
    if (!activeEl) return;
    setNavIndicator((prev) => ({
      top: activeEl.offsetTop,
      height: activeEl.offsetHeight,
      ready: prev.ready || prev.top !== 6 || section !== "general",
    }));
  }, [section]);
  const [draft, setDraft] = useState<Settings | null>(settings ?? null);
  const [gatewayPort, setGatewayPort] = useState(String(settings?.gatewayPort ?? 9000));
  const [scale, setScale] = useState<"small" | "normal" | "large">(
    (localStorage.getItem("flashcat.uiScale") as "small" | "normal" | "large") ?? "normal",
  );
  const [resetOpen, setResetOpen] = useState(false);

  useEffect(() => {
    if (settings) {
      setDraft(settings);
      setGatewayPort(String(settings.gatewayPort));
    }
  }, [settings]);

  useEffect(() => {
    localStorage.setItem("flashcat.uiScale", scale);
    document.documentElement.style.fontSize =
      scale === "small" ? "13px" : scale === "large" ? "15.5px" : "14px";
  }, [scale]);

  if (!settings || !draft || !gateway || !hardware) return null;
  const engines = enginesAll.filter((engine) => engine.installed);
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort}/v1`;

  const save = async (patch: Partial<Settings>, label = "设置已保存") => {
    try {
      await updateSettings(patch);
      toast("success", label);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const restartGateway = async () => {
    try {
      const port = Number(gatewayPort);
      if (!port || port < 1024 || port > 65535) {
        toast("warning", "端口应在 1024–65535 之间");
        return;
      }
      await api.restartGateway(port);
      await refresh();
      toast("success", `网关已监听 127.0.0.1:${port}`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const toggleLaunch = async (enabled: boolean) => {
    try {
      await api.setLaunchAtLogin(enabled);
      await updateSettings({ launchAtLogin: enabled });
      toast("success", enabled ? "已写入登录项" : "已移除登录项");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1180px] items-start gap-4 px-6 pb-10 pt-4">
        <Card className="relative sticky top-0 w-[226px] shrink-0 bg-well/60 p-1.5">
          <span
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute left-1.5 right-1.5 top-0 rounded-[8px] bg-surface shadow-sm",
              navIndicator.ready &&
                "transition-[transform,height] duration-[250ms] ease-[var(--ease-spring)]",
            )}
            style={{
              height: navIndicator.height,
              transform: `translateY(${navIndicator.top}px)`,
            }}
          />
          {sections.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  navRefs.current[item.id] = el;
                }}
                type="button"
                onClick={() => setSection(item.id)}
                className={cx(
                  "relative z-10 flex h-[34px] w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[12px] transition-colors duration-150 tactile",
                  active
                    ? "font-medium text-ink"
                    : "text-ink2 hover:text-ink",
                )}
              >
                <Icon name={item.icon} size={15} className={active ? "text-accent" : undefined} />
                {item.label}
              </button>
            );
          })}
        </Card>

        <div key={section} className="min-w-0 flex-1 space-y-2.5 animate-page-enter">
          {section === "general" ? (
            <>
              <Card className="px-4 py-1">
                <SettingRow
                  title="外观"
                  detail="跟随系统自动切换日间与夜间，或固定模式"
                  control={
                    <Segmented
                      value={draft.appearance}
                      onChange={(value) => {
                        setDraft({ ...draft, appearance: value });
                        void save({ appearance: value }, "外观已切换");
                      }}
                      options={[
                        { value: "system", label: "跟随系统" },
                        { value: "light", label: "日间" },
                        { value: "dark", label: "夜间" },
                      ]}
                    />
                  }
                />
              </Card>

              <Card className="p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[12.5px] font-semibold text-ink">主题色</div>
                      <div className="mt-0.5 text-[10.5px] text-ink3">
                        默认图标橙；只影响强调色，状态色与引擎色不跟随
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void save({ accentPreset: "iconOrange", accentSeed: null }, "已恢复图标橙")}
                      className="h-[24px] rounded-full border border-line px-2.5 text-[10px] text-ink2 hover:border-line-strong"
                    >
                      恢复默认
                    </button>
                  </div>
                  <div className="mt-3 flex items-center gap-2.5">
                    {accentPresets.map((preset) => {
                      const selected = draft.accentPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.label}
                          onClick={() => {
                            setDraft({ ...draft, accentPreset: preset.id });
                            void save({ accentPreset: preset.id }, `主题色：${preset.label}`);
                          }}
                          className={cx(
                            "relative flex h-[22px] w-[22px] items-center justify-center rounded-full transition-transform duration-200 ease-[var(--ease-spring-snappy)] hover:scale-115 active:scale-95",
                            selected && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
                          )}
                          style={{ background: preset.color }}
                        >
                          {selected ? (
                            <span className="animate-pop-in flex h-[17px] w-[17px] items-center justify-center rounded-full bg-white/90 text-[#1d1d1f] shadow-sm">
                              <Icon name="check" size={9} strokeWidth={3} />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                    <div className="ml-2 flex items-center gap-2">
                      <span className="text-[10.5px] text-ink3">自定义</span>
                      <label
                        className="relative h-[18px] w-[48px] cursor-pointer overflow-hidden rounded-full border border-line"
                        style={{
                          background:
                            "linear-gradient(90deg, #7c3aed 0%, #ec4899 38%, #f59e0b 70%, #10b981 100%)",
                        }}
                        title="选择自定义强调色"
                      >
                        <input
                          type="color"
                          className="absolute inset-0 cursor-pointer opacity-0"
                          value={draft.accentSeed ? `#${draft.accentSeed.toString(16).padStart(6, "0")}` : "#7c3aed"}
                          onChange={(event) => {
                            const seed = Number.parseInt(event.target.value.slice(1), 16);
                            setDraft({ ...draft, accentPreset: "custom", accentSeed: seed });
                            void save({ accentPreset: "custom", accentSeed: seed }, "主题色已更新");
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2 rounded-[9px] bg-accent-soft px-3 py-2">
                    <span className="inline-flex h-[18px] items-center rounded-full bg-accent-fill px-2 text-[9px] font-medium text-on-accent">
                      概览
                    </span>
                    <svg viewBox="0 0 120 16" className="h-4 w-[120px]" fill="none">
                      <path
                        d="M2 11 C12 2, 18 15, 28 8 S44 1, 54 9 S70 15, 80 6 S100 2, 118 10"
                        stroke="var(--accent)"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="ml-auto h-[14px] w-[24px] rounded-full bg-accent-fill/70" />
                    <span className="flex h-[16px] w-[16px] items-center justify-center rounded-full bg-accent-fill text-[8px] text-on-accent">
                      <Icon name="check" size={8} strokeWidth={3} />
                    </span>
                  </div>
              </Card>

              <Card className="divide-y divide-line px-4">
                <SettingRow
                  title="显示边栏"
                  detail="会话导航与工作区；关闭后内容区占满窗口"
                  control={
                    <Switch
                      checked={settings.sidebarVisible}
                      onChange={(visible) => setSidebarCollapsed(!visible)}
                      label="显示边栏"
                    />
                  }
                />
                <SettingRow
                  title="突破刘海全屏"
                  detail="快捷键 ⌃⌥⌘F；铺满屏幕最顶端与刘海两侧，不创建独立全屏桌面"
                  control={
                    <Switch
                      checked={fullscreenMode === "immersive"}
                      onChange={(value) => {
                        void api
                          .setImmersiveFullscreen(value)
                          .catch((error) => toast("info", errorMessage(error)));
                      }}
                      label="突破刘海全屏"
                    />
                  }
                />
                <SettingRow
                  title="减少动态效果"
                  detail="关闭淡入、呼吸与轨道动画"
                  control={
                    <Switch
                      checked={draft.reduceMotion}
                      onChange={(value) => {
                        setDraft({ ...draft, reduceMotion: value });
                        void save({ reduceMotion: value });
                      }}
                      label="减少动态效果"
                    />
                  }
                />
                <SettingRow
                  title="登录时启动"
                  detail="加入 macOS 登录项"
                  control={
                    <Switch
                      checked={settings.launchAtLogin}
                      onChange={(value) => void toggleLaunch(value)}
                      label="登录时启动"
                    />
                  }
                />
                <SettingRow
                  title="随应用启动引擎"
                  detail="打开应用时拉起默认引擎"
                  control={
                    <Switch
                      checked={draft.autoStartEngine}
                      onChange={(value) => {
                        setDraft({ ...draft, autoStartEngine: value });
                        void save({ autoStartEngine: value });
                      }}
                      label="随应用启动引擎"
                    />
                  }
                />
                <SettingRow
                  title="默认引擎"
                  detail="只影响下次启动，不会停掉正在服务的引擎"
                  control={
                    <select
                      value={settings.defaultEngine ?? defaultEngine ?? ""}
                      onChange={async (event) => {
                        const engine = event.target.value;
                        if (!engine) return;
                        try {
                          await api.setDefaultEngine(engine);
                          await refresh();
                          toast("success", "默认引擎已更新");
                        } catch (error) {
                          toast("error", errorMessage(error));
                        }
                      }}
                      className="h-8 rounded-lg border border-line bg-canvas px-2 text-[11px] text-ink outline-none focus:border-accent-line"
                    >
                      <option value="">未选择</option>
                      {engines.map((engine) => (
                        <option key={engine.id} value={engine.id}>
                          {engine.name}
                        </option>
                      ))}
                    </select>
                  }
                />
              </Card>

              <Card className="divide-y divide-line px-4">
                <SettingRow
                  title="首次启动引导"
                  detail="重新打开引擎安装页"
                  control={
                    <button
                      type="button"
                      onClick={() => setPage("engines")}
                      className="h-[26px] rounded-full border border-line px-2.5 text-[10.5px] text-ink2 hover:border-line-strong"
                    >
                      打开
                    </button>
                  }
                />
                <SettingRow
                  title="恢复默认"
                  detail="外观、主题、启动与默认对话参数"
                  control={
                    <button
                      type="button"
                      onClick={() => setResetOpen(true)}
                      className="h-[26px] rounded-full border border-line px-2.5 text-[10.5px] text-ink2 hover:border-line-strong"
                    >
                      恢复
                    </button>
                  }
                />
              </Card>
            </>
          ) : null}

          {section === "type" ? (
            <Card className="p-4">
              <SettingRow
                title="界面字号"
                detail="只影响窗口内的字号；原生控件随系统设置"
                control={
                  <Segmented
                    value={scale}
                    onChange={setScale}
                    options={[
                      { value: "small", label: "小" },
                      { value: "normal", label: "标准" },
                      { value: "large", label: "大" },
                    ]}
                  />
                }
              />
              <p className="mt-3 border-t border-line pt-3 text-[10.5px] leading-4 text-ink3">
                内容区按 14px 基准排版，字段与正文使用同一档字号。系统级辅助功能里的“更大文本”仍然优先生效。
              </p>
            </Card>
          ) : null}

          {section === "source" ? (
            <Card className="p-4">
              <SectionTitle
                title="模型来源"
                detail="模型广场可搜索、查看并下载 Hugging Face / HF-Mirror / ModelScope 仓库"
              />
              <div className="mt-3 space-y-3">
                <Field
                  label="默认来源"
                  hint="ModelScope 走官方地址；HF-Mirror 固定走 hf-mirror.com"
                >
                  <Segmented
                    value={
                      draft.hubSource === "hfMirror" ||
                      draft.hubSource === "modelScope"
                        ? draft.hubSource
                        : "huggingFace"
                    }
                    onChange={(value) => setDraft({ ...draft, hubSource: value })}
                    options={[
                      { value: "huggingFace", label: "Hugging Face" },
                      { value: "hfMirror", label: "HF-Mirror" },
                      { value: "modelScope", label: "ModelScope" },
                    ]}
                  />
                </Field>
                <Field label="Hugging Face 端点" hint="留空使用 https://huggingface.co">
                  <Input
                    value={draft.hfEndpoint}
                    placeholder="https://huggingface.co"
                    onChange={(event) => setDraft({ ...draft, hfEndpoint: event.target.value })}
                  />
                </Field>
                <Field label="访问令牌" hint="只发给 Hugging Face；受限仓库才需要">
                  <Input
                    type="password"
                    value={draft.hfToken}
                    placeholder="hf_…"
                    onChange={(event) => setDraft({ ...draft, hfToken: event.target.value })}
                  />
                </Field>
              </div>
              <div className="mt-4 flex justify-end border-t border-line pt-3">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    void save(
                      {
                        hfEndpoint: draft.hfEndpoint.trim(),
                        hfToken: draft.hfToken.trim(),
                        hubSource:
                          draft.hubSource === "hfMirror" ||
                          draft.hubSource === "modelScope"
                            ? draft.hubSource
                            : "huggingFace",
                      },
                      "模型来源已保存",
                    )
                  }
                >
                  保存来源
                </Button>
              </div>
            </Card>
          ) : null}

          {section === "interface" ? (
            <Card className="p-4">
              <SectionTitle title="接口" detail="网关随应用启动，始终监听回环；同时说 OpenAI 与 Anthropic 两种方言" />
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-well/50 px-3 py-2.5">
                <span
                  className={cx(
                    "h-2 w-2 rounded-full",
                    gateway.running ? "bg-good breathing-dot" : "bg-bad",
                  )}
                />
                <span className="text-[11.5px] font-medium text-ink">
                  {gateway.running ? "运行中" : "未运行"}
                </span>
                <span className="selectable font-mono text-[10.5px] text-ink2">{gatewayBase}</span>
                <CopyButton text={gatewayBase} label="复制网关地址" className="ml-auto" />
              </div>
              <SettingRow
                title="网关端口"
                detail="冲突时自动顺延；客户端用上面的 Base URL"
                control={
                  <Input
                    value={gatewayPort}
                    onChange={(event) => setGatewayPort(event.target.value.replace(/\D/g, ""))}
                    className="h-8 w-[88px] text-right font-mono text-[11px]"
                  />
                }
              />
              <SettingRow
                title="鉴权"
                detail="本地网关不校验 API Key；填任意字符串即可"
                control={<Pill tone="neutral">关闭</Pill>}
              />
              <div className="mt-3 flex justify-end gap-1.5 border-t border-line pt-3">
                <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(gatewayBase)}>
                  复制 Base URL
                </Button>
                <Button size="sm" variant="primary" onClick={() => void restartGateway()}>
                  重启网关
                </Button>
              </div>
            </Card>
          ) : null}

          {section === "chat" ? (
            <Card className="p-4">
              <SectionTitle title="对话" detail="新建请求使用这些参数；思考等级也可以在对话输入框底部点击切换" />
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="温度" hint={`${draft.temperature.toFixed(2)} · 越高越发散`}>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={draft.temperature}
                    onChange={(event) => setDraft({ ...draft, temperature: Number(event.target.value) })}
                    className="w-full accent-[var(--accent-fill)]"
                  />
                </Field>
                <Field label="Top P" hint={`${draft.topP.toFixed(2)}`}>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={draft.topP}
                    onChange={(event) => setDraft({ ...draft, topP: Number(event.target.value) })}
                    className="w-full accent-[var(--accent-fill)]"
                  />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <Field label="最大输出" hint="0 = 模型自身上限" className="w-[160px]">
                  <Input
                    type="number"
                    min={0}
                    value={draft.maxTokens || ""}
                    placeholder="不限制"
                    onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) || 0 })}
                  />
                </Field>
                <div>
                  <span className="mb-1.5 block text-[11px] text-ink2">思考模式</span>
                  <Segmented
                    value={draft.thinkingMode}
                    onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
                    options={[
                      { value: "off", label: "关闭" },
                      { value: "on", label: "开启" },
                    ]}
                  />
                </div>
                {draft.thinkingMode === "on" ? (
                  <div>
                    <span className="mb-1.5 block text-[11px] text-ink2">推理等级</span>
                    <Segmented
                      size="sm"
                      value={draft.reasoningEffort}
                      onChange={(value) => setDraft({ ...draft, reasoningEffort: value })}
                      options={[
                        { value: "low", label: "Low" },
                        { value: "medium", label: "Medium" },
                        { value: "high", label: "High" },
                        { value: "xhigh", label: "XHigh" },
                      ]}
                    />
                  </div>
                ) : null}
              </div>
              <div className="mt-3">
                <Field label="系统提示" hint="每条新请求作为 system 消息发送">
                  <Textarea
                    rows={3}
                    value={draft.systemPrompt}
                    placeholder="留空则不发送 system 消息"
                    onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
                  />
                </Field>
              </div>
              <div className="mt-4 flex justify-end gap-1.5 border-t border-line pt-3">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      temperature: 0.7,
                      topP: 0.95,
                      maxTokens: 0,
                      thinkingMode: "on",
                      reasoningEffort: "medium",
                    })
                  }
                >
                  恢复默认
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    void save({
                      temperature: draft.temperature,
                      topP: draft.topP,
                      maxTokens: draft.maxTokens,
                      thinkingMode: draft.thinkingMode,
                      reasoningEffort: draft.reasoningEffort,
                      systemPrompt: draft.systemPrompt,
                    })
                  }
                >
                  保存对话参数
                </Button>
              </div>
            </Card>
          ) : null}

          {section === "plugins" ? (
            <div className="space-y-2.5">
              <Card className="p-4">
                <SectionTitle title="插件" detail="目录里的声明式包；扫描不执行任何插件代码" />
                <SettingRow
                  title="已启用"
                  detail={`${plugins.filter((plugin) => plugin.enabled).length} / ${plugins.length} 个插件`}
                  control={
                    <Button size="sm" variant="secondary" icon="plugins" onClick={() => setPage("plugins")}>
                      管理插件
                    </Button>
                  }
                />
                <SettingRow
                  title="插件目录"
                  detail={<span className="selectable font-mono text-[9.5px]">{supportDir}/plugins</span>}
                  control={
                    <IconButton
                      icon="folder"
                      label="显示插件目录"
                      onClick={() =>
                        void api.revealPath(`${supportDir}/plugins`).catch(() => undefined)
                      }
                    />
                  }
                />
                <SettingRow
                  title="技能"
                  detail={`${skills.filter((skill) => skill.enabled).length} / ${skills.length} 个技能`}
                  control={
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="book"
                      onClick={() => {
                        setPluginsTab("skills");
                        setPage("plugins");
                      }}
                    >
                      管理技能
                    </Button>
                  }
                />
                <SettingRow
                  title="技能目录"
                  detail={<span className="selectable font-mono text-[9.5px]">{supportDir}/skills</span>}
                  control={
                    <IconButton
                      icon="folder"
                      label="显示技能目录"
                      onClick={() =>
                        void api.revealPath(`${supportDir}/skills`).catch(() => undefined)
                      }
                    />
                  }
                />
              </Card>
              {plugins.length ? (
                <Card className="divide-y divide-line px-4 py-1">
                  {plugins.map((plugin) => (
                    <SettingRow
                      key={plugin.id}
                      title={plugin.name}
                      detail={plugin.summary}
                      control={
                        <Switch
                          checked={plugin.enabled}
                          onChange={async (enabled) => {
                            try {
                              const next = await api.togglePlugin(plugin.id, enabled);
                              const current = useApp.getState().snapshot;
                              if (current) {
                                useApp.setState({ snapshot: { ...current, plugins: next } });
                              }
                              toast("success", `${plugin.name} 已${enabled ? "启用" : "停用"}`);
                            } catch (error) {
                              toast("error", errorMessage(error));
                            }
                          }}
                          label={`${plugin.name} 启用`}
                        />
                      }
                    />
                  ))}
                </Card>
              ) : null}
            </div>
          ) : null}

          {section === "about" ? (
            <Card className="p-4">
              <div className="mb-3 flex items-center gap-3 rounded-[10px] bg-well/50 px-3 py-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-accent-fill text-on-accent">
                  <Icon name="bolt" size={18} />
                </span>
                <div>
                  <div className="text-[12.5px] font-semibold text-ink">flashCat {version}</div>
                  <div className="text-[10px] text-ink3">本地推理引擎、对话与双方言网关</div>
                </div>
                <Pill tone="accent" className="ml-auto">
                  框架重构
                </Pill>
              </div>
              <SettingRow
                title="支持目录"
                detail={<span className="selectable break-all font-mono text-[9.5px]">{supportDir}</span>}
                control={
                  <div className="flex gap-1">
                    <CopyButton text={supportDir} label="复制支持目录" />
                    <IconButton icon="folder" label="在 Finder 中显示" onClick={() => void api.revealPath(supportDir)} />
                  </div>
                }
              />
              <SettingRow
                title="日志目录"
                detail={<span className="font-mono text-[9.5px]">~/Library/Logs/flashCat</span>}
                control={
                  <IconButton
                    icon="folder"
                    label="显示日志目录"
                    onClick={() =>
                      void api.revealPath(`${supportDir.replace("/Application Support/flashCat", "/Logs/flashCat")}`).catch(() => undefined)
                    }
                  />
                }
              />
              <SettingRow
                title="运行环境"
                detail={`${hardware.platform} · ${hardware.chip}`}
                control={<span className="font-mono text-[10px] text-ink3">{hardware.cpuCores} 核</span>}
              />
              <SettingRow
                title="技术栈"
                detail="Tauri 2 · Rust · React · Tailwind CSS · Vite"
                control={<Pill tone="neutral">重构分支</Pill>}
              />
            </Card>
          ) : null}
        </div>
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="恢复默认设置"
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                setResetOpen(false);
                await save(
                  {
                    appearance: "system",
                    accentPreset: "iconOrange",
                    accentSeed: null,
                    reduceMotion: false,
                    temperature: 0.7,
                    topP: 0.95,
                    maxTokens: 0,
                    thinkingMode: "on",
                    reasoningEffort: "medium",
                    systemPrompt: "",
                    autoStartEngine: false,
                  },
                  "已恢复默认设置",
                );
              }}
            >
              恢复
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          外观、主题色、启动与默认对话参数会回到初始值；引擎、模型、会话历史与登录项不受影响。
        </p>
      </Modal>
    </div>
  );
}

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <div className="text-[12.5px] font-semibold text-ink">{title}</div>
      <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{detail}</div>
    </div>
  );
}

function SettingRow({
  title,
  detail,
  control,
}: {
  title: string;
  detail: React.ReactNode;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
