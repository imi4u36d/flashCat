// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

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
import type { Persona, Settings, TrayIconMode, VoicePreset } from "../lib/types";
import { EnginesPage } from "./Engines";
import { GalleryPage } from "./Gallery";
import { LogsPage } from "./Logs";
import { ModelsPage } from "./Models";
import { useApp } from "../store";
import { changeLanguage, currentLanguage, type LanguageId } from "../i18n";

const FONT_PX_MIN = 12;
const FONT_PX_MAX = 18;
const FONT_PX_DEFAULT = 14;

/// 字号存成本地偏好：老版本存的是 small/normal/large 三档，换成数字时顺带迁移。
function storedFontPx(): number {
  // Both locale keys below are read from the pre-rename spelling as a fallback,
  // so an upgrade does not reset the window's text size.
  const stored = Number(localStorage.getItem("mimi.uiFontPx") ?? localStorage.getItem("flashcat.uiFontPx"));
  if (Number.isFinite(stored) && stored >= FONT_PX_MIN && stored <= FONT_PX_MAX) {
    return Math.round(stored);
  }
  const legacy = localStorage.getItem("mimi.uiScale") ?? localStorage.getItem("flashcat.uiScale");
  return legacy === "small" ? 13 : legacy === "large" ? 16 : FONT_PX_DEFAULT;
}

const sections = [
  { id: "engines", label: "settings.navEngines", icon: "engines" },
  { id: "models", label: "settings.navModels", icon: "models" },
  { id: "gallery", label: "settings.navGallery", icon: "image" },
  { id: "logs", label: "settings.navLogs", icon: "logs" },
  { id: "general", label: "settings.navGeneral", icon: "sliders" },
  { id: "source", label: "settings.navSource", icon: "globe" },
  { id: "interface", label: "settings.navInterface", icon: "link" },
  { id: "chat", label: "settings.navChat", icon: "chat" },
  { id: "voice", label: "settings.navVoice", icon: "speaker" },
  { id: "personas", label: "settings.navPersonas", icon: "persona" },
  { id: "about", label: "settings.navAbout", icon: "info" },
] as const;

type SectionId = (typeof sections)[number]["id"];

const speechGroups = [
  { id: "female", label: "settings.voiceGroupFemale" },
  { id: "male", label: "settings.voiceGroupMale" },
  { id: "other", label: "settings.voiceGroupOther" },
] as const;

const defaultSpeechStyle =
  "体现四十岁左右成熟御姐的声音：女中音，音色低沉宽厚，胸腔共鸣明显，带一点沙哑烟嗓，语速缓慢从容，不要少女感。";

export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useApp((state) => state.snapshot?.settings);
  const enginesAll = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const personas = useApp((state) => state.snapshot?.personas) ?? [];
  const voices = useApp((state) => state.snapshot?.voices) ?? [];
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const logsDir = useApp((state) => state.snapshot?.logsDir) ?? "";
  const version = useApp((state) => state.snapshot?.version) ?? "";
  const defaultEngine = useApp((state) => state.snapshot?.defaultEngine ?? null);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const updateSettings = useApp((state) => state.updateSettings);
  const setPage = useApp((state) => state.setPage);
  const setComposerDraft = useApp((state) => state.setComposerDraft);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const rawSection = useApp((state) => state.settingsSection);
  const setSection = useApp((state) => state.setSettingsSection);
  const section: SectionId = sections.some((item) => item.id === rawSection)
    ? (rawSection as SectionId)
    : "general";

  const [draft, setDraft] = useState<Settings | null>(settings ?? null);
  const [gatewayPort, setGatewayPort] = useState(String(settings?.gatewayPort ?? 9000));
  const [fontPx, setFontPx] = useState(storedFontPx);
  const [fontDraft, setFontDraft] = useState(() => String(storedFontPx()));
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

  // draft 是全部分区共享的一份编辑副本，而保存或外部 settings://changed 都会换掉
  // settings 引用。这里只覆盖用户没改过的键：其它分区尚未保存的编辑不会被整体回退，
  // 没有未保存编辑时仍会完整跟随外部变化。
  const draftBaseline = useRef<Settings | null>(settings ?? null);
  // 网关端口是尚未提交的输入（点「重启网关」才落盘），不要在后台刷新时被清掉。
  const portDirty = useRef(false);
  useEffect(() => {
    if (!settings) return;
    const baseline = draftBaseline.current;
    setDraft((prev) => {
      if (!prev) return settings;
      const next = { ...prev };
      for (const key of Object.keys(settings) as Array<keyof Settings>) {
        if (baseline && !Object.is(prev[key], baseline[key])) continue;
        Object.assign(next, { [key]: settings[key] });
      }
      return next;
    });
    draftBaseline.current = settings;
    if (!portDirty.current) setGatewayPort(String(settings.gatewayPort));
  }, [settings]);

  useEffect(() => {
    localStorage.setItem("mimi.uiFontPx", String(fontPx));
    localStorage.removeItem("mimi.uiScale");
    localStorage.removeItem("flashcat.uiFontPx");
    localStorage.removeItem("flashcat.uiScale");
    document.documentElement.style.fontSize = `${fontPx}px`;
  }, [fontPx]);

  // 数字框允许先输入再提交：输入过程中不强行夹取，失焦或回车时落到 12–18。
  const commitFontPx = () => {
    const parsed = Math.round(Number(fontDraft));
    const next = Number.isFinite(parsed)
      ? Math.min(FONT_PX_MAX, Math.max(FONT_PX_MIN, parsed))
      : fontPx;
    setFontPx(next);
    setFontDraft(String(next));
  };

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
        restored > 0
          ? t("settings.personaRestoreDone", { count: restored })
          : t("settings.personaRestoreComplete"),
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
        restored > 0
          ? t("settings.voiceRestoreDone", { count: restored })
          : t("settings.voiceRestoreComplete"),
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const save = async (patch: Partial<Settings>, label = t("settings.saved")) => {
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
        toast("warning", t("settings.portRange"));
        return;
      }
      await api.restartGateway(port);
      portDirty.current = false;
      await refresh();
      toast("success", t("settings.gatewayListening", { port }));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// The icon has to change before the setting records it: if the native call
  /// fails, the stored value would promise a menu bar item that is not there.
  const toggleTrayIcon = async (mode: TrayIconMode) => {
    try {
      await api.setTrayIcon(mode);
      await updateSettings({ trayIcon: mode });
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const toggleLaunch = async (enabled: boolean) => {
    try {
      await api.setLaunchAtLogin(enabled);
      await updateSettings({ launchAtLogin: enabled });
      toast("success", enabled ? t("settings.launchAdded") : t("settings.launchRemoved"));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  // 画廊、模型、引擎、日志是设置页里的整页分区：它们自带滚动，但不再另开
  // 一套页面宽度——容器与普通设置分区同为 1120px、同一条导航列与间距，切换
  // 分区时整页不会忽然变宽或收窄。
  const embedded =
    section === "engines" ||
    section === "models" ||
    section === "gallery" ||
    section === "logs";

  return (
    <div className={cx("settings-scroll", embedded ? "h-full min-h-0" : "h-full overflow-y-auto")}>
      <div
        className={cx(
          "mx-auto flex w-full items-start",
          embedded
            ? "h-full min-h-0 max-w-[1120px] gap-8 px-6 pt-6"
            : "max-w-[1120px] gap-8 px-6 pb-12 pt-6",
        )}
      >
        <nav
          className={cx(
            "w-[196px] shrink-0 space-y-0.5 border-r border-line pr-4",
            embedded
              ? "sticky top-4 max-h-full overflow-y-auto"
              : "sticky top-6",
          )}
        >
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
                {t(item.label)}
              </button>
            );
          })}
        </nav>

        {embedded ? (
          <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
            {section === "engines" ? <EnginesPage /> : null}
            {section === "models" ? <ModelsPage /> : null}
            {section === "gallery" ? <GalleryPage /> : null}
            {section === "logs" ? <LogsPage /> : null}
          </div>
        ) : (
        <div key={section} className="min-w-0 flex-1 animate-page-enter">
          {section === "general" ? (
            <div className="divide-y divide-line">
              <div className="pb-4">
                <SettingRow
                  title={t("settings.appearance")}
                  detail={t("settings.appearanceDetail")}
                  control={
                    <Segmented
                      value={draft.appearance}
                      onChange={(value) => {
                        setDraft({ ...draft, appearance: value });
                        void save({ appearance: value }, t("settings.appearanceSwitched"));
                      }}
                      options={[
                        { value: "system", label: t("settings.appearanceSystem") },
                        { value: "light", label: t("settings.appearanceLight") },
                        { value: "dark", label: t("settings.appearanceDark") },
                      ]}
                    />
                  }
                />
              </div>

              <div className="pb-4">
                <SettingRow
                  title={t("settings.language")}
                  detail={t("settings.languageDetail")}
                  control={
                    <Segmented
                      value={currentLanguage()}
                      onChange={(value) => changeLanguage(value as LanguageId)}
                      options={[
                        { value: "zh", label: "中文" },
                        { value: "en", label: "English" },
                      ]}
                    />
                  }
                />
              </div>

              <div className="py-5">
                <SettingRow
                  title={t("settings.fontPx")}
                  detail={t("settings.fontPxDetail", { min: FONT_PX_MIN, max: FONT_PX_MAX })}
                  control={
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={FONT_PX_MIN}
                        max={FONT_PX_MAX}
                        value={fontDraft}
                        onChange={(event) =>
                          setFontDraft(event.target.value.replace(/[^\d]/g, "").slice(0, 2))
                        }
                        onBlur={commitFontPx}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitFontPx();
                            event.currentTarget.blur();
                          }
                        }}
                        className="h-8 w-[66px] text-right font-mono text-[11px]"
                      />
                      <span className="text-[11px] text-ink3">px</span>
                    </div>
                  }
                />
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">{t("settings.accent")}</div>
                    <div className="mt-0.5 text-[11.5px] text-ink3">
                      {t("settings.accentDetail")}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="secondary"
                    pill
                    onClick={() => {
                      setDraft({ ...draft, accentPreset: "iconOrange", accentSeed: null });
                      void save({ accentPreset: "iconOrange", accentSeed: null }, t("settings.accentReset"));
                    }}
                  >
                    {t("settings.restoreDefaults")}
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
                          setDraft({ ...draft, accentPreset: preset.id, accentSeed: null });
                          void save({ accentPreset: preset.id, accentSeed: null }, t("settings.accentPicked", { label: preset.label }));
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
                    <span className="text-[11.5px] text-ink3">{t("settings.custom")}</span>
                    <label
                      className="relative h-[20px] w-[52px] cursor-pointer overflow-hidden rounded-full border border-line"
                      style={{
                        background:
                          "linear-gradient(90deg, #7c3aed 0%, #ec4899 38%, #f59e0b 70%, #10b981 100%)",
                      }}
                      title={t("settings.accentCustomTitle")}
                    >
                      <input
                        type="color"
                        className="absolute inset-0 cursor-pointer opacity-0"
                        value={draft.accentSeed !== null ? `#${draft.accentSeed.toString(16).padStart(6, "0")}` : "#7c3aed"}
                        onChange={(event) => {
                          const seed = Number.parseInt(event.target.value.slice(1), 16);
                          setDraft({ ...draft, accentPreset: "custom", accentSeed: seed });
                          void save({ accentPreset: "custom", accentSeed: seed }, t("settings.accentUpdated"));
                        }}
                      />
                    </label>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <span className="btn-primary-tactile inline-flex h-[22px] items-center rounded-full px-2.5 text-[10.5px] font-medium text-on-accent">
                    {t("settings.accentPreview")}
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
                  title={t("settings.immersive")}
                  detail={t("settings.immersiveDetail")}
                  control={
                    <Switch
                      checked={fullscreenMode === "immersive"}
                      onChange={(value) => {
                        void api
                          .setImmersiveFullscreen(value)
                          .catch((error) => toast("info", errorMessage(error)));
                      }}
                      label={t("settings.immersive")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.reduceMotion")}
                  detail={t("settings.reduceMotionDetail")}
                  control={
                    <Switch
                      checked={draft.reduceMotion}
                      onChange={(value) => {
                        setDraft({ ...draft, reduceMotion: value });
                        void save({ reduceMotion: value });
                      }}
                      label={t("settings.reduceMotion")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.launchAtLogin")}
                  detail={t("settings.launchAtLoginDetail")}
                  control={
                    <Switch
                      checked={settings.launchAtLogin}
                      onChange={(value) => void toggleLaunch(value)}
                      label={t("settings.launchAtLogin")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.trayIcon")}
                  detail={t("settings.trayIconDetail")}
                  control={
                    <Segmented
                      value={settings.trayIcon}
                      onChange={(value) => void toggleTrayIcon(value)}
                      options={[
                        { value: "dock", label: t("settings.trayDockOnly") },
                        { value: "dock+menubar", label: t("settings.trayDockMenubar") },
                      ]}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.autoStartEngine")}
                  detail={t("settings.autoStartEngineDetail")}
                  control={
                    <Switch
                      checked={draft.autoStartEngine}
                      onChange={(value) => {
                        setDraft({ ...draft, autoStartEngine: value });
                        void save({ autoStartEngine: value });
                      }}
                      label={t("settings.autoStartEngine")}
                    />
                  }
                />
                <SettingRow
                  title={t("settings.defaultEngine")}
                  detail={t("settings.defaultEngineDetail")}
                  control={
                    <Select
                      size="sm"
                      value={settings.defaultEngine ?? defaultEngine ?? ""}
                      placeholder={t("settings.notSelected")}
                      options={[
                        { value: "", label: t("settings.notSelected") },
                        ...engines.map((engine) => ({ value: engine.id, label: engine.name })),
                      ]}
                      onChange={async (engine) => {
                        if (!engine) return;
                        try {
                          await api.setDefaultEngine(engine);
                          await refresh();
                          toast("success", t("settings.defaultEngineUpdated"));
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
                  title={t("settings.onboarding")}
                  detail={t("settings.onboardingDetail")}
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setSection("engines")}>
                      {t("settings.open")}
                    </Button>
                  }
                />
                <SettingRow
                  title={t("settings.restoreDefaults")}
                  detail={t("settings.resetDetail")}
                  control={
                    <Button size="xs" variant="secondary" pill onClick={() => setResetOpen(true)}>
                      {t("settings.restore")}
                    </Button>
                  }
                />
              </div>
            </div>
          ) : null}

          {section === "source" ? (
            <div>
              <SectionTitle
                title={t("settings.modelSource")}
                detail={t("settings.modelSourceDetail")}
              />
              <div className="mt-4 space-y-4">
                <Field
                  label={t("settings.defaultSource")}
                  hint={t("settings.defaultSourceHint")}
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
                <Field label={t("settings.hfEndpoint")} hint={t("settings.hfEndpointHint")}>
                  <Input
                    value={draft.hfEndpoint}
                    placeholder="https://huggingface.co"
                    onChange={(event) => setDraft({ ...draft, hfEndpoint: event.target.value })}
                  />
                </Field>
                <Field label={t("settings.hfToken")} hint={t("settings.hfTokenHint")}>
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
                      t("settings.modelSourceSaved"),
                    )
                  }
                >
                  {t("settings.saveSource")}
                </Button>
              </div>
            </div>
          ) : null}

          {section === "interface" ? (
            <div>
              <SectionTitle title={t("settings.interface")} detail={t("settings.interfaceDetail")} />
              <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-line py-3">
                <span
                  className={cx(
                    "h-2 w-2 rounded-full",
                    gateway.running ? "bg-good breathing-dot" : "bg-bad",
                  )}
                />
                <span className="text-[12px] font-medium text-ink">
                  {gateway.running ? t("settings.running") : t("settings.notRunning")}
                </span>
                <span className="selectable font-mono text-[11px] text-ink2">{gatewayBase}</span>
                <CopyButton text={gatewayBase} label={t("settings.copyGatewayAddress")} className="ml-auto" />
              </div>
              <div className="divide-y divide-line">
                <SettingRow
                  title={t("settings.gatewayPort")}
                  detail={t("settings.gatewayPortDetail")}
                  control={
                    <Input
                      value={gatewayPort}
                      onChange={(event) => {
                        portDirty.current = true;
                        setGatewayPort(event.target.value.replace(/\D/g, ""));
                      }}
                      className="h-8 w-[88px] text-right font-mono text-[11px]"
                    />
                  }
                />
                <SettingRow
                  title={t("settings.auth")}
                  detail={t("settings.authDetail")}
                  control={<Pill tone="neutral">{t("settings.authOff")}</Pill>}
                />
              </div>
              <div className="mt-3 flex justify-end gap-1.5 border-t border-line pt-4">
                <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(gatewayBase)}>
                  {t("settings.copyBaseUrl")}
                </Button>
                <Button size="sm" variant="primary" onClick={() => void restartGateway()}>
                  {t("settings.restartGateway")}
                </Button>
              </div>
            </div>
          ) : null}

          {section === "chat" ? (
            <div>
              <SectionTitle title={t("settings.chat")} detail={t("settings.chatDetail")} />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label={t("settings.temperature")} hint={t("settings.temperatureHint", { value: draft.temperature.toFixed(2) })}>
                  <Slider
                    min={0}
                    max={2}
                    step={0.05}
                    value={draft.temperature}
                    label={t("settings.temperature")}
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
                  hint={draft.topK === 0 ? t("settings.topKUnlimited") : `${draft.topK}`}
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
                <Field label={t("settings.presencePenalty")} hint={t("settings.presencePenaltyHint", { value: draft.presencePenalty.toFixed(2) })}>
                  <Slider
                    min={-2}
                    max={2}
                    step={0.05}
                    value={draft.presencePenalty}
                    label={t("settings.presencePenalty")}
                    onChange={(presencePenalty) => setDraft({ ...draft, presencePenalty })}
                  />
                </Field>
                <Field label={t("settings.repetitionPenalty")} hint={t("settings.repetitionPenaltyHint", { value: draft.repetitionPenalty.toFixed(2) })}>
                  <Slider
                    min={0.5}
                    max={2}
                    step={0.01}
                    value={draft.repetitionPenalty}
                    label={t("settings.repetitionPenalty")}
                    onChange={(repetitionPenalty) =>
                      setDraft({ ...draft, repetitionPenalty })
                    }
                  />
                </Field>
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-4">
                <Field label={t("settings.maxOutput")} hint={t("settings.maxOutputHint")} className="w-[160px]">
                  <Input
                    type="number"
                    min={0}
                    value={draft.maxTokens || ""}
                    placeholder={t("settings.noLimit")}
                    onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) || 0 })}
                  />
                </Field>
                <div>
                  <span className="mb-1.5 block text-[11px] text-ink2">{t("settings.thinkingMode")}</span>
                  <Segmented
                    value={draft.thinkingMode}
                    onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
                    options={[
                      { value: "off", label: t("settings.off") },
                      { value: "on", label: t("settings.on") },
                    ]}
                  />
                </div>
                {draft.thinkingMode === "on" ? (
                  <div>
                    <span className="mb-1.5 block text-[11px] text-ink2">{t("settings.reasoningLevel")}</span>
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
                <Field label={t("settings.systemPrompt")} hint={t("settings.systemPromptHint")}>
                  <Textarea
                    rows={3}
                    value={draft.systemPrompt}
                    placeholder={t("settings.systemPromptPlaceholder")}
                    onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
                  />
                </Field>
              </div>

              <div className="mt-4 divide-y divide-line border-t border-line">
                <SettingRow
                  title={t("settings.personaPresets")}
                  detail={
                    defaultPersona
                      ? t("settings.defaultPersonaOn", { name: defaultPersona.name })
                      : t("settings.defaultPersonaOff")
                  }
                  control={
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="persona"
                      onClick={() => setSection("personas")}
                    >
                      {t("settings.managePersonas")}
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
                  {t("settings.restoreDefaults")}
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
                  {t("settings.saveChatParams")}
                </Button>
              </div>
            </div>
          ) : null}

          {section === "voice" ? (
            <div>
              <div className="flex items-start justify-between gap-4">
                <SectionTitle
                  title={t("settings.voice")}
                  detail={t("settings.voiceDetail")}
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="restore"
                    onClick={() => void restoreBuiltinVoices()}
                  >
                    {t("settings.restoreBuiltin")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="spark"
                    onClick={() => {
                      setComposerDraft(t("settings.voiceCraftDraft"));
                      setPage("chat");
                      window.setTimeout(
                        () => window.dispatchEvent(new Event("mimi:focus-composer")),
                        90,
                      );
                    }}
                  >
                    {t("settings.aiCraft")}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="plus"
                    onClick={() => setVoiceEditor({ open: true, target: null })}
                  >
                    {t("settings.newVoice")}
                  </Button>
                </div>
              </div>
              <div className="mt-4">
                <span className="mb-2 block text-[11px] text-ink2">{t("settings.voicePresets")}</span>
                {speechGroups.map((group) => {
                  const groupItems = voices.filter(
                    (preset) => preset.gender === group.id,
                  );
                  if (groupItems.length === 0) return null;
                  return (
                    <div key={group.id} className="mb-3 last:mb-0">
                      <span className="mb-1.5 block text-[10.5px] text-ink3">
                        {t(group.label)}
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
                                  <Tag>{preset.builtin ? t("settings.builtin") : t("settings.custom")}</Tag>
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
                                    {t("settings.edit")}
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
                                          toast("success", t("settings.voiceDeleted", { name: preset.name }));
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
                                      ? t("settings.confirmDelete")
                                      : t("settings.delete")}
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
                  label={t("settings.voiceStyle")}
                  hint={t("settings.voiceStyleHint")}
                >
                  <Textarea
                    rows={4}
                    value={draft.speechStyle}
                    placeholder={t("settings.voiceStylePlaceholder")}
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
                    {t("settings.restoreDefaults")}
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
                    {t("settings.saveVoice")}
                  </Button>
                </div>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-ink3">
                {t("settings.voiceNote")}
              </p>
            </div>
          ) : null}

          {section === "personas" ? (
            <div>
              <div className="flex items-start justify-between gap-4">
                <SectionTitle
                  title={t("settings.personaPresets")}
                  detail={t("settings.personaPresetsDetail")}
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="restore"
                    onClick={() => void restoreBuiltinPersonas()}
                  >
                    {t("settings.restoreBuiltin")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="spark"
                    onClick={() => {
                      setComposerDraft(t("settings.personaCraftDraft"));
                      setPage("chat");
                      window.setTimeout(
                        () => window.dispatchEvent(new Event("mimi:focus-composer")),
                        90,
                      );
                    }}
                  >
                    {t("settings.aiCraft")}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="plus"
                    onClick={() => setPersonaEditor({ open: true, target: null })}
                  >
                    {t("settings.newPersona")}
                  </Button>
                </div>
              </div>

              <div className="mt-4 border-t border-line py-4">
                <SettingRow
                  title={t("settings.defaultPersona")}
                  detail={t("settings.defaultPersonaDetail")}
                  control={
                    <Select
                      value={settings.defaultPersonaId ?? ""}
                      onChange={(value) =>
                        void save(
                          { defaultPersonaId: value ? value : null },
                          value ? t("settings.defaultPersonaUpdated") : t("settings.defaultPersonaNone"),
                        )
                      }
                      options={[
                        { value: "", label: t("settings.defaultAssistantOption") },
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
                          {t("settings.assistantIdentityTitle")}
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
                          <Tag>{t("settings.imageCount", { count: draft.assistantIdentity.referenceImages.length })}</Tag>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-ink3">
                        {[
                          draft.assistantIdentity?.genderAge,
                          draft.assistantIdentity?.body,
                        ]
                          .filter(Boolean)
                          .join(" · ") || t("settings.assistantIdentityFallback")}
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
                            t("settings.assistantIdentitySaved"),
                          )
                        }
                      >
                        {t("settings.saveIdentity")}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => setAssistantIdentityOpen((open) => !open)}
                    >
                      {assistantIdentityOpen ? t("settings.collapse") : t("settings.editIdentity")}
                    </Button>
                  </div>
                </div>
                {assistantIdentityOpen ? (
                  <div className="mt-3 border-t border-line pt-3">
                    <IdentityEditorSection
                      value={draft.assistantIdentity ?? emptySelfIdentity()}
                      onChange={(assistantIdentity) =>
                        setDraft((prev) =>
                          prev ? { ...prev, assistantIdentity } : prev,
                        )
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
                      ? t("settings.thinkingOff")
                      : item.thinkingMode === "on"
                        ? t("settings.thinkingOn", { effort: item.reasoningEffort ?? "medium" })
                        : null,
                    item.temperature !== null ? t("settings.temperatureValue", { value: item.temperature.toFixed(2) }) : null,
                    item.presencePenalty !== null
                      ? t("settings.presencePenaltyValue", { value: item.presencePenalty.toFixed(2) })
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
                              {isDefault ? <Tag>{t("settings.default")}</Tag> : null}
                              {item.builtin ? <Tag>{t("settings.builtin")}</Tag> : null}
                              {item.identity?.name && item.identity.name !== item.name ? (
                                <Tag>{item.identity.name}</Tag>
                              ) : null}
                              {item.identity?.referenceImages?.length ? (
                                <Tag>{t("settings.imageCount", { count: item.identity.referenceImages.length })}</Tag>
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
                                isDefault ? t("settings.defaultRemoved") : t("settings.defaultSet", { name: item.name }),
                              )
                            }
                          >
                            {isDefault ? t("settings.unsetDefault") : t("settings.setDefault")}
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => setPersonaEditor({ open: true, target: item })}
                          >
                            {t("settings.edit")}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              void api
                                .duplicatePersona(item.id)
                                .then((list) => {
                                  syncPersonas(list);
                                  toast("success", t("settings.personaDuplicated", { name: item.name }));
                                })
                                .catch((error) => toast("error", errorMessage(error)));
                            }}
                          >
                            {t("settings.duplicate")}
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
                                    toast("success", t("settings.personaRestored", { name: item.name }));
                                  })
                                  .catch((error) => toast("error", errorMessage(error)));
                              }}
                            >
                              {t("settings.restoreDefaults")}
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
                                  toast("success", t("settings.personaDeleted", { name: item.name }));
                                })
                                .catch((error) => toast("error", errorMessage(error)));
                            }}
                          >
                            {confirming ? t("settings.confirmDelete") : t("settings.delete")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {section === "about" ? (
            <div>
              <div className="mb-2 flex items-center gap-3.5 border-b border-line pb-4">
                <AppMark size={40} />
                <div>
                  <div className="text-[14px] font-semibold text-ink">咪咪 {version}</div>
                  <div className="text-[11.5px] text-ink3">{t("settings.aboutTagline")}</div>
                </div>
                <Pill tone="accent" className="ml-auto">
                  {t("settings.aboutDesktopRebuild")}
                </Pill>
              </div>
              <div className="divide-y divide-line">
                <SettingRow
                  title={t("settings.supportDir")}
                  detail={<span className="selectable break-all font-mono text-[9.5px]">{supportDir}</span>}
                  control={
                    <div className="flex gap-1">
                      <CopyButton text={supportDir} label={t("settings.copySupportDir")} />
                      <IconButton icon="folder" label={t("settings.revealInFinder")} onClick={() => void api.revealPath(supportDir)} />
                    </div>
                  }
                />
                <SettingRow
                  title={t("settings.logDir")}
                  detail={<span className="font-mono text-[9.5px]">{logsDir}</span>}
                  control={
                    <IconButton
                      icon="folder"
                      label={t("settings.revealLogDir")}
                      onClick={() =>
                        void api.revealPath(logsDir).catch(() => undefined)
                      }
                    />
                  }
                />
                <SettingRow
                  title={t("settings.runtime")}
                  detail={`${hardware.platform} · ${hardware.chip}`}
                  control={<span className="font-mono text-[10px] text-ink3">{t("settings.cpuCores", { count: hardware.cpuCores })}</span>}
                />
                <SettingRow
                  title={t("settings.techStack")}
                  detail="Tauri 2 · Rust · React · Tailwind CSS · Vite"
                  control={<Pill tone="neutral">{t("settings.rebuildBranch")}</Pill>}
                />
              </div>
            </div>
          ) : null}
        </div>
        )}
      </div>

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title={t("settings.resetTitle")}
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)}>
              {t("settings.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                setResetOpen(false);
                const reset: Partial<Settings> = {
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
                  defaultPersonaId: null,
                  activeVoiceId: "yujie",
                  speechStyle: defaultSpeechStyle,
                };
                // draft 会保留未保存的编辑，这里显式写回默认值，重置后界面才真的显示默认配置。
                setDraft((prev) => (prev ? { ...prev, ...reset } : prev));
                await save(reset, t("settings.resetDone"));
              }}
            >
              {t("settings.restore")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("settings.resetBody")}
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
  const { t } = useTranslation();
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
        void audio.play().catch(() => toast("error", t("settings.auditionFailed")));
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
      {busy ? t("settings.generating") : playing ? t("settings.pauseAudition") : t("settings.audition")}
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
