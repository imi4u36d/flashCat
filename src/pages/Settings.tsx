// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState } from "react";

import { convertFileSrc } from "@tauri-apps/api/core";


import { Icon } from "../components/Icon";
import {
  emptySelfIdentity,
  IdentityEditorSection,
} from "../components/IdentityEditorSection";
import {
  PersonaEditorModal,
  resolvePersonaIcon,
} from "../components/PersonaEditorModal";
import { VoiceEditorModal } from "../components/VoiceEditorModal";
import {
  AppMark,
  Button,
  CopyButton,
  Field,
  IconButton,
  Input,
  LocalImage,
  Modal,
  Pill,
  Segmented,
  Select,
  Slider,
  Switch,
  Tag,
  Textarea,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { accentPresets } from "../lib/accent";
import { copyText } from "../lib/format";
import type { Persona, Settings, VoicePreset } from "../lib/types";
import { useApp } from "../store";

const sections = [
  { id: "general", label: "通用", icon: "sliders" },
  { id: "type", label: "大小/字体", icon: "book" },
  { id: "source", label: "模型来源", icon: "globe" },
  { id: "interface", label: "接口", icon: "link" },
  { id: "chat", label: "对话", icon: "chat" },
  { id: "voice", label: "语音", icon: "speaker" },
  { id: "personas", label: "人格预设", icon: "persona" },
  { id: "memory", label: "记忆", icon: "brain" },
  { id: "plugins", label: "插件", icon: "plugins" },
  { id: "about", label: "关于", icon: "info" },
] as const;

type SectionId = (typeof sections)[number]["id"];

const speechGroups = [
  { id: "female", label: "女声" },
  { id: "male", label: "男声" },
  { id: "other", label: "其他" },
] as const;

const defaultSpeechStyle =
  "体现四十岁左右成熟御姐的声音：女中音，音色低沉宽厚，胸腔共鸣明显，带一点沙哑烟嗓，语速缓慢从容，不要少女感。";

export function SettingsPage() {
  const settings = useApp((state) => state.snapshot?.settings);
  const enginesAll = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const plugins = useApp((state) => state.snapshot?.plugins) ?? [];
  const skills = useApp((state) => state.snapshot?.skills) ?? [];
  const personas = useApp((state) => state.snapshot?.personas) ?? [];
  const voices = useApp((state) => state.snapshot?.voices) ?? [];
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const version = useApp((state) => state.snapshot?.version) ?? "";
  const defaultEngine = useApp((state) => state.snapshot?.defaultEngine ?? null);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const updateSettings = useApp((state) => state.updateSettings);
  const setPage = useApp((state) => state.setPage);
  const setComposerDraft = useApp((state) => state.setComposerDraft);
  const setSidebarCollapsed = useApp((state) => state.setSidebarCollapsed);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const setPluginsTab = useApp((state) => state.setPluginsTab);
  const rawSection = useApp((state) => state.settingsSection);
  const setSection = useApp((state) => state.setSettingsSection);
  const section: SectionId = sections.some((item) => item.id === rawSection)
    ? (rawSection as SectionId)
    : "general";

  const [draft, setDraft] = useState<Settings | null>(settings ?? null);
  const [gatewayPort, setGatewayPort] = useState(String(settings?.gatewayPort ?? 9000));
  const [scale, setScale] = useState<"small" | "normal" | "large">(
    (localStorage.getItem("flashcat.uiScale") as "small" | "normal" | "large") ?? "normal",
  );
  const [resetOpen, setResetOpen] = useState(false);
  const [personaEditor, setPersonaEditor] = useState<{
    open: boolean;
    target: Persona | null;
  }>({ open: false, target: null });
  const [voiceEditor, setVoiceEditor] = useState<{
    open: boolean;
    target: VoicePreset | null;
  }>({ open: false, target: null });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmVoiceDeleteId, setConfirmVoiceDeleteId] = useState<string | null>(
    null,
  );
  const [assistantIdentityOpen, setAssistantIdentityOpen] = useState(false);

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
  const defaultPersona =
    personas.find((item) => item.id === settings.defaultPersonaId) ?? null;
  const selectedVoice =
    voices.find(
      (item) =>
        item.id === draft.activeVoiceId &&
        item.style.trim() === draft.speechStyle.trim(),
    ) ??
    voices.find((item) => item.style.trim() === draft.speechStyle.trim()) ??
    null;
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort}/v1`;

  const syncPersonas = (list: Persona[]) => {
    const current = useApp.getState().snapshot;
    if (current) {
      useApp.setState({ snapshot: { ...current, personas: list } });
    }
  };

  const syncVoices = (list: VoicePreset[]) => {
    const current = useApp.getState().snapshot;
    if (current) {
      useApp.setState({ snapshot: { ...current, voices: list } });
    }
  };

  const restoreBuiltinPersonas = async () => {
    const before = personas.length;
    try {
      const list = await api.restoreBuiltinPersonas();
      syncPersonas(list);
      const restored = list.length - before;
      toast(
        "success",
        restored > 0 ? `已恢复 ${restored} 个内置人格` : "内置人格预设已齐全",
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const restoreBuiltinVoices = async () => {
    const before = voices.length;
    try {
      const list = await api.restoreBuiltinVoices();
      syncVoices(list);
      const restored = list.length - before;
      toast(
        "success",
        restored > 0 ? `已恢复 ${restored} 个内置音色` : "内置音色预设已齐全",
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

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
      <div className="mx-auto flex w-full max-w-[1120px] items-start gap-8 px-6 pb-12 pt-6">
        <nav className="sticky top-6 w-[196px] shrink-0 space-y-0.5 border-r border-line pr-4">
          {sections.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={cx(
                  "flex h-[34px] w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] transition-colors duration-150 tactile",
                  active
                    ? "bg-well font-medium text-ink"
                    : "text-ink2 hover:bg-well/55 hover:text-ink",
                )}
              >
                <Icon name={item.icon} size={15} className={active ? "text-accent" : "text-ink3"} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div key={section} className="min-w-0 max-w-[720px] flex-1 animate-page-enter">
          {section === "general" ? (
            <div className="divide-y divide-line">
              <div className="pb-4">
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
              </div>

              <div className="py-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">主题色</div>
                    <div className="mt-0.5 text-[11.5px] text-ink3">
                      默认图标橙；只影响强调色，状态色与引擎色不跟随
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="secondary"
                    pill
                    onClick={() => void save({ accentPreset: "iconOrange", accentSeed: null }, "已恢复图标橙")}
                  >
                    恢复默认
                  </Button>
                </div>
                <div className="mt-3.5 flex items-center gap-2.5">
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
                          "relative flex h-[25px] w-[25px] items-center justify-center rounded-full border border-black/10 transition-transform duration-200 ease-[var(--ease-spring-snappy)] hover:scale-115 active:scale-95",
                          selected && "ring-2 ring-accent ring-offset-2 ring-offset-canvas",
                        )}
                        style={{ background: preset.color }}
                      >
                        {selected ? (
                          <span className="animate-pop-in flex h-[16px] w-[16px] items-center justify-center rounded-full bg-white/95 text-[#171717]">
                            <Icon name="check" size={9} strokeWidth={3} />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                  <div className="ml-2 flex items-center gap-2">
                    <span className="text-[11.5px] text-ink3">自定义</span>
                    <label
                      className="relative h-[20px] w-[52px] cursor-pointer overflow-hidden rounded-full border border-line"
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
                <div className="mt-4 flex items-center gap-3">
                  <span className="btn-primary-tactile inline-flex h-[22px] items-center rounded-full px-2.5 text-[10.5px] font-medium text-on-accent">
                    概览
                  </span>
                  <svg viewBox="0 0 120 16" className="h-4 w-[120px]" fill="none">
                    <path
                      d="M2 11 C12 2, 18 15, 28 8 S44 1, 54 9 S70 15, 80 6 S100 2, 118 10"
                      stroke="var(--accent)"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="ml-auto h-[14px] w-[26px] rounded-full bg-accent-fill/85" />
                  <span className="btn-primary-tactile flex h-[18px] w-[18px] items-center justify-center rounded-full text-on-accent">
                    <Icon name="check" size={9} strokeWidth={3} />
                  </span>
                </div>
              </div>

              <div className="divide-y divide-line py-2">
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
                  title="长期记忆"
                  detail="全局开关；开启后对话左下角的记忆按钮默认开启，跨对话记住你们的点点滴滴"
                  control={
                    <Switch
                      checked={draft.memoryEnabled}
                      onChange={(value) => {
                        setDraft({ ...draft, memoryEnabled: value });
                        void save(
                          { memoryEnabled: value },
                          value ? "已开启长期记忆" : "已关闭长期记忆",
                        );
                      }}
                      label="长期记忆"
                    />
                  }
                />
                <SettingRow
                  title="默认引擎"
                  detail="只影响下次启动，不会停掉正在服务的引擎"
                  control={
                    <Select
                      size="sm"
                      value={settings.defaultEngine ?? defaultEngine ?? ""}
                      placeholder="未选择"
                      options={[
                        { value: "", label: "未选择" },
                        ...engines.map((engine) => ({ value: engine.id, label: engine.name })),
                      ]}
                      onChange={async (engine) => {
                        if (!engine) return;
                        try {
                          await api.setDefaultEngine(engine);
                          await refresh();
                          toast("success", "默认引擎已更新");
                        } catch (error) {
                          toast("error", errorMessage(error));
                        }
                      }}
                      className="w-[144px]"
                    />
                  }
                />
              </div>

              <div className="divide-y divide-line pt-2">
                <SettingRow
                  title="首次启动引导"
                  detail="重新打开引擎安装页"
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setPage("engines")}>
                      打开
                    </Button>
                  }
                />
                <SettingRow
                  title="恢复默认"
                  detail="外观、主题、启动与默认对话参数"
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setResetOpen(true)}>
                      恢复
                    </Button>
                  }
                />
              </div>
            </div>
          ) : null}

          {section === "type" ? (
            <div>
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
              <p className="mt-4 border-t border-line pt-4 text-[11px] leading-5 text-ink3">
                内容区按 14px 基准排版，字段与正文使用同一档字号。系统级辅助功能里的“更大文本”仍然优先生效。
              </p>
            </div>
          ) : null}

          {section === "source" ? (
            <div>
              <SectionTitle
                title="模型来源"
                detail="模型广场可搜索、查看并下载 Hugging Face / HF-Mirror / ModelScope 仓库"
              />
              <div className="mt-4 space-y-4">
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
              <div className="mt-5 flex justify-end border-t border-line pt-4">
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
            </div>
          ) : null}

          {section === "interface" ? (
            <div>
              <SectionTitle title="接口" detail="网关随应用启动，始终监听回环；同时说 OpenAI 与 Anthropic 两种方言" />
              <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-line py-3">
                <span
                  className={cx(
                    "h-2 w-2 rounded-full",
                    gateway.running ? "bg-good breathing-dot" : "bg-bad",
                  )}
                />
                <span className="text-[12px] font-medium text-ink">
                  {gateway.running ? "运行中" : "未运行"}
                </span>
                <span className="selectable font-mono text-[11px] text-ink2">{gatewayBase}</span>
                <CopyButton text={gatewayBase} label="复制网关地址" className="ml-auto" />
              </div>
              <div className="divide-y divide-line">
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
              </div>
              <div className="mt-3 flex justify-end gap-1.5 border-t border-line pt-4">
                <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(gatewayBase)}>
                  复制 Base URL
                </Button>
                <Button size="sm" variant="primary" onClick={() => void restartGateway()}>
                  重启网关
                </Button>
              </div>
            </div>
          ) : null}

          {section === "chat" ? (
            <div>
              <SectionTitle title="对话" detail="新建请求使用这些参数；思考等级也可以在对话输入框底部点击切换" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="温度" hint={`${draft.temperature.toFixed(2)} · 越高越发散`}>
                  <Slider
                    min={0}
                    max={2}
                    step={0.05}
                    value={draft.temperature}
                    label="温度"
                    onChange={(temperature) => setDraft({ ...draft, temperature })}
                  />
                </Field>
                <Field label="Top P" hint={`${draft.topP.toFixed(2)}`}>
                  <Slider
                    min={0.01}
                    max={1}
                    step={0.01}
                    value={draft.topP}
                    label="Top P"
                    onChange={(topP) => setDraft({ ...draft, topP })}
                  />
                </Field>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field
                  label="Top K"
                  hint={draft.topK === 0 ? "0 = 不限制" : `${draft.topK}`}
                >
                  <Slider
                    min={0}
                    max={100}
                    step={1}
                    value={draft.topK}
                    label="Top K"
                    onChange={(topK) => setDraft({ ...draft, topK })}
                  />
                </Field>
                <Field label="Min P" hint={`${draft.minP.toFixed(2)}`}>
                  <Slider
                    min={0}
                    max={1}
                    step={0.01}
                    value={draft.minP}
                    label="Min P"
                    onChange={(minP) => setDraft({ ...draft, minP })}
                  />
                </Field>
                <Field label="存在惩罚" hint={`${draft.presencePenalty.toFixed(2)} · 鼓励新话题`}>
                  <Slider
                    min={-2}
                    max={2}
                    step={0.05}
                    value={draft.presencePenalty}
                    label="存在惩罚"
                    onChange={(presencePenalty) => setDraft({ ...draft, presencePenalty })}
                  />
                </Field>
                <Field label="重复惩罚" hint={`${draft.repetitionPenalty.toFixed(2)} · 越大越不重复`}>
                  <Slider
                    min={0.5}
                    max={2}
                    step={0.01}
                    value={draft.repetitionPenalty}
                    label="重复惩罚"
                    onChange={(repetitionPenalty) =>
                      setDraft({ ...draft, repetitionPenalty })
                    }
                  />
                </Field>
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-4">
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
              <div className="mt-4">
                <Field label="系统提示" hint="每条新请求作为 system 消息发送">
                  <Textarea
                    rows={3}
                    value={draft.systemPrompt}
                    placeholder="留空则不发送 system 消息"
                    onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
                  />
                </Field>
              </div>

              <div className="mt-4 divide-y divide-line border-t border-line">
                <SettingRow
                  title="人格预设"
                  detail={
                    defaultPersona
                      ? `新对话默认使用「${defaultPersona.name}」`
                      : "新对话默认不使用预设（可在对话页左下角随时切换）"
                  }
                  control={
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="persona"
                      onClick={() => setSection("personas")}
                    >
                      管理人格
                    </Button>
                  }
                />
                <SettingRow
                  title="长期记忆"
                  detail={
                    draft.memoryEnabled
                      ? `全局已开启 · 对话左下角默认携带最多 ${draft.memoryMaxItems} 条记忆`
                      : "全局已关闭"
                  }
                  control={
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="brain"
                      onClick={() => setSection("memory")}
                    >
                      记忆设置
                    </Button>
                  }
                />
              </div>

              <div className="mt-5 flex justify-end gap-1.5 border-t border-line pt-4">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      temperature: 1.0,
                      topP: 0.95,
                      topK: 20,
                      minP: 0,
                      presencePenalty: 0,
                      repetitionPenalty: 1.0,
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
                      topK: draft.topK,
                      minP: draft.minP,
                      presencePenalty: draft.presencePenalty,
                      repetitionPenalty: draft.repetitionPenalty,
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
            </div>
          ) : null}

          {section === "voice" ? (
            <div>
              <div className="flex items-start justify-between gap-4">
                <SectionTitle
                  title="语音"
                  detail="语音回复、朗读按钮和 generate_speech 共用这里的默认音色；VoiceDesign 模型按描述生成声音"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="restore"
                    onClick={() => void restoreBuiltinVoices()}
                  >
                    恢复内置
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="spark"
                    onClick={() => {
                      setComposerDraft("/voice-craft 帮我创建一个新的声音：");
                      setPage("chat");
                      window.setTimeout(
                        () => window.dispatchEvent(new Event("flashcat:focus-composer")),
                        90,
                      );
                    }}
                  >
                    AI 帮你建
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="plus"
                    onClick={() => setVoiceEditor({ open: true, target: null })}
                  >
                    新建音色
                  </Button>
                </div>
              </div>
              <div className="mt-4">
                <span className="mb-2 block text-[11px] text-ink2">音色预设</span>
                {speechGroups.map((group) => {
                  const groupItems = voices.filter(
                    (preset) => preset.gender === group.id,
                  );
                  if (groupItems.length === 0) return null;
                  return (
                    <div key={group.id} className="mb-3 last:mb-0">
                      <span className="mb-1.5 block text-[10.5px] text-ink3">
                        {group.label}
                      </span>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {groupItems.map((preset) => {
                          const active =
                            (draft.activeVoiceId
                              ? draft.activeVoiceId === preset.id
                              : draft.speechStyle.trim() === preset.style.trim()) &&
                            draft.speechStyle.trim() === preset.style.trim();
                          return (
                            <div
                              key={preset.id}
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  speechStyle: preset.style,
                                  activeVoiceId: preset.id,
                                })
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  setDraft({
                                    ...draft,
                                    speechStyle: preset.style,
                                    activeVoiceId: preset.id,
                                  });
                                }
                              }}
                              className={cx(
                                "group cursor-pointer rounded-[10px] border px-3.5 py-2.5 text-left transition-colors",
                                active
                                  ? "border-accent-line bg-accent-soft/60"
                                  : "border-line hover:bg-well",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="text-[12.5px] font-medium text-ink">
                                    {preset.name}
                                  </span>
                                  <Tag>{preset.builtin ? "内置" : "自定义"}</Tag>
                                  {preset.seed ? (
                                    <span className="font-mono text-[10px] text-ink3">
                                      seed {preset.seed}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setVoiceEditor({ open: true, target: preset });
                                    }}
                                    className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-ink3 opacity-75 transition-colors hover:bg-well hover:text-ink group-hover:opacity-100"
                                  >
                                    编辑
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (confirmVoiceDeleteId !== preset.id) {
                                        setConfirmVoiceDeleteId(preset.id);
                                        return;
                                      }
                                      setConfirmVoiceDeleteId(null);
                                      void api
                                        .deleteVoice(preset.id)
                                        .then((list) => {
                                          syncVoices(list);
                                          if (draft.activeVoiceId === preset.id) {
                                            setDraft({
                                              ...draft,
                                              activeVoiceId: null,
                                            });
                                          }
                                          toast("success", `已删除「${preset.name}」`);
                                        })
                                        .catch((error) =>
                                          toast("error", errorMessage(error)),
                                        );
                                    }}
                                    className={cx(
                                      "rounded-[6px] px-1.5 py-0.5 text-[11px] transition-colors hover:bg-well",
                                      confirmVoiceDeleteId === preset.id
                                        ? "text-bad"
                                        : "text-ink3 opacity-75 hover:text-ink group-hover:opacity-100",
                                    )}
                                  >
                                    {confirmVoiceDeleteId === preset.id
                                      ? "确认删除"
                                      : "删除"}
                                  </button>
                                  {active ? (
                                    <Icon name="check" size={13} className="text-accent" />
                                  ) : null}
                                </div>
                              </div>
                              <span className="mt-0.5 block truncate text-[11px] text-ink3">
                                {preset.tagline || preset.style}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-4">
                <Field
                  label="音色描述"
                  hint="写给 VoiceDesign 的声音指令；可以自由改写，越具体越稳定"
                >
                  <Textarea
                    rows={4}
                    value={draft.speechStyle}
                    placeholder="例如：成熟御姐女声，中低音，语速从容，带一点慵懒"
                    onChange={(event) => {
                      const nextStyle = event.target.value;
                      const matched = voices.find(
                        (item) => item.style.trim() === nextStyle.trim(),
                      );
                      setDraft({
                        ...draft,
                        speechStyle: nextStyle,
                        activeVoiceId: matched?.id ?? null,
                      });
                    }}
                  />
                </Field>
              </div>
              <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
                <VoiceAuditionButton
                  style={draft.speechStyle}
                  voice={selectedVoice?.voice ?? null}
                  seed={selectedVoice?.seed ?? null}
                  sampleText={selectedVoice?.sampleText ?? null}
                />
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const fallback =
                        voices.find((item) => item.id === "yujie")?.style ??
                        defaultSpeechStyle;
                      setDraft({
                        ...draft,
                        speechStyle: fallback,
                        activeVoiceId: "yujie",
                      });
                    }}
                  >
                    恢复默认
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void save({
                        speechStyle: draft.speechStyle,
                        activeVoiceId: selectedVoice?.id ?? null,
                      })
                    }
                  >
                    保存音色
                  </Button>
                </div>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-ink3">
                这段描述主要作用于 VoiceDesign 型号；CustomVoice 型号使用内置音色名，Kokoro 使用 voice 参数。
              </p>
            </div>
          ) : null}

          {section === "personas" ? (
            <div>
              <div className="flex items-start justify-between gap-4">
                <SectionTitle
                  title="人格预设"
                  detail="为不同聊天场景绑定说话风格、思考开关与采样参数；选中的人格不会改动你的全局设置"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="restore"
                    onClick={() => void restoreBuiltinPersonas()}
                  >
                    恢复内置
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="spark"
                    onClick={() => {
                      setComposerDraft("/persona-craft 帮我创建一个新的人格：");
                      setPage("chat");
                      window.setTimeout(
                        () => window.dispatchEvent(new Event("flashcat:focus-composer")),
                        90,
                      );
                    }}
                  >
                    AI 帮你建
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="plus"
                    onClick={() => setPersonaEditor({ open: true, target: null })}
                  >
                    新建人格
                  </Button>
                </div>
              </div>

              <div className="mt-4 border-t border-line py-4">
                <SettingRow
                  title="新对话默认人格"
                  detail="点击新建对话或空白页首次发送时默认选用的人格"
                  control={
                    <Select
                      value={settings.defaultPersonaId ?? ""}
                      onChange={(value) =>
                        void save(
                          { defaultPersonaId: value ? value : null },
                          value ? "已更新默认人格" : "已设为默认不使用预设",
                        )
                      }
                      options={[
                        { value: "", label: "默认助手（不使用预设）" },
                        ...personas.map((item) => ({
                          value: item.id,
                          label: item.name,
                        })),
                      ]}
                      menuWidth={220}
                    />
                  }
                />
              </div>

              <div className="mb-4 rounded-[12px] border border-line bg-surface p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {draft.assistantIdentity?.referenceImages?.[0] ? (
                      <div className="mt-0.5 h-9 w-9 shrink-0 overflow-hidden rounded-[9px] border border-line bg-well">
                        <LocalImage
                          path={draft.assistantIdentity.referenceImages[0]}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ) : (
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-well text-ink2">
                        <Icon name="persona" size={16} />
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-ink">
                          默认助手形象档案
                        </span>
                        {draft.assistantIdentity?.name ? (
                          <Tag>{draft.assistantIdentity.name}</Tag>
                        ) : null}
                        {draft.assistantIdentity?.imageSeed ? (
                          <span className="font-mono text-[10.5px] text-ink3">
                            seed {draft.assistantIdentity.imageSeed}
                          </span>
                        ) : null}
                        {draft.assistantIdentity?.referenceImages?.length ? (
                          <Tag>{draft.assistantIdentity.referenceImages.length} 张形象照</Tag>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-ink3">
                        {[
                          draft.assistantIdentity?.genderAge,
                          draft.assistantIdentity?.body,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "不使用人格预设时，默认助手也会保持自己的名字、身材与固定外貌"}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {assistantIdentityOpen ? (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() =>
                          void save(
                            { assistantIdentity: draft.assistantIdentity },
                            "已保存默认助手形象档案",
                          )
                        }
                      >
                        保存档案
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => setAssistantIdentityOpen((open) => !open)}
                    >
                      {assistantIdentityOpen ? "收起" : "编辑形象"}
                    </Button>
                  </div>
                </div>
                {assistantIdentityOpen ? (
                  <div className="mt-3 border-t border-line pt-3">
                    <IdentityEditorSection
                      value={draft.assistantIdentity ?? emptySelfIdentity()}
                      onChange={(assistantIdentity) =>
                        setDraft({ ...draft, assistantIdentity })
                      }
                      personaId={null}
                      compact
                    />
                  </div>
                ) : null}
              </div>

              <div className="space-y-2.5 border-t border-line pt-4">
                {personas.map((item) => {
                  const isDefault = settings.defaultPersonaId === item.id;
                  const confirming = confirmDeleteId === item.id;
                  const avatarPath = item.identity?.referenceImages?.[0] ?? null;
                  const paramSummary = [
                    item.thinkingMode === "off"
                      ? "思考关"
                      : item.thinkingMode === "on"
                        ? `思考 ${item.reasoningEffort ?? "medium"}`
                        : null,
                    item.temperature !== null ? `温度 ${item.temperature.toFixed(2)}` : null,
                    item.presencePenalty !== null
                      ? `存在惩罚 ${item.presencePenalty.toFixed(2)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");

                  return (
                    <div
                      key={item.id}
                      className={cx(
                        "rounded-[12px] border p-3.5 transition-colors",
                        isDefault
                          ? "border-accent-line/70 bg-accent-soft/35"
                          : "border-line bg-surface",
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          {avatarPath ? (
                            <div className="mt-0.5 h-8 w-8 shrink-0 overflow-hidden rounded-[9px] border border-line bg-well">
                              <LocalImage
                                path={avatarPath}
                                className="h-full w-full object-cover"
                              />
                            </div>
                          ) : (
                            <span
                              className={cx(
                                "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]",
                                isDefault
                                  ? "bg-accent-soft text-accent"
                                  : "bg-well text-ink2",
                              )}
                            >
                              <Icon name={resolvePersonaIcon(item.icon)} size={15} />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[13.5px] font-semibold text-ink">
                                {item.name}
                              </span>
                              {isDefault ? <Tag>默认</Tag> : null}
                              {item.builtin ? <Tag>内置</Tag> : null}
                              {item.identity?.name && item.identity.name !== item.name ? (
                                <Tag>{item.identity.name}</Tag>
                              ) : null}
                              {item.identity?.referenceImages?.length ? (
                                <Tag>{item.identity.referenceImages.length} 张形象照</Tag>
                              ) : null}
                              {item.identity?.imageSeed ? (
                                <span className="font-mono text-[10.5px] text-ink3">
                                  seed {item.identity.imageSeed}
                                </span>
                              ) : null}
                              {paramSummary ? (
                                <span className="font-mono text-[10.5px] text-ink3">
                                  {paramSummary}
                                </span>
                              ) : null}
                            </div>
                            {item.tagline ? (
                              <div className="mt-0.5 text-[12px] text-ink2">
                                {item.tagline}
                              </div>
                            ) : null}
                            {item.systemPrompt ? (
                              <div className="mt-1.5 line-clamp-2 text-[11.5px] leading-4.5 text-ink3">
                                {item.systemPrompt}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="xs"
                            variant={isDefault ? "soft" : "ghost"}
                            onClick={() =>
                              void save(
                                { defaultPersonaId: isDefault ? null : item.id },
                                isDefault ? "已取消默认人格" : `已将「${item.name}」设为默认`,
                              )
                            }
                          >
                            {isDefault ? "取消默认" : "设为默认"}
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => setPersonaEditor({ open: true, target: item })}
                          >
                            编辑
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              void api
                                .duplicatePersona(item.id)
                                .then((list) => {
                                  syncPersonas(list);
                                  toast("success", `已复制「${item.name}」`);
                                })
                                .catch((error) => toast("error", errorMessage(error)));
                            }}
                          >
                            复制
                          </Button>
                          {item.builtin ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                void api
                                  .resetPersona(item.id)
                                  .then((list) => {
                                    syncPersonas(list);
                                    toast("success", `已恢复「${item.name}」默认设定`);
                                  })
                                  .catch((error) => toast("error", errorMessage(error)));
                              }}
                            >
                              恢复默认
                            </Button>
                          ) : null}
                          <Button
                            size="xs"
                            variant={confirming ? "danger" : "ghost"}
                            onClick={() => {
                              if (!confirming) {
                                setConfirmDeleteId(item.id);
                                return;
                              }
                              setConfirmDeleteId(null);
                              void api
                                .deletePersona(item.id)
                                .then((list) => {
                                  syncPersonas(list);
                                  toast("success", `已删除「${item.name}」`);
                                })
                                .catch((error) => toast("error", errorMessage(error)));
                            }}
                          >
                            {confirming ? "确认删除" : "删除"}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {section === "memory" ? (
            <div>
              <SectionTitle
                title="长期记忆"
                detail="跨对话记住你的喜好、个人情况与相处点滴，全部只保存在本机"
              />
              <div className="mt-4 divide-y divide-line border-t border-line">
                <SettingRow
                  title="长期记忆（全局开关）"
                  detail="开启后，对话左下角的记忆按钮默认开启；关闭后所有对话不再读取或写入记忆"
                  control={
                    <Switch
                      checked={draft.memoryEnabled}
                      onChange={(value) => {
                        setDraft({ ...draft, memoryEnabled: value });
                        void save(
                          { memoryEnabled: value },
                          value ? "已开启长期记忆" : "已关闭长期记忆",
                        );
                      }}
                      label="长期记忆"
                    />
                  }
                />
                <SettingRow
                  title="对话后自动记住点滴"
                  detail="每轮对话结束后，静默提炼值得保留的信息与日常片段（仅复用当前已加载模型）"
                  control={
                    <Switch
                      checked={draft.memoryAutoExtract}
                      disabled={!draft.memoryEnabled}
                      onChange={(value) => {
                        setDraft({ ...draft, memoryAutoExtract: value });
                        void save({ memoryAutoExtract: value });
                      }}
                      label="对话后自动记住点滴"
                    />
                  }
                />
                <SettingRow
                  title="记忆记录方式"
                  detail="「点点滴滴」会记下吃饭、约会、心情、小约定等生活片段；「仅关键信息」只记身份、偏好与长期目标"
                  control={
                    <Segmented
                      size="sm"
                      value={draft.memoryCaptureMode}
                      onChange={(value) => {
                        setDraft({ ...draft, memoryCaptureMode: value });
                        void save(
                          { memoryCaptureMode: value },
                          value === "rich" ? "已切换为记录点点滴滴" : "已切换为仅记录关键信息",
                        );
                      }}
                      options={[
                        { value: "rich", label: "点点滴滴" },
                        { value: "key", label: "仅关键信息" },
                      ]}
                    />
                  }
                />
                <div className="py-3.5">
                  <Field
                    label="每次对话最多注入条数"
                    hint={`${draft.memoryMaxItems} 条 · 常驻记忆始终优先携带`}
                  >
                    <Slider
                      min={5}
                      max={100}
                      step={1}
                      value={draft.memoryMaxItems}
                      label="每次对话最多注入条数"
                      onChange={(memoryMaxItems) =>
                        setDraft({ ...draft, memoryMaxItems })
                      }
                    />
                  </Field>
                </div>
                <SettingRow
                  title="管理记忆与数据文件"
                  detail={<span className="selectable font-mono text-[9.5px]">{supportDir}/memories.json</span>}
                  control={
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        icon="brain"
                        onClick={() => setPage("memory")}
                      >
                        管理记忆
                      </Button>
                      <IconButton
                        icon="folder"
                        label="在 Finder 中显示 memories.json"
                        onClick={() =>
                          void api
                            .revealPath(`${supportDir}/memories.json`)
                            .catch(() => api.revealPath(supportDir).catch(() => undefined))
                        }
                      />
                    </div>
                  }
                />
              </div>
              <div className="mt-5 flex justify-end gap-1.5 border-t border-line pt-4">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraft({
                      ...draft,
                      memoryEnabled: true,
                      memoryAutoExtract: true,
                      memoryMaxItems: 24,
                      memoryCaptureMode: "rich",
                    });
                    void save(
                      {
                        memoryEnabled: true,
                        memoryAutoExtract: true,
                        memoryMaxItems: 24,
                        memoryCaptureMode: "rich",
                      },
                      "已恢复默认记忆设置",
                    );
                  }}
                >
                  恢复默认
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    void save({
                      memoryEnabled: draft.memoryEnabled,
                      memoryAutoExtract: draft.memoryAutoExtract,
                      memoryMaxItems: draft.memoryMaxItems,
                      memoryCaptureMode: draft.memoryCaptureMode,
                    })
                  }
                >
                  保存记忆设置
                </Button>
              </div>
            </div>
          ) : null}

          {section === "plugins" ? (
            <div>
              <SectionTitle title="插件" detail="目录里的声明式包；扫描不执行任何插件代码" />
              <div className="mt-3 divide-y divide-line border-t border-line">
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
              </div>
              {plugins.length ? (
                <div className="mt-6 divide-y divide-line border-t border-line pt-2">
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
                </div>
              ) : null}
            </div>
          ) : null}

          {section === "about" ? (
            <div>
              <div className="mb-2 flex items-center gap-3.5 border-b border-line pb-4">
                <AppMark size={40} />
                <div>
                  <div className="text-[14px] font-semibold text-ink">flashCat {version}</div>
                  <div className="text-[11.5px] text-ink3">本地推理引擎、对话与双方言网关</div>
                </div>
                <Pill tone="accent" className="ml-auto">
                  桌面重构
                </Pill>
              </div>
              <div className="divide-y divide-line">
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
              </div>
            </div>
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
                    temperature: 1.0,
                    topP: 0.95,
                    topK: 20,
                    minP: 0,
                    presencePenalty: 0,
                    repetitionPenalty: 1.0,
                    maxTokens: 0,
                    thinkingMode: "on",
                    reasoningEffort: "medium",
                    systemPrompt: "",
                    autoStartEngine: false,
                    memoryEnabled: true,
                    memoryAutoExtract: true,
                    memoryMaxItems: 24,
                    memoryCaptureMode: "rich",
                    defaultPersonaId: null,
                    activeVoiceId: "yujie",
                    speechStyle: defaultSpeechStyle,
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
          外观、主题色、启动、默认对话参数与语音音色会回到初始值；引擎、模型、会话历史、长期记忆与登录项不受影响。
        </p>
      </Modal>

      <PersonaEditorModal
        open={personaEditor.open}
        onClose={() => setPersonaEditor({ open: false, target: null })}
        persona={personaEditor.target}
        settings={settings}
      />

      <VoiceEditorModal
        open={voiceEditor.open}
        onClose={() => setVoiceEditor({ open: false, target: null })}
        preset={voiceEditor.target}
        onSaved={(list, saved) => {
          const target = voiceEditor.target;
          if (
            target &&
            !list.some((item) => item.id === target.id) &&
            draft.activeVoiceId === target.id
          ) {
            setDraft((prev) =>
              prev ? { ...prev, activeVoiceId: null } : prev,
            );
          }
          if (saved && (!target || draft.activeVoiceId === saved.id)) {
            setDraft((prev) =>
              prev
                ? {
                    ...prev,
                    speechStyle: saved.style,
                    activeVoiceId: saved.id,
                  }
                : prev,
            );
          }
        }}
      />
    </div>
  );
}

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <div className="text-[13.5px] font-semibold text-ink">{title}</div>
      <div className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</div>
    </div>
  );
}

function VoiceAuditionButton({
  style,
  voice,
  seed,
  sampleText,
}: {
  style: string;
  voice?: string | null;
  seed?: number | null;
  sampleText?: string | null;
}) {
  const toast = useApp((state) => state.toast);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const signature = `${style}\0${voice ?? ""}\0${seed ?? ""}\0${sampleText ?? ""}`;
  const signatureRef = useRef(signature);
  signatureRef.current = signature;

  // A new preset or an edited description must not reuse the previous clip:
  // the player below otherwise just replays the old audio on the next click.
  useEffect(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(false);
  }, [style, voice, seed, sampleText]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
    },
    [],
  );

  const toggle = async () => {
    const audio = audioRef.current;
    if (audio) {
      if (audio.paused) {
        void audio.play().catch(() => toast("error", "试听播放失败"));
      } else {
        audio.pause();
      }
      return;
    }
    setBusy(true);
    const requested = signature;
    try {
      const path = await api.synthesizeSpeech({
        text: sampleText?.trim() || "晚上好，今天想聊点什么？",
        instructions: style.trim() || null,
        voice: voice ?? null,
        seed: seed ?? null,
      });
      // The user may have picked another preset while this render was queued.
      if (signatureRef.current !== requested) return;
      const next = new Audio(convertFileSrc(path));
      next.addEventListener("play", () => setPlaying(true));
      next.addEventListener("pause", () => setPlaying(false));
      next.addEventListener("ended", () => setPlaying(false));
      audioRef.current = next;
      await next.play();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      size="sm"
      variant="secondary"
      icon={playing ? "pause" : "speaker"}
      disabled={busy}
      onClick={() => void toggle()}
    >
      {busy ? "生成中…" : playing ? "暂停试听" : "试听"}
    </Button>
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
    <div className="flex items-center justify-between gap-6 py-3.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
