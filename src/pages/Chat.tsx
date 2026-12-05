// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { convertFileSrc } from "@tauri-apps/api/core";

import { FamilyMark } from "../components/FamilyMark";
import { Icon, type IconName } from "../components/Icon";
import { MarkdownView } from "../components/Markdown";
import { MissionLiveBar } from "../components/MissionLiveBar";
import { MissionPanel } from "../components/MissionPanel";
import { ModelPicker } from "../components/ModelPicker";
import {
  PersonaEditorModal,
  resolvePersonaIcon,
} from "../components/PersonaEditorModal";
import {
  FullPermissionModal,
  PermissionPicker,
  useCompactPermission,
} from "../components/PermissionPicker";
import { ThinkingSlider } from "../components/ThinkingSlider";
import { TypedTextarea } from "../components/TypedTextarea";
import {
  AppMark,
  Button,
  Collapsible,
  EngineMark,
  Input,
  LocalImage,
  Modal,
  Pill,
  Popover,
  PulseDot,
  Segmented,
  Slider,
  Spinner,
  Switch,
  Tag,
  Textarea,
  cx,
  useClickOutside,
  usePresence,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { copyText, duration, greeting, maskToolMarkup, shortModel, stateLabel } from "../lib/format";
import type {
  ChatMessage,
  EngineView,
  PermissionMode,
  Persona,
  Settings,
  SkillView,
} from "../lib/types";
import { useApp, type StreamState } from "../store";

/// 输入框一次最多几张附件：与原生版的视觉输入上限一致。
const MAX_ATTACHMENTS = 4;

/// 有些截图工具会在剪贴板里顺带留一段图片名；只有这种文字才让位给位图，
/// 普通整句正文仍然走正常粘贴。
function looksLikeImageReference(text: string): boolean {
  if (!text || text.includes("\n") || text.length > 260) return false;
  if (text.toLowerCase().startsWith("file://")) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|tiff?)$/i.test(text);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取剪贴板图片失败"));
    reader.readAsDataURL(file);
  });
}

export function ChatPage() {
  // 分开订阅热字段：日志、下载进度和引擎状态不再带动整段对话重渲染。
  const chat = useApp((state) => state.snapshot?.chat);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const skillRows = useApp((state) => state.snapshot?.skills) ?? [];
  const memories = useApp((state) => state.snapshot?.memories) ?? [];
  const personas = useApp((state) => state.snapshot?.personas) ?? [];
  const workspaces = useApp((state) => state.snapshot?.workspaces) ?? [];
  const activeEngineId = useApp((state) => state.snapshot?.activeEngine);
  const settings = useApp((state) => state.snapshot?.settings);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const switchModel = useApp((state) => state.switchModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const setPage = useApp((state) => state.setPage);
  const applyChat = useApp((state) => state.applyChat);
  const send = useApp((state) => state.send);
  const generateVideo = useApp((state) => state.generateVideo);
  const stop = useApp((state) => state.stop);
  const toast = useApp((state) => state.toast);
  const draft = useApp((state) => state.composerDraft);
  const setDraft = useApp((state) => state.setComposerDraft);
  const phase = useApp((state) => state.chatPhase);
  const missionPanelOpen = useApp((state) => state.missionPanelOpen);
  const setMissionPanelOpen = useApp((state) => state.setMissionPanelOpen);

  const conversation = chat?.conversation ?? [];
  const activeThreadId = chat?.activeThreadId ?? null;
  const activeThread = chat?.threads.find((thread) => thread.id === activeThreadId) ?? null;
  const engine =
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    null;
  const runtime = engine?.runtime;
  const model = selectedModel ?? runtime?.model ?? engine?.lastModel ?? null;
  const activeTurnId = useApp((state) => {
    const found = Object.values(state.streaming).find(
      (stream) => stream.threadId === state.snapshot?.chat.activeThreadId,
    );
    return found?.turnId ?? null;
  });
  const streaming = Boolean(activeTurnId);
  const livePhase = phase && phase.threadId === activeThreadId ? phase.phase : null;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [switchPrompt, setSwitchPrompt] = useState<{
    text: string;
    images: string[];
    reason: string;
  } | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [jumpVisible, setJumpVisible] = useState(false);
  const selectedRow = engine?.models.find((row) => row.id === model);
  // Drawing is an app-level capability: the text model decides when a picture
  // is needed and calls `generate_images`; there is no draw mode in the UI.
  const supportsChat = selectedRow?.capabilities.includes("chat") ?? true;
  const videoCapable = Boolean(selectedRow?.capabilities.includes("video"));
  const [videoMode, setVideoMode] = useState(false);
  // Voice replies are a per-conversation switch, not a one-shot mode: every
  // assistant turn in this thread speaks its final answer while it is on.
  const [voiceMode, setVoiceMode] = useState(() => Boolean(activeThread?.voiceReplies));
  const voiceCapable = useMemo(
    () =>
      engines.some((row) =>
        row.models.some((model) =>
          model.capabilities.some(
            (capability) => capability === "speech" || capability === "audio",
          ),
        ),
      ),
    [engines],
  );
  useEffect(() => {
    setVoiceMode(Boolean(activeThread?.voiceReplies));
  }, [activeThreadId, activeThread?.voiceReplies]);
  useEffect(() => {
    if (!voiceCapable) setVoiceMode(false);
  }, [voiceCapable]);
  const [extractingMemory, setExtractingMemory] = useState(false);
  const [chatMemoryEnabled, setChatMemoryEnabled] = useState(
    () => activeThread?.memoryEnabled ?? true,
  );
  useEffect(() => {
    setChatMemoryEnabled(activeThread?.memoryEnabled ?? true);
  }, [activeThreadId, activeThread?.memoryEnabled]);
  // The permission mode is per conversation too: it decides which tool calls
  // pause for an approval dialog in this thread.
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(
    () => activeThread?.permissionMode ?? "default",
  );
  useEffect(() => {
    setPermissionMode(activeThread?.permissionMode ?? "default");
  }, [activeThreadId, activeThread?.permissionMode]);
  const [permissionConfirm, setPermissionConfirm] = useState(false);
  const [draftPersonaId, setDraftPersonaId] = useState<string | null>(
    () => activeThread?.personaId ?? settings?.defaultPersonaId ?? null,
  );
  const [personaEditor, setPersonaEditor] = useState<{
    open: boolean;
    target: Persona | null;
    selectOnCreate: boolean;
  }>({ open: false, target: null, selectOnCreate: false });

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const jumpVisibleRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /// 最近一次真正派发了 paste 事件的时间。WebKit 在剪贴板只有位图时不会
  /// 派发该事件，⌘V 的兜底据此判断要不要直接读系统剪贴板。
  const pasteEventAt = useRef(0);

  useEffect(() => {
    // Video is still a mode: only video-only models enter it automatically.
    if (!videoCapable) {
      setVideoMode(false);
    } else if (!supportsChat) {
      setVideoMode(true);
    } else {
      setVideoMode(false);
    }
    // Never carry a media mode into another conversation (or a fresh one).
  }, [videoCapable, supportsChat, engine?.id, model, activeThreadId]);

  const visibleMessages = useMemo(
    () => conversation.filter((message) => message.role !== "tool"),
    [conversation],
  );
  const enabledMemoryCount = useMemo(
    () => memories.filter((item) => item.enabled).length,
    [memories],
  );

  // Global skills plus this thread's project skills; a project skill wins over
  // a global one with the same id, matching the backend resolver.
  const skills = useMemo(() => {
    const workspaceId = activeThread?.workspaceId ?? null;
    const merged = new Map<string, SkillView>();
    for (const skill of skillRows) {
      if (!skill.enabled) continue;
      if (skill.workspaceId && skill.workspaceId !== workspaceId) continue;
      const existing = merged.get(skill.id);
      if (!existing || skill.workspaceId) merged.set(skill.id, skill);
    }
    return [...merged.values()].sort((left, right) => left.id.localeCompare(right.id));
  }, [skillRows, activeThread?.workspaceId]);
  const slashQuery = /^\/([^\s]*)$/.exec(draft)?.[1] ?? null;
  const slashSkills =
    slashQuery === null
      ? []
      : skills
          .filter((skill) => {
            const query = slashQuery.toLowerCase();
            return (
              skill.id.toLowerCase().includes(query) ||
              skill.name.toLowerCase().includes(query)
            );
          })
          .slice(0, 8);
  const [slashIndex, setSlashIndex] = useState(0);
  useEffect(() => setSlashIndex(0), [slashQuery]);

  const pickSkill = (skill: SkillView) => {
    setDraft(`/${skill.id} `);
    window.requestAnimationFrame(() => {
      const area = textareaRef.current;
      if (!area) return;
      area.focus();
      const end = area.value.length;
      area.setSelectionRange(end, end);
    });
  };

  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) {
      setDraftPersonaId(activeThread?.personaId ?? settings?.defaultPersonaId ?? null);
    }
  }, [
    activeThreadId,
    activeThread?.personaId,
    activeThread?.messages.length,
    settings?.defaultPersonaId,
  ]);

  // 语音 / 记忆 / 人格这些开关都存在会话上。如果进入对话页时还没有会话，
  // 先落一个草稿会话，否则这些开关没有地方存，切页后就会被重置。
  const ensuringDraftRef = useRef(false);
  useEffect(() => {
    if (!chat || activeThreadId || ensuringDraftRef.current) return;
    ensuringDraftRef.current = true;
    void api
      .newChat(null)
      .then((next) => applyChat(next))
      .catch((error) => toast("error", errorMessage(error)))
      .finally(() => {
        ensuringDraftRef.current = false;
      });
  }, [chat, activeThreadId, applyChat, toast]);

  useEffect(() => {
    if (stickRef.current) scrollToBottom(scrollRef);
  }, [visibleMessages.length, activeThreadId]);

  useEffect(() => {
    const focusComposer = () => textareaRef.current?.focus();
    window.addEventListener("flashcat:focus-composer", focusComposer);
    return () => window.removeEventListener("flashcat:focus-composer", focusComposer);
  }, []);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    stickRef.current = distance < 90;
    const nextJump = distance > 240;
    if (nextJump !== jumpVisibleRef.current) {
      jumpVisibleRef.current = nextJump;
      setJumpVisible(nextJump);
    }
  };

  const effectiveMemory = Boolean(settings?.memoryEnabled && chatMemoryEnabled);
  const activePersonaId =
    activeThread && activeThread.messages.length > 0
      ? (activeThread.personaId ?? null)
      : draftPersonaId;
  const activePersona = useMemo(
    () => personas.find((item) => item.id === activePersonaId) ?? null,
    [personas, activePersonaId],
  );

  const handleSelectPersona = async (personaId: string | null) => {
    if (activeThread && activeThread.messages.length > 0) {
      try {
        const next = await api.setChatPersona(activeThread.id, personaId);
        applyChat(next);
      } catch (error) {
        toast("error", errorMessage(error));
      }
      return;
    }
    setDraftPersonaId(personaId);
    if (activeThread) {
      try {
        const next = await api.setChatPersona(activeThread.id, personaId);
        applyChat(next);
      } catch (error) {
        toast("error", errorMessage(error));
      }
    }
    await useApp.getState().updateSettings({ defaultPersonaId: personaId });
  };

  const toggleVoiceMode = async () => {
    if (!voiceCapable) {
      toast("warning", "先安装一个语音模型");
      return;
    }
    const next = !voiceMode;
    setVoiceMode(next);
    if (!activeThread) return;
    try {
      const nextChat = await api.setChatVoice(activeThread.id, next);
      applyChat(nextChat);
    } catch (error) {
      setVoiceMode(!next);
      toast("error", errorMessage(error));
    }
  };

  const toggleChatMemory = async () => {
    const next = !chatMemoryEnabled;
    setChatMemoryEnabled(next);
    if (!activeThread) return;
    try {
      const nextChat = await api.setChatMemory(activeThread.id, next);
      applyChat(nextChat);
    } catch (error) {
      setChatMemoryEnabled(!next);
      toast("error", errorMessage(error));
    }
  };

  const applyPermissionMode = async (mode: PermissionMode) => {
    const previous = permissionMode;
    setPermissionMode(mode);
    if (!activeThread) return;
    try {
      const next = await api.setChatPermission(activeThread.id, mode);
      applyChat(next);
    } catch (error) {
      setPermissionMode(previous);
      toast("error", errorMessage(error));
    }
  };

  // Full permission goes through its own confirmation first; everything else
  // switches immediately. Without an active conversation the pick only lives in
  // the composer and rides along with the first message.
  const selectPermissionMode = (mode: PermissionMode) => {
    if (mode === permissionMode) return;
    if (mode === "full") {
      setPermissionConfirm(true);
      return;
    }
    void applyPermissionMode(mode);
  };

  const doSend = async (text: string, attachments: string[]) => {
    const ok = await send(
      text,
      attachments,
      effectiveMemory,
      activePersonaId,
      voiceMode,
      permissionMode,
    );
    if (ok) {
      setDraft("");
      setImages([]);
      stickRef.current = true;
      requestAnimationFrame(() => scrollToBottom(scrollRef));
    }
  };

  const submit = async () => {
    const text = draft.trim();
    if (!text && images.length === 0) return;
    if (streaming) return;
    if (videoMode && videoCapable) {
      const ok = await generateVideo(text, images);
      if (ok) {
        setDraft("");
        setImages([]);
        stickRef.current = true;
        // One-shot intent: when a chat model is selected, hand the next
        // message back to it instead of keeping every turn on the video model.
        if (supportsChat) setVideoMode(false);
      }
      return;
    }
    if (!engine || !model) {
      toast("warning", "先下载并选择一个模型");
      return;
    }
    const activeRuntime = engines.find((row) => row.active)?.runtime;
    const crossEngine =
      activeEngineId != null &&
      activeEngineId !== engine.id &&
      activeRuntime != null &&
      activeRuntime.state !== "stopped" &&
      activeRuntime.state !== "failed";
    const hotSwitch =
      engine.runtime.state === "ready" &&
      Boolean(engine.runtime.model) &&
      engine.runtime.model !== model;
    if (crossEngine || hotSwitch) {
      setSwitchPrompt({
        text,
        images,
        reason: crossEngine
          ? `会先停止 ${engines.find((row) => row.id === activeEngineId)?.name ?? "当前引擎"}，再启动 ${engine.name}。`
          : `会卸下当前常驻权重，短暂中断 ${engine.name} 的服务。`,
      });
      return;
    }
    await doSend(text, images);
  };

  const quickAddMemory = async (content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return false;
    try {
      const next = await api.addMemory({
        content: trimmed,
        category: "moment",
        threadId: activeThreadId,
      });
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, memories: next } });
      }
      return true;
    } catch (error) {
      toast("error", errorMessage(error));
      return false;
    }
  };

  const extractThreadMemories = async () => {
    if (!activeThreadId || !engine || !model || extractingMemory) return;
    setExtractingMemory(true);
    try {
      const added = await api.extractThreadMemories({
        engine: engine.id,
        model,
        threadId: activeThreadId,
      });
      if (added.length === 0) {
        toast("info", "这段对话里暂时没有需要长期记住的新信息");
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setExtractingMemory(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as unknown as { isComposing?: boolean };
    if (native.isComposing) return;
    // ⌘V 后没有 paste 事件 = 剪贴板里只有位图（微信截图），走原生兜底。
    if (
      event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "v"
    ) {
      const started = performance.now();
      window.setTimeout(() => {
        if (pasteEventAt.current >= started) return;
        void pasteFromClipboard();
      }, 90);
    }
    if (slashSkills.length) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex((index) => (index + 1) % slashSkills.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex((index) => (index - 1 + slashSkills.length) % slashSkills.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDraft("");
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        pickSkill(slashSkills[Math.min(slashIndex, slashSkills.length - 1)]);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const addImages = async () => {
    try {
      const picked = await api.pickImages();
      if (picked.length) {
        setImages((current) => [...current, ...picked].slice(0, MAX_ATTACHMENTS));
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// 微信 / QQ 截图只把位图放在剪贴板里，没有文件路径。webview 能拿到
  /// File，落盘到支持目录后再走和「添加图片」相同的附件路径。
  const pasteImages = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    pasteEventAt.current = performance.now();
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = Array.from(clipboard.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!files.length) return;
    const text = clipboard.getData("text/plain").trim();
    // 截图工具偶尔顺带写一段文件名；没有正文时按图片处理，有正文就让文字
    // 正常粘贴，避免抢走用户真正想贴的内容。
    if (text && !looksLikeImageReference(text)) return;
    event.preventDefault();
    const slots = MAX_ATTACHMENTS - images.length;
    if (slots <= 0) {
      toast("warning", `最多附 ${MAX_ATTACHMENTS} 张图片`);
      return;
    }
    try {
      const saved: string[] = [];
      for (const file of files.slice(0, slots)) {
        const dataUrl = await readAsDataUrl(file);
        saved.push(await api.savePastedImage(dataUrl));
      }
      if (saved.length) {
        setImages((current) => [...current, ...saved].slice(0, MAX_ATTACHMENTS));
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// WebKit 对「只有位图」的剪贴板不派发 paste 事件，⌘V 看起来完全没反应。
  /// 按键后等一小会儿，如果没有任何 paste 事件，就直接读系统剪贴板。
  const pasteFromClipboard = async () => {
    if (images.length >= MAX_ATTACHMENTS) {
      toast("warning", `最多附 ${MAX_ATTACHMENTS} 张图片`);
      return;
    }
    try {
      const path = await api.pasteImageFromClipboard();
      if (!path) return;
      setImages((current) =>
        current.length >= MAX_ATTACHMENTS ? current : [...current, path],
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const isEmpty = visibleMessages.length === 0;
  useEffect(() => {
    if (isEmpty && jumpVisibleRef.current) {
      jumpVisibleRef.current = false;
      setJumpVisible(false);
    }
  }, [isEmpty, activeThreadId]);

  if (!settings) return null;
  const workspaceName = activeThread?.workspaceId
    ? workspaces.find((workspace) => workspace.path === activeThread.workspaceId)?.name ?? null
    : null;

  return (
    <div
      className={cx(
        "relative flex h-full min-h-0 flex-col bg-canvas chat-stage-bg",
        isEmpty && "chat-stage-bg-empty",
      )}
    >
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cx(
          // 始终预留滚动条轨道：思考展开等导致内容变高时，滚动条只是出现，
          // 不会把整列内容往左挤。左侧补回轨道宽度，内容列才会和下方输入框
          // 共用同一条中线（否则会被轨道挤偏半个滚动条）。
          "chat-scroll flex-1 overflow-y-scroll",
          isEmpty
            ? "flex min-h-[150px] flex-col items-center pb-5 pt-4"
            : "min-h-0",
        )}
      >
        {isEmpty ? (
          // 与空态输入框同宽，左右边缘对齐。
          <div className="composer-column composer-column-compact my-auto">
            <Welcome
              model={model}
              engine={engine}
              onPickModel={() => setPickerOpen(true)}
              onPickPrompt={(text) => {
                setDraft(text);
                window.requestAnimationFrame(() => {
                  const area = textareaRef.current;
                  if (!area) return;
                  area.focus();
                  const end = area.value.length;
                  area.setSelectionRange(end, end);
                });
              }}
            />
          </div>
        ) : (
          <div className="chat-column pb-6 pt-3">
            {workspaceName || activePersona ? (
              <div className="mb-3 flex flex-wrap items-center justify-center gap-1.5">
                {workspaceName ? (
                  <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line/70 bg-well/80 px-2.5 text-[11px] font-medium text-ink3">
                    <Icon name="folder" size={11} />
                    {workspaceName}
                  </span>
                ) : null}
                {activePersona ? (
                  <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-accent-line/55 bg-accent-soft/80 px-2.5 text-[11px] font-medium text-accent">
                    {activePersona.identity?.referenceImages?.[0] ? (
                      <LocalImage
                        path={activePersona.identity.referenceImages[0]}
                        className="h-3.5 w-3.5 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <Icon name={resolvePersonaIcon(activePersona.icon)} size={11} />
                    )}
                    {activePersona.name}
                  </span>
                ) : null}
              </div>
            ) : null}
            {visibleMessages.map((message) =>
              message.role === "user" ? (
                <UserMessage key={message.id} message={message} />
              ) : (
                <AssistantMessage
                  key={message.id}
                  message={message}
                  turnId={message.id}
                  engine={engine}
                  voiceMode={voiceMode}
                  stage={message.id === activeTurnId ? (livePhase ?? inferPhase(runtime)) : null}
                  activePersonaId={activePersona?.id ?? null}
                  activeIdentityName={
                    activePersona
                      ? activePersona.identity?.name || activePersona.name
                      : settings.assistantIdentity?.name || "默认助手"
                  }
                  scrollRef={scrollRef}
                  stickRef={stickRef}
                />
              ),
            )}
            <div className="h-2" />
          </div>
        )}
      </div>

      <div className={cx("relative shrink-0", isEmpty ? "pb-4 pt-0" : "pb-5 pt-2")}>
        {!isEmpty ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-canvas via-canvas/80 to-transparent"
          />
        ) : null}
        {!isEmpty ? (
          <JumpToBottom
            visible={jumpVisible}
            onClick={() => {
              stickRef.current = true;
              scrollToBottom(scrollRef);
              jumpVisibleRef.current = false;
              setJumpVisible(false);
            }}
          />
        ) : null}

        <div className={cx("composer-column", isEmpty && "composer-column-compact")}>
          <MissionLiveBar />
          <div className="relative">
            {slashSkills.length ? (
              <SlashMenu
                skills={slashSkills}
                index={slashIndex}
                onPick={pickSkill}
              />
            ) : null}
            <Composer
              value={draft}
              onChange={setDraft}
              onSend={() => void submit()}
              onStop={() => activeTurnId && void stop(activeTurnId)}
              onPaste={pasteImages}
              streaming={streaming}
              engine={engine}
              model={model}
              runtime={runtime}
              switchingModel={Boolean(switchingModel)}
              images={images}
              onAddImages={() => void addImages()}
              onRemoveImage={(index) => setImages((current) => current.filter((_, at) => at !== index))}
              onPickModel={() => setPickerOpen(true)}
              onOpenParams={() => setParamsOpen(true)}
              textareaRef={textareaRef}
              onKeyDown={onKeyDown}
              thinkingMode={activePersona?.thinkingMode ?? settings.thinkingMode}
              reasoningEffort={activePersona?.reasoningEffort ?? settings.reasoningEffort}
              videoMode={videoMode}
              videoCapable={videoCapable}
              supportsChat={supportsChat}
              onToggleVideoMode={() => setVideoMode((value) => !value)}
              onExitMediaMode={() => setVideoMode(false)}
              voiceMode={voiceMode}
              voiceCapable={voiceCapable}
              onToggleVoiceMode={() => void toggleVoiceMode()}
              permissionMode={permissionMode}
              onSelectPermissionMode={selectPermissionMode}
              onThinkingChange={(mode, effort) => {
                if (activePersona && activePersona.thinkingMode !== null) {
                  void api
                    .updatePersona(activePersona.id, {
                      name: activePersona.name,
                      tagline: activePersona.tagline,
                      icon: activePersona.icon,
                      systemPrompt: activePersona.systemPrompt,
                      temperature: activePersona.temperature,
                      topP: activePersona.topP,
                      topK: activePersona.topK,
                      minP: activePersona.minP,
                      presencePenalty: activePersona.presencePenalty,
                      repetitionPenalty: activePersona.repetitionPenalty,
                      thinkingMode: mode,
                      reasoningEffort:
                        mode === "on"
                          ? (effort ?? activePersona.reasoningEffort ?? settings.reasoningEffort)
                          : null,
                      identity: activePersona.identity,
                    })
                    .then((list) => {
                      const current = useApp.getState().snapshot;
                      if (current) {
                        useApp.setState({ snapshot: { ...current, personas: list } });
                      }
                    })
                    .catch((error) => toast("error", errorMessage(error)));
                  return;
                }
                void useApp.getState().updateSettings({
                  thinkingMode: mode,
                  ...(effort ? { reasoningEffort: effort } : {}),
                });
              }}
              personas={personas}
              activePersona={activePersona}
              defaultPersonaId={settings.defaultPersonaId}
              onSelectPersona={(personaId) => void handleSelectPersona(personaId)}
              onCreatePersona={() =>
                setPersonaEditor({ open: true, target: null, selectOnCreate: true })
              }
              onEditPersona={(persona) =>
                setPersonaEditor({ open: true, target: persona, selectOnCreate: false })
              }
              onOpenPersonaSettings={() => {
                useApp.getState().setSettingsSection("personas");
                setPage("settings");
              }}
              memoryGlobalEnabled={settings.memoryEnabled}
              memoryActive={effectiveMemory}
              memoryAutoExtract={settings.memoryAutoExtract}
              memoryCaptureMode={settings.memoryCaptureMode}
              memoryCount={enabledMemoryCount}
              canExtractMemory={Boolean(
                activeThreadId &&
                  visibleMessages.length > 0 &&
                  engine &&
                  model &&
                  !streaming,
              )}
              extractingMemory={extractingMemory}
              onToggleChatMemory={() => void toggleChatMemory()}
              onToggleMemoryEnabled={(enabled) =>
                void useApp.getState().updateSettings({ memoryEnabled: enabled })
              }
              onToggleMemoryAutoExtract={(enabled) =>
                void useApp.getState().updateSettings({ memoryAutoExtract: enabled })
              }
              onChangeMemoryCaptureMode={(mode) =>
                void useApp.getState().updateSettings({ memoryCaptureMode: mode })
              }
              onQuickAddMemory={quickAddMemory}
              onExtractMemory={extractThreadMemories}
              onOpenMemoryPage={() => setPage("memory")}
              onOpenMemorySettings={() => {
                useApp.getState().setSettingsSection("memory");
                setPage("settings");
              }}
            />
          </div>
          {isEmpty ? (
            <p className="mt-3 text-center text-[11px] tracking-[0.01em] text-ink3">
              Enter 发送 · Shift+Enter 换行 · ⌘V 粘贴截图
            </p>
          ) : null}
        </div>
      </div>

      <div
        aria-hidden="true"
        className={cx("chat-stage-spacer", isEmpty && "chat-stage-spacer-active")}
      />

      <ModelPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        engines={engines}
        value={model}
        onPick={(pickedEngine, row) => void switchModel(pickedEngine.id, row.id)}
        footerHint="选择模型后会自动启动并加载权重；若当前有其它引擎或模型在运行，会先停止再切换。"
        onGoModels={() => setPage("models")}
      />

      <Modal
        open={Boolean(switchPrompt)}
        onClose={() => setSwitchPrompt(null)}
        title="确认切换"
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSwitchPrompt(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!switchPrompt) return;
                const prompt = switchPrompt;
                setSwitchPrompt(null);
                void doSend(prompt.text, prompt.images);
              }}
            >
              继续发送
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {switchPrompt?.reason} 这一步会短暂中断服务，但不会删除权重。
        </p>
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-well px-2.5 py-2 text-[11px] text-ink2">
          <EngineMark engine={engine?.id ?? ""} accent={engine?.accent} size={20} />
          <span className="truncate">{model}</span>
        </div>
      </Modal>

      <FullPermissionModal
        open={permissionConfirm}
        onCancel={() => setPermissionConfirm(false)}
        onConfirm={() => {
          setPermissionConfirm(false);
          void applyPermissionMode("full");
        }}
      />

      <ParamsModal
        open={paramsOpen}
        onClose={() => setParamsOpen(false)}
        settings={settings}
        activePersona={activePersona}
        onEditPersona={(persona) => {
          setParamsOpen(false);
          setPersonaEditor({ open: true, target: persona, selectOnCreate: false });
        }}
        onSave={(patch) => void useApp.getState().updateSettings(patch)}
      />

      <PersonaEditorModal
        open={personaEditor.open}
        onClose={() =>
          setPersonaEditor({ open: false, target: null, selectOnCreate: false })
        }
        persona={personaEditor.target}
        settings={settings}
        onSaved={(_list, savedId) => {
          if (personaEditor.selectOnCreate && savedId) {
            void handleSelectPersona(savedId);
          }
        }}
      />

      {missionPanelOpen ? (
        <>
          {/* Covers only the chat column: the native browser on the right keeps
              showing the page the AI is reading while this panel is open. */}
          <div
            className="absolute inset-0 z-30 bg-[color-mix(in_oklab,var(--ink)_5%,transparent)] animate-fade-in"
            onClick={() => setMissionPanelOpen(false)}
          />
          <div className="absolute bottom-3 right-3 top-3 z-40 w-[min(420px,calc(100%-24px))] overflow-hidden rounded-[16px] border border-line bg-canvas shadow-[0_22px_60px_-18px_rgba(0,0,0,0.45)] animate-pop-in">
            <MissionPanel onClose={() => setMissionPanelOpen(false)} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function inferPhase(runtime: EngineView["runtime"] | undefined): string | null {
  if (!runtime) return null;
  if (runtime.state === "starting") return "启动引擎";
  if (runtime.state === "loading") return runtime.phase ?? "加载模型";
  return null;
}

function scrollToBottom(ref: RefObject<HTMLDivElement | null>) {
  requestAnimationFrame(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
  });
}

function scrollToBottomNow(ref: RefObject<HTMLDivElement | null>) {
  const element = ref.current;
  if (!element) return;
  element.scrollTop = element.scrollHeight;
}

function JumpToBottom({
  visible,
  onClick,
}: {
  visible: boolean;
  onClick: () => void;
}) {
  const { mounted, state } = usePresence(visible, 150);
  if (!mounted) return null;
  const closing = state === "closing";
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "glass-panel group absolute -top-11 left-1/2 z-20 flex h-[32px] w-[32px] -translate-x-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile",
        closing ? "animate-popover-out pointer-events-none" : "animate-pop-in",
      )}
      aria-label="回到最新"
    >
      <Icon
        name="arrowDown"
        size={14}
        className="transition-transform duration-150 group-hover:translate-y-0.5"
      />
    </button>
  );
}

const welcomeStarters: Array<{
  icon: IconName;
  title: string;
  hint: string;
  prompt: string;
}> = [
  {
    icon: "spark",
    title: "梳理一个复杂概念",
    hint: "用生活类比讲透原理",
    prompt: "帮我用通俗的语言和类比解释一下：",
  },
  {
    icon: "terminal",
    title: "写段高质量代码",
    hint: "附带边界条件与注释",
    prompt: "帮我实现下面这个需求，并考虑好边界情况：\n",
  },
  {
    icon: "book",
    title: "润色或改写这段话",
    hint: "更自然、有重点、不生硬",
    prompt: "请帮我把下面这段文字润色得更自然清晰：\n",
  },
  {
    icon: "overview",
    title: "拆解今天的工作计划",
    hint: "排出优先级和可执行步骤",
    prompt: "我今天要完成这些事，帮我理清优先级和推进步骤：\n",
  },
];

function Welcome({
  model,
  engine,
  onPickModel,
  onPickPrompt,
}: {
  model: string | null;
  engine: EngineView | null;
  onPickModel: () => void;
  onPickPrompt: (text: string) => void;
}) {
  const ready = engine?.runtime.state === "ready";
  return (
    <div className="flex flex-col items-center py-4">
      <div className="stagger-rise mb-4 flex items-center justify-center" style={{ "--stagger": 0 } as CSSProperties}>
        <AppMark size={46} className="animate-float-slow" />
      </div>
      <h2
        className="stagger-rise text-center text-[25px] font-semibold tracking-[-0.028em] text-ink"
        style={{ "--stagger": 1 } as CSSProperties}
      >
        {greeting()}，今天想做点什么？
      </h2>
      <div
        className="stagger-rise mt-2.5 flex items-center justify-center"
        style={{ "--stagger": 2 } as CSSProperties}
      >
        <button
          type="button"
          onClick={onPickModel}
          className="inline-flex h-[30px] items-center gap-2 rounded-full border border-line px-3 text-[12px] text-ink2 transition-colors duration-150 hover:border-line-strong hover:bg-well hover:text-ink tactile"
          title="切换模型"
        >
          {model ? (
            <>
              <FamilyMark id={model} size={15} className="!rounded-[4px]" />
              <span className="max-w-[220px] truncate font-medium text-ink">
                {shortModel(model)}
              </span>
              <span
                className={cx(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  ready ? "breathing-dot bg-good" : "bg-ink3/55",
                )}
              />
            </>
          ) : (
            <>
              {engine ? (
                <EngineMark engine={engine.id} accent={engine.accent} size={15} />
              ) : (
                <Icon name="models" size={12.5} className="text-accent" />
              )}
              <span className="font-medium text-ink">选择一个模型开始 · ⌘K</span>
            </>
          )}
          <Icon name="chevronDown" size={10.5} className="text-ink3" />
        </button>
      </div>

      <div
        className="stagger-rise mt-6 grid w-full grid-cols-2 gap-2 sm:grid-cols-4"
        style={{ "--stagger": 3 } as CSSProperties}
      >
        {welcomeStarters.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onPickPrompt(item.prompt)}
            className="group flex flex-col items-start rounded-[10px] border border-line/80 bg-transparent px-3 py-2.5 text-left transition-colors duration-150 hover:border-line-strong/70 hover:bg-well/70 tactile"
          >
            <span className="mb-1.5 inline-flex items-center gap-1.5 text-ink3 transition-colors group-hover:text-accent">
              <Icon name={item.icon} size={13} />
            </span>
            <span className="text-[12.5px] font-medium leading-snug text-ink">
              {item.title}
            </span>
            <span className="mt-0.5 text-[11px] leading-snug text-ink3">
              {item.hint}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const UserMessage = memo(function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="group flex flex-col items-end py-3 animate-message-in">
      {message.userImagePaths.length ? (
        <div className="mb-2 flex max-w-[80%] flex-wrap justify-end gap-1.5">
          {message.userImagePaths.map((path) => (
            <LocalImage
              key={path}
              path={path}
              className="h-[96px] w-[96px] rounded-[12px] border border-line object-cover shadow-sm"
            />
          ))}
        </div>
      ) : null}
      {message.skill ? (
        <div className="mb-1.5 inline-flex items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2.5 py-[2px] text-[11px] font-medium text-accent">
          <Icon name="spark" size={10.5} />
          /{message.skill}
        </div>
      ) : null}
      {message.content ? (
        <div className="user-bubble min-w-0 max-w-[84%] rounded-[20px] rounded-tr-[6px] px-4 py-2.5">
          <div className="selectable whitespace-pre-wrap [overflow-wrap:anywhere] text-[14.5px] leading-[1.62] text-[var(--user-bubble-ink)]">
            {message.content}
          </div>
        </div>
      ) : null}
      <div className="mt-1 flex h-5 items-center gap-1 pr-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        <span className="mr-1 font-mono text-[10.5px] text-ink3">
          {message.createdAt
            ? new Date(message.createdAt * 1000).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : ""}
        </span>
        <CopyButtonIcon text={message.content} label="复制这条消息" />
      </div>
    </div>
  );
});

const AssistantMessage = memo(function AssistantMessage({
  message,
  turnId,
  engine,
  voiceMode,
  stage,
  activePersonaId,
  activeIdentityName,
  scrollRef,
  stickRef,
}: {
  message: ChatMessage;
  turnId: string;
  engine: EngineView | null;
  /** 语音模式下只留语音与正文：思考和工具调用不上屏。 */
  voiceMode: boolean;
  /** 启动 / 准备阶段（与原生 chatStartupStage 对齐）；有工作步骤后不再显示。 */
  stage: string | null;
  activePersonaId: string | null;
  activeIdentityName: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  stickRef: RefObject<boolean>;
}) {
  const stream = useApp((state) => state.streaming[turnId]);
  // Also mask persisted messages: a round whose wire text slipped past the
  // backend parser (an unclosed `<tool_call>`, an echoed `tool_response`) must
  // not stay visible in history.
  const content = maskToolMarkup(stream ? stream.content : message.content);
  const reasoning = stream?.reasoning || message.reasoning || "";
  const streaming = Boolean(stream);
  /// 正文还没开始：思考仍是活尾巴；正文开始后这段思考就定型了。
  const liveReasoning = streaming && !content;
  const [reasoningOpen, setReasoningOpen] = useState(false);
  /// 工具行与思考行一样默认收起；状态放在消息层，流式结束换成 ToolCalls
  /// 时不至于把用户手动展开的内容又收回去。
  const [toolsOpen, setToolsOpen] = useState(false);
  const wasStreamingRef = useRef(streaming);

  const handleStreamRender = useCallback(() => {
    if (stickRef.current) scrollToBottomNow(scrollRef);
  }, [scrollRef, stickRef]);

  useLayoutEffect(() => {
    const justFinished = wasStreamingRef.current && !streaming;
    wasStreamingRef.current = streaming;
    if (!stickRef.current) return;
    if (
      !justFinished &&
      !streaming &&
      !stream?.reasoning &&
      !(stream?.tools.length ?? 0)
    ) {
      return;
    }
    scrollToBottomNow(scrollRef);
  }, [
    stream?.reasoning,
    stream?.tools.length,
    stream?.speech.length,
    streaming,
    scrollRef,
    stickRef,
  ]);

  /// 语音回复边生成边合成：流式期间逐段出现，原生播放器按顺序连播；
  /// 结束后换成消息上持久化的同一组路径（key 相同，气泡不会重挂载）。
  const speechChunks = stream?.speech?.length
    ? stream.speech
    : message.speechPaths?.length
      ? message.speechPaths.map((path) => ({
          path,
          // One note (the last segment's length) is misleading for a chunked
          // reply; each bubble shows its own clip length instead.
          note: message.speechPaths.length === 1 ? message.speechNote : null,
        }))
      : message.speechPath
        ? [{ path: message.speechPath, note: message.speechNote }]
        : [];

  const tokens = message.completionTokens ?? 0;
  const details = stream
    ? ""
    : [
        shortModel(message.model ?? engine?.runtime.model ?? null),
        message.tokensPerSecond ? `${message.tokensPerSecond.toFixed(1)} tok/s` : null,
        tokens ? `${tokens.toLocaleString()} tokens` : null,
        message.firstTokenSeconds ? `首字 ${message.firstTokenSeconds.toFixed(1)} 秒` : null,
      ]
        .filter(Boolean)
        .join(" · ");
  /// 首字时长就是思考时长（两者共用同一段时间）。流式期间 message
  /// 还没写回，先用首个分片的时间戳补上，收起后的行才有读数。
  const thinkingSeconds =
    message.thinkingSeconds ??
    (stream?.firstTokenAt ? (stream.firstTokenAt - stream.startedAt) / 1000 : null);
  /// 与原生一致：只有在还没有任何工作步骤时，才把启动阶段单独排一行；
  /// 计时统一交给底部唯一的工作中一行。
  const showStage =
    Boolean(stage) && !content && !reasoning && !(stream?.tools.length ?? 0);

  const anchorModel = message.model ?? engine?.runtime.model ?? null;
  return (
    <div className="group py-4 animate-message-in">
      <div className="mb-2 flex items-center gap-2">
        {anchorModel ? (
          <FamilyMark id={anchorModel} size={20} className="!rounded-[6px]" />
        ) : (
          <span className="flex h-[20px] w-[20px] items-center justify-center rounded-[6px] border border-line bg-[var(--surface-grad)] shadow-[var(--shadow-control)]">
            <AppMark size={14} />
          </span>
        )}
        <span className="truncate text-[12px] font-medium text-ink2">
          {anchorModel ? shortModel(anchorModel) : "FlashCat"}
        </span>
        {streaming ? (
          <PulseDot color="var(--accent)" size={5} active className="ml-0.5" />
        ) : null}
      </div>

      {!voiceMode && reasoning ? (
        <ReasoningRow
          text={reasoning}
          live={liveReasoning}
          duration={thinkingSeconds}
          open={reasoningOpen}
          onToggle={() => setReasoningOpen((value) => !value)}
        />
      ) : null}

      {!voiceMode && stream?.tools.length ? (
        <StreamingToolList
          tools={stream.tools}
          open={toolsOpen}
          onToggle={() => setToolsOpen((value) => !value)}
        />
      ) : !voiceMode && message.toolCalls.length ? (
        <ToolCalls
          calls={message.toolCalls}
          results={message.toolResults}
          open={toolsOpen}
          onToggle={() => setToolsOpen((value) => !value)}
        />
      ) : null}

      <MessageMedia
        message={message}
        activePersonaId={activePersonaId}
        activeIdentityName={activeIdentityName}
      />

      {speechChunks.length ? (
        <div className="mb-2 space-y-1.5">
          {speechChunks.map((chunk) => (
            <AudioBubble key={chunk.path} path={chunk.path} note={chunk.note} />
          ))}
        </div>
      ) : null}

      {content ? (
        <MarkdownView
          text={content}
          streaming={streaming}
          onRender={streaming ? handleStreamRender : undefined}
        />
      ) : null}

      {message.error ? (
        <div className="mt-2 rounded-[10px] border border-[color-mix(in_oklab,var(--bad)_28%,transparent)] bg-[color-mix(in_oklab,var(--bad)_7%,transparent)] px-3 py-2 text-[11.5px] leading-5 text-bad">
          {message.error}
        </div>
      ) : null}

      {stream ? (
        <div className="mt-2 space-y-1">
          {showStage ? (
            <div className="truncate text-[11.5px] leading-5 text-ink3">{stage}</div>
          ) : null}
          <WorkingRow startedAt={stream.startedAt} />
        </div>
      ) : (
        <div className="mt-2 flex h-[24px] items-center gap-1.5 text-[11px] text-ink3">
          {content || message.error ? <CopyButtonIcon text={content} label="复制回答" /> : null}
          {content && !message.speechPath && !(message.speechPaths?.length) ? (
            <SpeakButton text={content} />
          ) : null}
          {message.finishReason === "length" ? (
            <Pill tone="warn" className="h-[17px] px-1.5 text-[8.5px]">
              达到输出上限
            </Pill>
          ) : null}
          {message.interrupted ? (
            <span className="text-[9.5px] text-warn">已停止</span>
          ) : null}
          <span className="truncate">{details}</span>
        </div>
      )}
    </div>
  );
});

/// 运行中的唯一状态行：Orbit 图标 + 扫光「工作中」+ 连续计时。
/// 快速回答不闪一下，所以 350ms 后才出现（与原生一致）。
function WorkingRow({ startedAt }: { startedAt: number }) {
  const [visible, setVisible] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 350);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [visible]);

  if (!visible) return null;
  return (
    <div className="flex h-[22px] items-center gap-2 text-ink3">
      <Spinner size={14} />
      <span className="shimmer-label text-[12.5px] font-medium">工作中</span>
      <span className="font-mono text-[10.5px]">
        {duration(Math.max(0, (now - startedAt) / 1000))}
      </span>
    </div>
  );
}

function lastNonEmptyLine(text: string): string {
  let end = text.length;
  while (end > 0) {
    const nl = text.lastIndexOf("\n", end - 1);
    const slice = text.slice(nl + 1, end).trim();
    if (slice.length > 0) return slice.slice(0, 160);
    if (nl < 0) break;
    end = nl;
  }
  return "";
}

function ReasoningRow({
  text,
  live,
  duration: seconds,
  open,
  onToggle,
}: {
  text: string;
  live: boolean;
  duration: number | null;
  open: boolean;
  onToggle: () => void;
}) {
  const tail = useMemo(() => {
    if (open || !live) return "";
    return lastNonEmptyLine(text);
  }, [text, open, live]);
  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-[24px] w-full items-center gap-1.5 text-left transition-colors hover:text-ink"
      >
        <Icon name="spark" size={11.5} className="shrink-0 text-accent" />
        {live && !open ? (
          <span className="shimmer-label shrink-0 text-[12.5px] font-medium">正在思考</span>
        ) : (
          <span className="shrink-0 text-[12.5px] font-medium text-ink2">思考过程</span>
        )}
        {!live && seconds ? (
          <span className="shrink-0 font-mono text-[11px] text-ink3">{seconds.toFixed(1)}s</span>
        ) : null}
        {tail ? (
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink3">{tail}</span>
        ) : (
          <span className="flex-1" />
        )}
        <Icon
          name="chevronRight"
          size={10}
          className={cx(
            "shrink-0 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
            open && "rotate-90",
          )}
        />
      </button>
      <Collapsible open={open}>
        <div className="mt-1.5 max-h-[240px] overflow-y-auto border-l-2 border-line-strong pl-3 pb-1">
          <div className="selectable whitespace-pre-wrap [overflow-wrap:anywhere] text-[12.5px] leading-[1.7] text-ink2">
            {live && text.length > 2400 ? `…${text.slice(-2400)}` : text}
          </div>
        </div>
      </Collapsible>
    </div>
  );
}

function MessageMedia({
  message,
  activePersonaId,
  activeIdentityName,
}: {
  message: ChatMessage;
  activePersonaId: string | null;
  activeIdentityName: string;
}) {
  const toast = useApp((state) => state.toast);
  const [lockingPath, setLockingPath] = useState<string | null>(null);
  const paths = message.imagePaths.length
    ? message.imagePaths
    : message.imagePath
      ? [message.imagePath]
      : [];
  // A recalled sticker is sent with an "表情包" caption; give it a small
  // bubble and keep the "set as portrait" affordance away from it.
  const sticker = (message.imageNote ?? "").startsWith("表情包");
  if (!paths.length && !message.videoPath) return null;
  const open = (path: string) => {
    void api.openPath(path).catch((error) => toast("error", errorMessage(error)));
  };
  const lockPortrait = async (path: string) => {
    setLockingPath(path);
    try {
      const res = await api.setIdentityReference({
        personaId: activePersonaId,
        path,
        seed: message.imageSeed ?? null,
        model: message.imageModel ?? null,
        setPrimary: true,
      });
      const current = useApp.getState().snapshot;
      if (current) {
        if (res.personaId) {
          useApp.setState({
            snapshot: {
              ...current,
              personas: current.personas.map((item) =>
                item.id === res.personaId ? { ...item, identity: res.identity } : item,
              ),
            },
          });
        } else {
          useApp.setState({
            snapshot: {
              ...current,
              settings: { ...current.settings, assistantIdentity: res.identity },
            },
          });
        }
      }
      const seedHint = res.identity.imageSeed ? `（seed ${res.identity.imageSeed}）` : "";
      toast("success", `已设为「${activeIdentityName}」的形象照${seedHint}`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setLockingPath(null);
    }
  };
  return (
    <div className="mb-2">
      {paths.length ? (
        <div
          className={
            paths.length === 1
              ? sticker
                ? "max-w-[180px]"
                : "max-w-[440px]"
              : "flex flex-wrap gap-1.5"
          }
        >
          {paths.map((path, index) => (
            <div
              key={path}
              className="group relative overflow-hidden rounded-[12px] border border-line bg-well"
              style={
                paths.length === 1
                  ? { width: "100%" }
                  : { width: 164, height: 164 }
              }
            >
              <button
                type="button"
                onClick={() => open(path)}
                className="block h-full w-full"
              >
                <LocalImage
                  path={path}
                  className={
                    paths.length === 1
                      ? sticker
                        ? "max-h-[180px] w-full object-contain"
                        : "max-h-[440px] w-full object-contain"
                      : "h-full w-full object-cover"
                  }
                />
              </button>
              {paths.length > 1 ? (
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-black/45 px-1.5 py-px font-mono text-[9px] text-white">
                  {index + 1}
                </span>
              ) : null}
              {!sticker ? (
                <button
                  type="button"
                  disabled={lockingPath === path}
                  onClick={(event) => {
                    event.stopPropagation();
                    void lockPortrait(path);
                  }}
                  title={`将这张照片与 seed 设为「${activeIdentityName}」的形象照证据`}
                  className="absolute bottom-2 right-2 inline-flex h-[24px] items-center gap-1 rounded-full bg-black/60 px-2.5 text-[10.5px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 hover:bg-black/80 group-hover:opacity-100 disabled:opacity-60"
                >
                  <Icon name="persona" size={11} />
                  <span>{lockingPath === path ? "保存中…" : "设为形象照"}</span>
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {message.videoPath ? (
        <div className="overflow-hidden rounded-[12px] border border-line bg-black">
          <video
            controls
            preload="metadata"
            src={convertFileSrc(message.videoPath)}
            className="max-h-[460px] w-full"
          />
          <div className="flex items-center gap-2 bg-surface px-3 py-1.5">
            <Icon name="film" size={11} className="text-ink3" />
            <span className="truncate font-mono text-[9.5px] text-ink3">
              {message.videoPath.split("/").pop()}
            </span>
            <button
              type="button"
              onClick={() => open(message.videoPath!)}
              className="ml-auto shrink-0 text-[9.5px] text-accent hover:underline"
            >
              用默认应用打开
            </button>
          </div>
        </div>
      ) : null}
      {message.imageNote || message.videoNote ? (
        <div className="mt-1 font-mono text-[10px] text-ink3">
          {message.imageNote ?? message.videoNote}
        </div>
      ) : null}
    </div>
  );
}

/// A WeChat-style voice message: one compact bubble whose width follows the
/// clip length, a speaker with live sound bars while it plays, and the duration
/// inside the bubble. Playback itself is native (see `audio.rs`), so the bubble
/// only mirrors `speech://state` and never has to fight the webview autoplay
/// policy.
function AudioBubble({ path, note }: { path: string; note?: string | null }) {
  const toast = useApp((state) => state.toast);
  const playback = useApp((state) => state.speechPlayback);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const playing = Boolean(playback?.playing && playback.path === path);

  const toggle = async () => {
    if (failed || busy) return;
    setBusy(true);
    try {
      if (playing) {
        await api.stopSpeech();
      } else {
        await api.playSpeech(path);
      }
    } catch (error) {
      setFailed(true);
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const seconds = duration > 0 ? Math.max(1, Math.round(duration)) : 0;
  // WeChat stretches the bubble with the clip; cap it so a long answer does not
  // become a full-width bar.
  const width = Math.min(280, Math.max(132, 112 + seconds * 4));

  return (
    <div className="flex items-end gap-2">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy || failed}
        title={note ?? "语音消息"}
        aria-label={
          failed ? "语音无法播放" : playing ? "停止播放语音" : "播放语音"
        }
        aria-pressed={playing}
        className={cx(
          "flex h-[38px] items-center gap-2 rounded-[11px] border px-3 text-left transition-[width,background-color,border-color,color] duration-200 ease-[var(--ease-spring-out)] tactile",
          playing
            ? "border-accent-line bg-accent-soft text-accent"
            : "border-line bg-[var(--surface-grad)] text-ink2 hover:border-accent-line/60 hover:text-ink",
          failed && "opacity-55",
        )}
        style={{ width }}
      >
        <Icon name="speaker" size={15} className="shrink-0" />
        <span className="flex h-[14px] items-center gap-[2.5px]">
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              className={cx(
                "w-[2px] rounded-full bg-current",
                playing && "voice-bar-live",
              )}
              style={{
                height: 12,
                transform: playing ? undefined : `scaleY(${[0.35, 0.7, 0.5][index]})`,
                animationDelay: `${index * 130}ms`,
              }}
            />
          ))}
        </span>
        <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums">
          {failed ? "无法播放" : seconds ? `${seconds}″` : "…"}
        </span>
      </button>
      <audio
        ref={audioRef}
        src={convertFileSrc(path)}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value)) setDuration(value);
        }}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function StreamingToolList({
  tools,
  open,
  onToggle,
}: {
  tools: StreamState["tools"];
  open: boolean;
  onToggle: () => void;
}) {
  const active = tools.find((tool) => tool.status === "running");
  const latest = active ?? tools[tools.length - 1];
  const tail = latest ? toolDisplayName(latest.name) : "";
  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-[24px] w-full items-center gap-1.5 text-left transition-colors hover:text-ink"
      >
        <Icon name="tool" size={11.5} className="shrink-0 text-ink3" />
        {active ? (
          <span className="shimmer-label shrink-0 text-[12.5px] font-medium">正在调用</span>
        ) : (
          <span className="shrink-0 text-[12.5px] font-medium text-ink2">工具调用</span>
        )}
        <span className="shrink-0 font-mono text-[11px] text-ink3">{tools.length} 项</span>
        {tail ? (
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink3">{tail}</span>
        ) : (
          <span className="flex-1" />
        )}
        <Icon
          name="chevronRight"
          size={10}
          className={cx(
            "shrink-0 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
            open && "rotate-90",
          )}
        />
      </button>
      <Collapsible open={open}>
        <div className="mt-1.5 space-y-2 border-l-2 border-line pl-3">
          {tools.map((tool) => (
            <div key={tool.callId} className="py-0.5 animate-fade-in">
              <div className="flex items-center gap-2">
                {tool.status === "running" ? (
                  <Spinner size={11} />
                ) : (
                  <span className="inline-flex animate-pop-in">
                    <Icon name="check" size={11} className="text-good" />
                  </span>
                )}
                <span title={tool.name}>
                  <Tag>{toolDisplayName(tool.name)}</Tag>
                </span>
                <span className="truncate font-mono text-[11px] text-ink3">
                  {tool.arguments}
                </span>
              </div>
              {tool.result ? (
                <pre className="selectable mt-1.5 max-h-[120px] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[11px] leading-[1.55] text-ink3">
                  {tool.result.slice(0, 1200)}
                </pre>
              ) : null}
            </div>
          ))}
        </div>
      </Collapsible>
    </div>
  );
}

function ToolCalls({
  calls,
  results = [],
  open,
  onToggle,
}: {
  calls: ChatMessage["toolCalls"];
  results?: ChatMessage["toolResults"];
  open: boolean;
  onToggle: () => void;
}) {
  if (!calls.length) return null;
  const summary = [...new Set(calls.map((call) => toolDisplayName(call.name || "tool")))].join(
    " · ",
  );
  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-[24px] w-full items-center gap-1.5 text-left transition-colors hover:text-ink"
      >
        <Icon name="tool" size={11.5} className="shrink-0 text-ink3" />
        <span className="shrink-0 text-[12.5px] font-medium text-ink2">工具调用</span>
        <span className="shrink-0 font-mono text-[11px] text-ink3">{calls.length} 项</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink3">{summary}</span>
        <Icon
          name="chevronRight"
          size={10}
          className={cx(
            "shrink-0 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
            open && "rotate-90",
          )}
        />
      </button>
      <Collapsible open={open}>
        <div className="mt-1.5 space-y-2.5 border-l-2 border-line pl-3">
          {calls.map((call) => (
            <div key={call.id || call.name} className="py-0.5">
              <div className="flex items-center gap-2">
                <span title={call.name || "tool"}>
                  <Tag>{toolDisplayName(call.name || "tool")}</Tag>
                </span>
                <span className="truncate font-mono text-[11px] text-ink3">{call.id}</span>
              </div>
              <pre className="selectable mt-1.5 max-h-[120px] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[11px] leading-[1.55] text-ink2">
                {call.arguments || "{}"}
              </pre>
              {results.find((result) => result.callId === call.id) ? (
                <pre className="selectable mt-1.5 max-h-[160px] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[7px] bg-well px-2.5 py-2 font-mono text-[11px] leading-[1.55] text-ink3">
                  {results.find((result) => result.callId === call.id)?.content}
                </pre>
              ) : null}
            </div>
          ))}
        </div>
      </Collapsible>
    </div>
  );
}

function CopyButtonIcon({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        }
      }}
      className={cx(
        "flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-ink3 transition-colors hover:bg-well hover:text-ink tactile",
        copied && "text-good",
      )}
    >
      {copied ? (
        <span key="check" className="inline-flex animate-pop-in">
          <Icon name="check" size={11} />
        </span>
      ) : (
        <Icon name="copy" size={11} />
      )}
    </button>
  );
}

/// Fallback for replies that were written before a speech model existed, or
/// when the model chose not to call `generate_speech`. The first click
/// synthesizes through the same helper; later clicks start or stop native
/// playback.
function SpeakButton({ text }: { text: string }) {
  const toast = useApp((state) => state.toast);
  const playback = useApp((state) => state.speechPlayback);
  const [busy, setBusy] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const playing = Boolean(path && playback?.playing && playback.path === path);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (playing) {
        await api.stopSpeech();
      } else if (path) {
        await api.playSpeech(path);
      } else {
        const next = await api.synthesizeSpeech({ text });
        setPath(next);
        await api.playSpeech(next);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      title={playing ? "停止朗读" : "用语音朗读这条回复"}
      aria-label={playing ? "停止朗读这条回复" : "用语音朗读这条回复"}
      aria-pressed={playing}
      onClick={() => void toggle()}
      disabled={busy}
      className={cx(
        "flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-ink3 transition-colors hover:bg-well hover:text-ink tactile disabled:opacity-50",
        playing && "text-accent",
      )}
    >
      {busy ? <Spinner size={11} /> : <Icon name="speaker" size={11} />}
    </button>
  );
}

function SlashMenu({
  skills,
  index,
  onPick,
}: {
  skills: SkillView[];
  index: number;
  onPick: (skill: SkillView) => void;
}) {
  return (
    <div
      role="listbox"
      className="glass-panel absolute bottom-[calc(100%+10px)] left-0 right-0 z-30 overflow-hidden rounded-[16px] p-1.5 animate-pop-in"
    >
      <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1 text-[10.5px] font-medium tracking-[0.04em] text-ink3">
        <Icon name="spark" size={11} className="text-accent" />
        技能 · ↑↓ 选择，Enter 确认
      </div>
      {skills.map((skill, row) => {
        const active = row === index;
        return (
          <button
            key={`${skill.scope}:${skill.id}`}
            type="button"
            role="option"
            aria-selected={active}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(skill);
            }}
            className={cx(
              "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors",
              active ? "bg-accent-soft" : "hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]",
            )}
          >
            <span
              className={cx(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]",
                active ? "bg-surface/80 text-accent" : "bg-well text-ink3",
              )}
            >
              <Icon name="book" size={13} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-medium text-ink">/{skill.id}</span>
              <span className="block truncate text-[11px] text-ink3">{skill.description}</span>
            </span>
            <Tag>{skill.workspaceId ? "项目" : "全局"}</Tag>
            {active ? (
              <kbd className="rounded-[5px] border border-accent-line/60 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] text-accent">
                ↵
              </kbd>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function Composer({
  value,
  onChange,
  onSend,
  onStop,
  onPaste,
  streaming,
  engine,
  model,
  runtime,
  switchingModel,
  images,
  onAddImages,
  onRemoveImage,
  onPickModel,
  onOpenParams,
  textareaRef,
  onKeyDown,
  thinkingMode,
  reasoningEffort,
  videoMode,
  videoCapable,
  supportsChat,
  onToggleVideoMode,
  onExitMediaMode,
  voiceMode,
  voiceCapable,
  onToggleVoiceMode,
  permissionMode,
  onSelectPermissionMode,
  onThinkingChange,
  personas,
  activePersona,
  defaultPersonaId,
  onSelectPersona,
  onCreatePersona,
  onEditPersona,
  onOpenPersonaSettings,
  memoryGlobalEnabled,
  memoryActive,
  memoryAutoExtract,
  memoryCaptureMode,
  memoryCount,
  canExtractMemory,
  extractingMemory,
  onToggleChatMemory,
  onToggleMemoryEnabled,
  onToggleMemoryAutoExtract,
  onChangeMemoryCaptureMode,
  onQuickAddMemory,
  onExtractMemory,
  onOpenMemoryPage,
  onOpenMemorySettings,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  streaming: boolean;
  engine: EngineView | null;
  model: string | null;
  runtime: EngineView["runtime"] | undefined;
  switchingModel: boolean;
  images: string[];
  onAddImages: () => void;
  onRemoveImage: (index: number) => void;
  onPickModel: () => void;
  onOpenParams: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  thinkingMode: Settings["thinkingMode"];
  reasoningEffort: Settings["reasoningEffort"];
  videoMode: boolean;
  videoCapable: boolean;
  supportsChat: boolean;
  onToggleVideoMode: () => void;
  onExitMediaMode: () => void;
  voiceMode: boolean;
  voiceCapable: boolean;
  onToggleVoiceMode: () => void;
  permissionMode: PermissionMode;
  onSelectPermissionMode: (mode: PermissionMode) => void;
  onThinkingChange: (mode: Settings["thinkingMode"], effort?: Settings["reasoningEffort"]) => void;
  personas: Persona[];
  activePersona: Persona | null;
  defaultPersonaId: string | null;
  onSelectPersona: (personaId: string | null) => void;
  onCreatePersona: () => void;
  onEditPersona: (persona: Persona) => void;
  onOpenPersonaSettings: () => void;
  memoryGlobalEnabled: boolean;
  memoryActive: boolean;
  memoryAutoExtract: boolean;
  memoryCaptureMode: Settings["memoryCaptureMode"];
  memoryCount: number;
  canExtractMemory: boolean;
  extractingMemory: boolean;
  onToggleChatMemory: () => void;
  onToggleMemoryEnabled: (enabled: boolean) => void;
  onToggleMemoryAutoExtract: (enabled: boolean) => void;
  onChangeMemoryCaptureMode: (mode: Settings["memoryCaptureMode"]) => void;
  onQuickAddMemory: (content: string) => Promise<boolean>;
  onExtractMemory: () => Promise<void>;
  onOpenMemoryPage: () => void;
  onOpenMemorySettings: () => void;
}) {
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [personaOpen, setPersonaOpen] = useState(false);
  const assistantIdentity = useApp((state) => state.snapshot?.settings.assistantIdentity);
  const [quickNote, setQuickNote] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const closeMemory = useCallback(() => setMemoryOpen(false), []);
  const closePersona = useCallback(() => setPersonaOpen(false), []);
  const memoryRef = useClickOutside<HTMLDivElement>(closeMemory);
  const personaRef = useClickOutside<HTMLDivElement>(closePersona);
  const canSend = value.trim().length > 0 || images.length > 0;
  const startingEngine =
    !streaming &&
    (switchingModel ||
      (runtime && (runtime.state === "starting" || runtime.state === "loading")));
  // Full permission keeps a line above the composer while the conversation is
  // idle: it is the only mode where a delete no longer stops to ask.
  const showBanner =
    !streaming &&
    (videoMode || voiceMode || permissionMode === "full" || startingEngine);
  // Measured on the bottom row below: the permission label yields first when
  // the row gets too narrow, ahead of the model and thinking tray.
  const rowRef = useRef<HTMLDivElement>(null);
  const compactPermission = useCompactPermission(rowRef);

  return (
    <div
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input, textarea, [role='slider'], [role='dialog']")) return;
        textareaRef.current?.focus();
      }}
      className="composer-shell overflow-visible rounded-[20px]"
    >
      <Collapsible open={Boolean(showBanner)}>
        <div className="flex items-center gap-2 rounded-t-[20px] border-b border-line/60 bg-[color-mix(in_oklab,var(--ink)_2.8%,transparent)] px-4 py-1.5 text-[11.5px] text-ink2 dark:bg-white/[0.03]">
          {videoMode ? (
            <>
              <Icon name="film" size={12.5} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate">
                视频生成 · 768×512 · 49 帧 · 20 步
              </span>
              {supportsChat ? (
                <button
                  type="button"
                  onClick={onExitMediaMode}
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-ink3 transition-colors hover:bg-well hover:text-ink"
                >
                  退出
                </button>
              ) : null}
            </>
          ) : voiceMode ? (
            <>
              <Icon name="speaker" size={12.5} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate">
                语音回复 · 每条回答都会发语音，动作/旁白自动跳过
              </span>
              <button
                type="button"
                onClick={onToggleVoiceMode}
                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-ink3 transition-colors hover:bg-well hover:text-ink"
              >
                关闭
              </button>
            </>
          ) : permissionMode === "full" ? (
            <>
              <Icon name="warning" size={12.5} className="shrink-0 text-warn" />
              <span className="min-w-0 flex-1 truncate text-ink">
                完全权限 · 写入和删除都直接执行，不再询问
              </span>
              <button
                type="button"
                onClick={() => onSelectPermissionMode("default")}
                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-ink3 transition-colors hover:bg-well hover:text-ink"
              >
                恢复默认
              </button>
            </>
          ) : startingEngine ? (
            <>
              <Spinner size={11.5} />
              <span className="min-w-0 flex-1 truncate text-ink3">
                {engine?.name}{" "}
                {runtime?.phase ??
                  (switchingModel
                    ? "正在切换模型…"
                    : stateLabel(runtime?.state ?? "starting"))}
              </span>
            </>
          ) : null}
        </div>
      </Collapsible>

      <div className="px-3.5 pb-1.5 pt-3">
        {images.length ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-line/50 pb-2">
            {images.map((path, index) => (
              <div key={path} className="group relative animate-pop-in">
                <LocalImage
                  path={path}
                  className="h-[52px] w-[52px] rounded-[10px] border border-line/80 object-cover shadow-xs transition-transform duration-150 group-hover:scale-[1.02]"
                />
                <button
                  type="button"
                  onClick={() => onRemoveImage(index)}
                  className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line bg-surface text-ink3 shadow-sm transition-colors hover:border-line-strong hover:text-bad tactile"
                  aria-label="移除图片"
                >
                  <Icon name="close" size={9.5} />
                </button>
              </div>
            ))}
            <span className="ml-auto self-end font-mono text-[10.5px] text-ink3">
              {images.length}/{MAX_ATTACHMENTS}
            </span>
          </div>
        ) : null}

        <TypedTextarea
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={
            videoMode
              ? "描述想生成的视频…"
              : voiceMode
                ? "想让她用语音回答什么？"
                : ""
          }
          textareaRef={textareaRef}
        />
      </div>

      <div ref={rowRef} className="flex items-center gap-2 px-2 pb-2 pt-0.5">
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={onAddImages}
            disabled={images.length >= MAX_ATTACHMENTS}
            title={images.length >= MAX_ATTACHMENTS ? `最多附 ${MAX_ATTACHMENTS} 张图片` : "添加图片"}
            className="flex h-[30px] w-[30px] items-center justify-center rounded-full text-ink2 transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink disabled:pointer-events-none disabled:opacity-35 tactile"
          >
            <Icon name="plus" size={15} strokeWidth={1.8} />
          </button>
          {videoCapable ? (
            <button
              type="button"
              onClick={onToggleVideoMode}
              title={videoMode ? "切换到对话模式" : "切换到视频模式（只生成下一段）"}
              className={cx(
                "inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 tactile",
                videoMode
                  ? "border-accent-line/60 bg-accent-soft text-accent"
                  : "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
              )}
            >
              <Icon name="film" size={12.5} />
              视频
            </button>
          ) : null}
          {voiceCapable && !videoMode ? (
            <button
              type="button"
              onClick={onToggleVoiceMode}
              title={
                voiceMode
                  ? "本对话语音回复已开启，点击关闭"
                  : "语音回复：本对话每条回答都用语音发给你，动作/旁白会自动跳过"
              }
              className={cx(
                "inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 tactile",
                voiceMode
                  ? "border-accent-line/60 bg-accent-soft text-accent"
                  : "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
              )}
            >
              <Icon name="speaker" size={12.5} />
              语音
            </button>
          ) : null}
          <div className="relative" ref={memoryRef}>
            {memoryGlobalEnabled ? (
              <div
                className={cx(
                  "inline-flex h-[28px] items-center rounded-full border transition-colors duration-150",
                  memoryActive
                    ? "border-accent-line/55 bg-accent-soft/85 text-accent"
                    : "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
                )}
              >
                <button
                  type="button"
                  onClick={onToggleChatMemory}
                  title={
                    memoryActive
                      ? `本对话记忆已开启（${memoryCount} 条），点击暂停本次记忆`
                      : "本对话记忆已暂停，点击重新开启"
                  }
                  className="inline-flex h-full items-center gap-1.5 rounded-l-full pl-2.5 pr-1.5 text-[12px] font-medium tactile"
                >
                  <Icon name="brain" size={12.5} />
                  <span>记忆</span>
                  {memoryActive && memoryCount > 0 ? (
                    <span className="num text-[10.5px] opacity-80">{memoryCount}</span>
                  ) : null}
                </button>
                <span
                  aria-hidden="true"
                  className={cx(
                    "h-3 w-px",
                    memoryActive ? "bg-accent-line/50" : "bg-line",
                  )}
                />
                <button
                  type="button"
                  onClick={() => setMemoryOpen((open) => !open)}
                  aria-label="记忆选项"
                  aria-expanded={memoryOpen}
                  title="记忆选项"
                  className="inline-flex h-full items-center justify-center rounded-r-full pl-1 pr-2 opacity-75 transition-opacity hover:opacity-100 tactile"
                >
                  <Icon
                    name="chevronDown"
                    size={10}
                    className={cx(
                      "transition-transform duration-150",
                      memoryOpen && "rotate-180",
                    )}
                  />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setMemoryOpen((open) => !open)}
                title="全局记忆已在设置中关闭"
                className="inline-flex h-[28px] items-center gap-1.5 rounded-full border border-transparent px-2.5 text-[12px] font-medium text-ink3/80 transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2 tactile"
              >
                <Icon name="brain" size={12.5} className="opacity-70" />
                <span>记忆</span>
              </button>
            )}

            <Popover
              open={memoryOpen}
              direction="up"
              className="absolute bottom-[calc(100%+10px)] left-0 z-30 w-[290px] p-2.5"
            >
              {memoryGlobalEnabled ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div>
                      <div className="text-[12.5px] font-medium text-ink">本对话使用记忆</div>
                      <div className="text-[10.5px] text-ink3">
                        默认开启，跨对话记住你的喜好与点滴
                      </div>
                    </div>
                    <Switch
                      checked={memoryActive}
                      onChange={() => onToggleChatMemory()}
                      label="本对话使用记忆"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[12px] text-ink2">对话后自动记住</span>
                    <Switch
                      checked={memoryAutoExtract}
                      disabled={!memoryActive}
                      onChange={onToggleMemoryAutoExtract}
                      label="对话后自动记住"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[12px] text-ink2">记录方式</span>
                    <Segmented
                      size="sm"
                      value={memoryCaptureMode}
                      onChange={onChangeMemoryCaptureMode}
                      options={[
                        { value: "rich", label: "点点滴滴" },
                        { value: "key", label: "仅关键" },
                      ]}
                    />
                  </div>

                  <div className="h-px bg-line" />

                  <form
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (!quickNote.trim() || quickSaving) return;
                      setQuickSaving(true);
                      const ok = await onQuickAddMemory(quickNote);
                      setQuickSaving(false);
                      if (ok) {
                        setQuickNote("");
                      }
                    }}
                  >
                    <Input
                      value={quickNote}
                      disabled={quickSaving}
                      placeholder="快速记下一条…（Enter 保存）"
                      onChange={(event) => setQuickNote(event.target.value)}
                      className="h-[30px] text-[12px]"
                    />
                  </form>

                  {canExtractMemory ? (
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="spark"
                      loading={extractingMemory}
                      className="w-full"
                      onClick={() => void onExtractMemory()}
                    >
                      从当前对话提取记忆
                    </Button>
                  ) : null}

                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMemoryOpen(false);
                        onOpenMemoryPage();
                      }}
                      className="flex h-[28px] flex-1 items-center justify-between rounded-[7px] px-2 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft"
                    >
                      <span>查看全部记忆（{memoryCount}）</span>
                      <Icon name="chevronRight" size={11} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMemoryOpen(false);
                        onOpenMemorySettings();
                      }}
                      title="打开记忆设置"
                      className="flex h-[28px] items-center rounded-[7px] px-2 text-[11.5px] text-ink3 transition-colors hover:bg-well hover:text-ink"
                    >
                      设置
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 p-0.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div>
                      <div className="text-[12.5px] font-medium text-ink">全局记忆已关闭</div>
                      <div className="text-[10.5px] text-ink3">
                        开启后，对话左下角的记忆按钮将默认启用
                      </div>
                    </div>
                    <Switch
                      checked={false}
                      onChange={() => onToggleMemoryEnabled(true)}
                      label="开启全局记忆"
                    />
                  </div>

                  <Button
                    size="xs"
                    variant="secondary"
                    icon="settings"
                    className="w-full"
                    onClick={() => {
                      setMemoryOpen(false);
                      onOpenMemorySettings();
                    }}
                  >
                    打开记忆设置
                  </Button>
                </div>
              )}
            </Popover>
          </div>

          <div className="relative" ref={personaRef}>
            <button
              type="button"
              onClick={() => setPersonaOpen((open) => !open)}
              aria-label="切换人格预设"
              aria-expanded={personaOpen}
              title={
                activePersona
                  ? `当前人格：${activePersona.name}${activePersona.tagline ? ` · ${activePersona.tagline}` : ""}`
                  : "选择人格预设（当前为默认助手）"
              }
              className={cx(
                "inline-flex h-[28px] max-w-[136px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 tactile",
                activePersona
                  ? "border-accent-line/55 bg-accent-soft/85 text-accent"
                  : "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
              )}
            >
              {activePersona?.identity?.referenceImages?.[0] ? (
                <LocalImage
                  path={activePersona.identity.referenceImages[0]}
                  className="h-3.5 w-3.5 shrink-0 rounded-full object-cover"
                />
              ) : (
                <Icon
                  name={activePersona ? resolvePersonaIcon(activePersona.icon) : "persona"}
                  size={12.5}
                  className="shrink-0"
                />
              )}
              <span className="truncate">{activePersona ? activePersona.name : "人格"}</span>
              <Icon
                name="chevronDown"
                size={10}
                className={cx(
                  "shrink-0 opacity-75 transition-transform duration-150",
                  personaOpen && "rotate-180",
                )}
              />
            </button>

            <Popover
              open={personaOpen}
              direction="up"
              className="absolute bottom-[calc(100%+10px)] left-0 z-30 w-[304px] p-2"
            >
              <div className="max-h-[320px] space-y-0.5 overflow-y-auto pr-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectPersona(null);
                    setPersonaOpen(false);
                  }}
                  className={cx(
                    "flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors",
                    !activePersona
                      ? "bg-accent-soft/75 text-ink"
                      : "hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]",
                  )}
                >
                  <span
                    className={cx(
                      "flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[8px]",
                      !activePersona ? "bg-surface text-accent" : "bg-well text-ink3",
                    )}
                  >
                    {assistantIdentity?.referenceImages?.[0] ? (
                      <LocalImage
                        path={assistantIdentity.referenceImages[0]}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Icon name="persona" size={13.5} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                      <span>默认助手</span>
                      {defaultPersonaId === null ? (
                        <Tag className="text-[10px]">默认</Tag>
                      ) : null}
                    </span>
                    <span className="block truncate text-[11px] text-ink3">
                      不使用人格预设，沿用全局对话参数
                    </span>
                  </span>
                  {!activePersona ? (
                    <Icon name="check" size={13} className="shrink-0 text-accent" />
                  ) : null}
                </button>

                {personas.map((item) => {
                  const selected = activePersona?.id === item.id;
                  const isDefault = defaultPersonaId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={cx(
                        "group/item flex items-center gap-1.5 rounded-[9px] pr-1 transition-colors",
                        selected
                          ? "bg-accent-soft/75"
                          : "hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPersona(item.id);
                          setPersonaOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
                      >
                        <span
                          className={cx(
                            "flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[8px]",
                            selected ? "bg-surface text-accent" : "bg-well text-ink3",
                          )}
                        >
                          {item.identity?.referenceImages?.[0] ? (
                            <LocalImage
                              path={item.identity.referenceImages[0]}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Icon name={resolvePersonaIcon(item.icon)} size={13.5} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                            <span className="truncate">{item.name}</span>
                            {isDefault ? <Tag className="text-[10px]">默认</Tag> : null}
                            {item.thinkingMode === "off" ? (
                              <Tag className="text-[10px]">思考关</Tag>
                            ) : null}
                          </span>
                          <span className="block truncate text-[11px] text-ink3">
                            {item.tagline || "自定义人格预设"}
                          </span>
                        </span>
                        {selected ? (
                          <Icon name="check" size={13} className="shrink-0 text-accent" />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setPersonaOpen(false);
                          onEditPersona(item);
                        }}
                        title={`编辑「${item.name}」`}
                        aria-label={`编辑 ${item.name}`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-ink3 opacity-0 transition-[opacity,background-color,color] hover:bg-surface hover:text-ink group-hover/item:opacity-100"
                      >
                        <Icon name="sliders" size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-1 border-t border-line pt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPersonaOpen(false);
                    onCreatePersona();
                  }}
                  className="flex h-[28px] flex-1 items-center gap-1.5 rounded-[7px] px-2 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft"
                >
                  <Icon name="plus" size={12} />
                  <span>新建人格</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPersonaOpen(false);
                    onOpenPersonaSettings();
                  }}
                  className="flex h-[28px] items-center rounded-[7px] px-2 text-[11.5px] text-ink3 transition-colors hover:bg-well hover:text-ink"
                >
                  管理预设
                </button>
              </div>
            </Popover>
          </div>

          <PermissionPicker
            mode={permissionMode}
            onChange={onSelectPermissionMode}
            compact={compactPermission}
          />
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <div className="composer-tray flex h-[30px] min-w-0 items-center rounded-full p-[2px]">
            <button
              type="button"
              onClick={onPickModel}
              className="composer-tray-btn flex h-[26px] min-w-0 max-w-[210px] items-center gap-1.5 rounded-full px-2 text-[12px] text-ink2 transition-[background-color,color,box-shadow] duration-150 hover:text-ink tactile"
              title={model ?? "选择模型"}
            >
              {engine ? (
                <EngineMark engine={engine.id} accent={engine.accent} size={15} />
              ) : (
                <Icon name="models" size={12.5} />
              )}
              <span className="truncate font-medium text-ink">{shortModel(model)}</span>
              <Icon name="chevronDown" size={10} className="shrink-0 text-ink3" />
            </button>

            <span aria-hidden="true" className="mx-0.5 h-3 w-px shrink-0 bg-line-strong/55" />

            <ThinkingSlider
              mode={thinkingMode}
              effort={reasoningEffort}
              onChange={onThinkingChange}
              onOpenParams={onOpenParams}
            />
          </div>

          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              className="relative flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--bad)_14%,transparent)] text-bad transition-colors hover:bg-[color-mix(in_oklab,var(--bad)_22%,transparent)] tactile"
              aria-label="停止生成"
            >
              <PulseDot color="var(--bad)" size={30} className="pointer-events-none absolute inset-0 opacity-20" />
              <Icon name="stop" size={11} className="relative" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              className={cx(
                "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform,box-shadow,filter] duration-180 ease-[var(--ease-spring)]",
                canSend
                  ? "btn-primary-tactile text-on-accent hover:scale-[1.05] hover:brightness-105 active:scale-95"
                  : "bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] text-ink3/55 dark:bg-white/[0.07] dark:text-ink3/50",
              )}
              aria-label="发送"
            >
              <Icon name="arrowUp" size={14.5} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ParamsModal({
  open,
  onClose,
  settings,
  activePersona,
  onEditPersona,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  activePersona: Persona | null;
  onEditPersona: (persona: Persona) => void;
  onSave: (patch: Partial<Settings>) => void;
}) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);
  const save = () => {
    onSave({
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
    });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="生成参数"
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" onClick={save}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {activePersona ? (
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-accent-line/60 bg-accent-soft/65 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-accent">
                <Icon name={resolvePersonaIcon(activePersona.icon)} size={13} />
                <span className="truncate">当前使用人格：{activePersona.name}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-ink2">
                当前会话将优先应用该人格的系统提示与已配置的覆盖参数
              </div>
            </div>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => onEditPersona(activePersona)}
            >
              编辑人格
            </Button>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              温度 <span className="font-mono text-[11px] text-ink3">{draft.temperature.toFixed(2)}</span>
            </span>
            <Slider
              min={0}
              max={2}
              step={0.05}
              value={draft.temperature}
              label="温度"
              onChange={(temperature) => setDraft({ ...draft, temperature })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Top P <span className="font-mono text-[11px] text-ink3">{draft.topP.toFixed(2)}</span>
            </span>
            <Slider
              min={0.01}
              max={1}
              step={0.01}
              value={draft.topP}
              label="Top P"
              onChange={(topP) => setDraft({ ...draft, topP })}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Top K
              <span className="font-mono text-[11px] text-ink3">
                {draft.topK === 0 ? "不限制" : draft.topK}
              </span>
            </span>
            <Slider
              min={0}
              max={100}
              step={1}
              value={draft.topK}
              label="Top K"
              onChange={(topK) => setDraft({ ...draft, topK })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              Min P <span className="font-mono text-[11px] text-ink3">{draft.minP.toFixed(2)}</span>
            </span>
            <Slider
              min={0}
              max={1}
              step={0.01}
              value={draft.minP}
              label="Min P"
              onChange={(minP) => setDraft({ ...draft, minP })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              存在惩罚{" "}
              <span className="font-mono text-[11px] text-ink3">{draft.presencePenalty.toFixed(2)}</span>
            </span>
            <Slider
              min={-2}
              max={2}
              step={0.05}
              value={draft.presencePenalty}
              label="存在惩罚"
              onChange={(presencePenalty) => setDraft({ ...draft, presencePenalty })}
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink2">
              重复惩罚{" "}
              <span className="font-mono text-[11px] text-ink3">{draft.repetitionPenalty.toFixed(2)}</span>
            </span>
            <Slider
              min={0.5}
              max={2}
              step={0.01}
              value={draft.repetitionPenalty}
              label="重复惩罚"
              onChange={(repetitionPenalty) => setDraft({ ...draft, repetitionPenalty })}
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-ink2">
            最大输出
            <span className="text-[11px] font-normal text-ink3">留空 = 模型自身上限</span>
          </span>
          <Input
            type="number"
            min={0}
            value={draft.maxTokens || ""}
            placeholder="不限制"
            onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) || 0 })}
          />
        </label>

        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-ink2">思考模式</span>
          <Segmented
            value={draft.thinkingMode}
            onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
            options={[
              { value: "off", label: "关闭" },
              { value: "on", label: "开启" },
            ]}
          />
          {draft.thinkingMode === "on" ? (
            <div className="mt-2.5">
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

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-ink2">系统提示</span>
          <Textarea
            rows={3}
            value={draft.systemPrompt}
            placeholder="留空则不发送 system 消息"
            onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
          />
        </label>
      </div>
    </Modal>
  );
}

function toolDisplayName(name: string): string {
  switch (name) {
    case "memory.save":
      return "记住点滴";
    case "memory.update":
      return "更新记忆";
    case "memory.delete":
      return "忘记记忆";
    case "memory.search":
      return "回忆搜索";
    case "persona.list":
      return "查看人格预设";
    case "persona.create":
      return "创建人格预设";
    case "persona.update":
      return "修改人格预设";
    case "persona.switch":
      return "切换人格预设";
    case "voice.list":
      return "查看音色预设";
    case "voice.create":
      return "创建音色预设";
    case "voice.update":
      return "修改音色预设";
    case "voice.switch":
      return "切换音色预设";
    case "voice.preview":
      return "试听音色";
    case "skill.read":
      return "读取技能";
    case "web.search":
      return "联网搜索";
    case "web.fetch":
      return "读取网页";
    case "generate_speech":
      return "发送语音";
    default:
      return name;
  }
}
