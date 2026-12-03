// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  memo,
  useEffect,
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
import { ModelPicker } from "../components/ModelPicker";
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
  PulseDot,
  Segmented,
  Slider,
  Spinner,
  Tag,
  Textarea,
  cx,
  usePresence,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { copyText, duration, greeting, shortModel, stateLabel } from "../lib/format";
import type { ChatMessage, EngineView, Settings, SkillView } from "../lib/types";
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
  const workspaces = useApp((state) => state.snapshot?.workspaces) ?? [];
  const activeEngineId = useApp((state) => state.snapshot?.activeEngine);
  const settings = useApp((state) => state.snapshot?.settings);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const switchModel = useApp((state) => state.switchModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const setPage = useApp((state) => state.setPage);
  const send = useApp((state) => state.send);
  const generateImage = useApp((state) => state.generateImage);
  const generateVideo = useApp((state) => state.generateVideo);
  const stop = useApp((state) => state.stop);
  const toast = useApp((state) => state.toast);
  const draft = useApp((state) => state.composerDraft);
  const setDraft = useApp((state) => state.setComposerDraft);
  const phase = useApp((state) => state.chatPhase);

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
  const imageCapable = Boolean(
    engine?.capabilities.includes("image") &&
      selectedRow?.capabilities.includes("image"),
  );
  const supportsChat = selectedRow?.capabilities.includes("chat") ?? true;
  const videoCapable = Boolean(selectedRow?.capabilities.includes("video"));
  const [imageMode, setImageMode] = useState(false);
  const [videoMode, setVideoMode] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  /// 最近一次真正派发了 paste 事件的时间。WebKit 在剪贴板只有位图时不会
  /// 派发该事件，⌘V 的兜底据此判断要不要直接读系统剪贴板。
  const pasteEventAt = useRef(0);

  useEffect(() => {
    if (!imageCapable) {
      setImageMode(false);
    } else if (!supportsChat && !videoCapable) {
      setImageMode(true);
    }
    if (!videoCapable) {
      setVideoMode(false);
    } else if (!supportsChat && !imageCapable) {
      setVideoMode(true);
    }
  }, [imageCapable, videoCapable, supportsChat, engine?.id, model]);

  const visibleMessages = useMemo(
    () => conversation.filter((message) => message.role !== "tool"),
    [conversation],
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
    setJumpVisible(distance > 240);
  };

  const doSend = async (text: string, attachments: string[]) => {
    const ok = await send(text, attachments);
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
    if (!engine || !model) {
      toast("warning", "先下载并选择一个模型");
      return;
    }
    if (streaming) return;
    if (videoMode && videoCapable) {
      const ok = await generateVideo(text, images);
      if (ok) {
        setDraft("");
        setImages([]);
        stickRef.current = true;
      }
      return;
    }
    if (imageMode && imageCapable) {
      const ok = await generateImage(text, images);
      if (ok) {
        setDraft("");
        setImages([]);
        stickRef.current = true;
      }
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
    if (isEmpty) setJumpVisible(false);
  }, [isEmpty, activeThreadId]);

  if (!settings) return null;
  const workspaceName = activeThread?.workspaceId
    ? workspaces.find((workspace) => workspace.path === activeThread.workspaceId)?.name ?? null
    : null;

  return (
    <div
      className={cx(
        "flex h-full min-h-0 flex-col bg-canvas chat-stage-bg",
        isEmpty && "chat-stage-bg-empty",
      )}
    >
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cx(
          // 始终预留滚动条轨道：思考展开等导致内容变高时，滚动条只是出现，
          // 不会把整列内容往左挤。
          "flex-1 overflow-y-scroll",
          isEmpty
            ? "flex min-h-[150px] flex-col items-center px-6 pb-5 pt-4"
            : "min-h-0",
        )}
      >
        {isEmpty ? (
          <div className="my-auto w-full max-w-[700px]">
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
            {workspaceName ? (
              <div className="mb-3 flex justify-center">
                <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line/70 bg-well/80 px-2.5 text-[11px] font-medium text-ink3">
                  <Icon name="folder" size={11} />
                  {workspaceName}
                </span>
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
                  stage={message.id === activeTurnId ? (livePhase ?? inferPhase(runtime)) : null}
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
              setJumpVisible(false);
            }}
          />
        ) : null}

        <div className={cx("composer-column", isEmpty && "composer-column-compact")}>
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
              thinkingMode={settings.thinkingMode}
              reasoningEffort={settings.reasoningEffort}
              imageMode={imageMode}
              imageCapable={imageCapable}
              videoMode={videoMode}
              videoCapable={videoCapable}
              supportsChat={supportsChat}
              skillCount={skills.length}
              slashActive={slashQuery !== null}
              onToggleImageMode={() => {
                setImageMode((value) => !value);
                setVideoMode(false);
              }}
              onToggleVideoMode={() => {
                setVideoMode((value) => !value);
                setImageMode(false);
              }}
              onExitMediaMode={() => {
                setImageMode(false);
                setVideoMode(false);
              }}
              onThinkingChange={(mode, effort) =>
                void useApp.getState().updateSettings({
                  thinkingMode: mode,
                  ...(effort ? { reasoningEffort: effort } : {}),
                })
              }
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

      <ParamsModal
        open={paramsOpen}
        onClose={() => setParamsOpen(false)}
        settings={settings}
        onSave={(patch) => void useApp.getState().updateSettings(patch)}
      />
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
      <div
        className="stagger-rise relative mb-5 flex h-[76px] w-[76px] items-center justify-center"
        style={{ "--stagger": 0 } as CSSProperties}
      >
        <span className="breathing-dot pointer-events-none absolute inset-[-20px] rounded-full bg-accent-soft opacity-90 blur-2xl" />
        <div
          className="surface-card relative flex h-[76px] w-[76px] items-center justify-center rounded-[24px] border border-line"
          style={{
            backgroundImage:
              "radial-gradient(120px circle at 0% 0%, var(--accent-soft), transparent 72%), var(--surface-grad)",
          }}
        >
          <AppMark
            size={50}
            className="animate-float-slow relative drop-shadow-[0_8px_18px_var(--accent-glow)]"
          />
        </div>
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
          className="tactile-trough inline-flex h-[32px] items-center gap-2 rounded-full p-[3px] pr-3 text-[12px] text-ink2 transition-[border-color,color,box-shadow,transform] duration-150 hover:border-accent-line hover:text-ink tactile"
          title="切换模型"
        >
          {model ? (
            <>
              <span className="tactile-keycap inline-flex h-[24px] items-center gap-1.5 rounded-full px-2.5">
                <FamilyMark id={model} size={15} className="!rounded-[4px]" />
                <span className="max-w-[220px] truncate font-semibold text-ink">
                  {shortModel(model)}
                </span>
              </span>
              <span
                className={cx(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  ready ? "breathing-dot bg-good" : "bg-ink3/55",
                )}
              />
            </>
          ) : (
            <span className="tactile-keycap inline-flex h-[24px] items-center gap-1.5 rounded-full px-2.5">
              {engine ? (
                <EngineMark engine={engine.id} accent={engine.accent} size={15} />
              ) : (
                <Icon name="models" size={12.5} className="text-accent" />
              )}
              <span className="font-medium text-ink">选择一个模型开始 · ⌘K</span>
            </span>
          )}
          <Icon name="chevronDown" size={10.5} className="text-ink3" />
        </button>
      </div>

      <div
        className="stagger-rise mt-6 grid w-full grid-cols-2 gap-3 sm:grid-cols-4"
        style={{ "--stagger": 3 } as CSSProperties}
      >
        {welcomeStarters.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onPickPrompt(item.prompt)}
            className="interactive-card surface-card group flex flex-col items-start rounded-[16px] border border-line px-3.5 py-3.5 text-left tactile"
            style={{
              backgroundImage:
                "radial-gradient(150px circle at 0% 0%, color-mix(in oklab, var(--accent-fill) 6%, transparent), transparent 72%), var(--surface-grad)",
            }}
          >
            <span className="icon-tile mb-2.5 flex h-7 w-7 items-center justify-center rounded-[8px] text-accent transition-transform duration-200 ease-[var(--ease-spring-snappy)] group-hover:scale-105">
              <Icon name={item.icon} size={13.5} />
            </span>
            <span className="text-[12.5px] font-semibold leading-snug text-ink">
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
        <div className="user-bubble max-w-[84%] rounded-[20px] rounded-tr-[6px] px-4 py-2.5">
          <div className="selectable whitespace-pre-wrap text-[14.5px] leading-[1.62] text-[var(--user-bubble-ink)]">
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
  stage,
  scrollRef,
  stickRef,
}: {
  message: ChatMessage;
  turnId: string;
  engine: EngineView | null;
  /** 启动 / 准备阶段（与原生 chatStartupStage 对齐）；有工作步骤后不再显示。 */
  stage: string | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  stickRef: RefObject<boolean>;
}) {
  const stream = useApp((state) => state.streaming[turnId]);
  const content = stream?.content ?? message.content;
  const reasoning = stream?.reasoning || message.reasoning || "";
  const streaming = Boolean(stream);
  /// 正文还没开始：思考仍是活尾巴；正文开始后这段思考就定型了。
  const liveReasoning = streaming && !content;
  const [reasoningOpen, setReasoningOpen] = useState(false);

  useEffect(() => {
    if (!streaming) return;
    if (!stickRef.current) return;
    const timer = window.setTimeout(() => scrollToBottom(scrollRef), 30);
    return () => window.clearTimeout(timer);
  }, [stream?.content, stream?.reasoning, streaming, scrollRef, stickRef]);

  const tokens = message.completionTokens ?? 0;
  const tps =
    message.tokensPerSecond ??
    (streaming && stream ? estimateLiveRate(stream) : null);
  /// 首字时长就是思考时长（两者共用同一段时间）。流式期间 message
  /// 还没写回，先用首个分片的时间戳补上，收起后的行才有读数。
  const thinkingSeconds =
    message.thinkingSeconds ??
    (stream?.firstTokenAt ? (stream.firstTokenAt - stream.startedAt) / 1000 : null);
  const details = [
    shortModel(message.model ?? engine?.runtime.model ?? null),
    tps ? `${tps.toFixed(1)} tok/s` : null,
    tokens ? `${tokens.toLocaleString()} tokens` : null,
    message.firstTokenSeconds ? `首字 ${message.firstTokenSeconds.toFixed(1)} 秒` : null,
  ]
    .filter(Boolean)
    .join(" · ");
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

      {reasoning ? (
        <ReasoningRow
          text={reasoning}
          live={liveReasoning}
          duration={thinkingSeconds}
          open={reasoningOpen}
          onToggle={() => setReasoningOpen((value) => !value)}
        />
      ) : null}

      {stream?.tools.length ? (
        <StreamingToolList tools={stream.tools} />
      ) : message.toolCalls.length ? (
        <ToolCalls calls={message.toolCalls} results={message.toolResults} />
      ) : null}

      <MessageMedia message={message} />

      {content ? (
        streaming ? (
          <div className="selectable whitespace-pre-wrap text-[14.5px] leading-[1.72] text-ink">
            {content}
            <span className="caret-glow ml-1 inline-block h-[15px] w-[2.5px] translate-y-[2.5px] rounded-full bg-accent" />
          </div>
        ) : (
          <MarkdownView text={content} />
        )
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
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return lines[lines.length - 1]?.trim().slice(0, 160) ?? "";
  }, [text, open, live]);
  return (
    <div className="surface-card mb-2.5 rounded-[14px] border border-line px-3.5 py-2">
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
        <div className="mt-1.5 max-h-[240px] overflow-y-auto border-l-2 border-accent-line/60 pl-3 pb-1">
          <div className="selectable whitespace-pre-wrap text-[12.5px] leading-[1.7] text-ink2">
            {live && text.length > 2400 ? `…${text.slice(-2400)}` : text}
          </div>
        </div>
      </Collapsible>
    </div>
  );
}

function estimateLiveRate(stream: StreamState): number | null {
  if (!stream.firstTokenAt) return null;
  const seconds = Math.max(0.05, (Date.now() - stream.firstTokenAt) / 1000);
  const tokens = Math.ceil(stream.content.length / 3) + Math.ceil(stream.reasoning.length / 3);
  if (!tokens) return null;
  return tokens / seconds;
}

function MessageMedia({ message }: { message: ChatMessage }) {
  const toast = useApp((state) => state.toast);
  const paths = message.imagePaths.length
    ? message.imagePaths
    : message.imagePath
      ? [message.imagePath]
      : [];
  if (!paths.length && !message.videoPath) return null;
  const open = (path: string) => {
    void api.openPath(path).catch((error) => toast("error", errorMessage(error)));
  };
  return (
    <div className="mb-2">
      {paths.length ? (
        <div className={paths.length === 1 ? "max-w-[440px]" : "flex flex-wrap gap-1.5"}>
          {paths.map((path, index) => (
            <button
              key={path}
              type="button"
              onClick={() => open(path)}
              className="group relative overflow-hidden rounded-[12px] border border-line bg-well"
              style={
                paths.length === 1
                  ? { width: "100%" }
                  : { width: 164, height: 164 }
              }
            >
              <LocalImage
                path={path}
                className={
                  paths.length === 1
                    ? "max-h-[440px] w-full object-contain"
                    : "h-full w-full object-cover"
                }
              />
              {paths.length > 1 ? (
                <span className="absolute left-1.5 top-1.5 rounded-full bg-black/45 px-1.5 py-px font-mono text-[9px] text-white">
                  {index + 1}
                </span>
              ) : null}
            </button>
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

function StreamingToolList({ tools }: { tools: StreamState["tools"] }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="surface-card mb-2.5 overflow-hidden rounded-[14px] border border-line">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-[32px] w-full items-center gap-2 px-3 text-left transition-colors hover:bg-well/75"
      >
        <Icon name="tool" size={12} className="text-ink3" />
        <span className="text-[12px] font-medium text-ink2">
          工具调用 {tools.length} 项
        </span>
        <span className="ml-auto flex items-center gap-1 text-[11px] text-ink3">
          {open ? "收起" : "展开"}
          <Icon
            name="chevronRight"
            size={10}
            className={cx(
              "transition-transform duration-200 ease-[var(--ease-spring)]",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      <Collapsible open={open}>
        <div className="space-y-1.5 border-t border-line p-2.5">
          {tools.map((tool) => (
            <div key={tool.callId} className="rounded-[9px] border border-line/60 bg-surface px-3 py-2 animate-fade-in">
              <div className="flex items-center gap-2">
                {tool.status === "running" ? (
                  <Spinner size={11} />
                ) : (
                  <span className="inline-flex animate-pop-in">
                    <Icon name="check" size={11} className="text-good" />
                  </span>
                )}
                <Tag>{tool.name}</Tag>
                <span className="truncate font-mono text-[11px] text-ink3">
                  {tool.arguments}
                </span>
              </div>
              {tool.result ? (
                <pre className="selectable mt-1.5 max-h-[120px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-[1.55] text-ink3">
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
}: {
  calls: ChatMessage["toolCalls"];
  results?: ChatMessage["toolResults"];
}) {
  const [open, setOpen] = useState(calls.length <= 2);
  if (!calls.length) return null;
  return (
    <div className="surface-card mb-2.5 overflow-hidden rounded-[14px] border border-line">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-[32px] w-full items-center gap-2 px-3 text-left transition-colors hover:bg-well/75"
      >
        <Icon name="tool" size={12} className="text-ink3" />
        <span className="text-[12px] font-medium text-ink2">工具调用 {calls.length} 项</span>
        <span className="ml-auto flex items-center gap-1 text-[11px] text-ink3">
          {open ? "收起" : "展开"}
          <Icon
            name="chevronRight"
            size={10}
            className={cx(
              "transition-transform duration-200 ease-[var(--ease-spring)]",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      <Collapsible open={open}>
        <div className="space-y-1.5 border-t border-line p-2.5">
          {calls.map((call) => (
            <div key={call.id || call.name} className="rounded-[9px] border border-line/60 bg-surface px-3 py-2">
              <div className="flex items-center gap-2">
                <Tag>{call.name || "tool"}</Tag>
                <span className="truncate font-mono text-[11px] text-ink3">{call.id}</span>
              </div>
              <pre className="selectable mt-1.5 max-h-[120px] overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-[1.55] text-ink2">
                {call.arguments || "{}"}
              </pre>
              {results.find((result) => result.callId === call.id) ? (
                <pre className="selectable mt-1.5 max-h-[160px] overflow-auto whitespace-pre-wrap rounded-[7px] bg-well px-2.5 py-2 font-mono text-[11px] leading-[1.55] text-ink3">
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
  imageMode,
  imageCapable,
  videoMode,
  videoCapable,
  supportsChat,
  skillCount,
  slashActive,
  onToggleImageMode,
  onToggleVideoMode,
  onExitMediaMode,
  onThinkingChange,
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
  imageMode: boolean;
  imageCapable: boolean;
  videoMode: boolean;
  videoCapable: boolean;
  supportsChat: boolean;
  skillCount: number;
  slashActive: boolean;
  onToggleImageMode: () => void;
  onToggleVideoMode: () => void;
  onExitMediaMode: () => void;
  onThinkingChange: (mode: Settings["thinkingMode"], effort?: Settings["reasoningEffort"]) => void;
}) {
  const canSend = value.trim().length > 0 || images.length > 0;
  const startingEngine =
    !streaming &&
    (switchingModel ||
      (runtime && (runtime.state === "starting" || runtime.state === "loading")));
  const showBanner = !streaming && (videoMode || imageMode || startingEngine);

  return (
    <div
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input, textarea, [role='slider'], [role='dialog']")) return;
        textareaRef.current?.focus();
      }}
      className="composer-shell overflow-visible rounded-[24px]"
    >
      <Collapsible open={Boolean(showBanner)}>
        <div className="flex items-center gap-2 rounded-t-[21px] border-b border-line/60 bg-[color-mix(in_oklab,var(--ink)_2.8%,transparent)] px-4 py-1.5 text-[11.5px] text-ink2 dark:bg-white/[0.03]">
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
          ) : imageMode ? (
            <>
              <Icon name="image" size={12.5} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate">
                图像生成 · 1024×1024 · 发送后生成画面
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
              : imageMode
                ? "描述想生成的画面…"
                : skillCount
                  ? "问问 FlashCat，或输入 / 使用技能"
                  : "问问 FlashCat"
          }
          textareaRef={textareaRef}
        />
      </div>

      <div className="flex items-center gap-2 px-2 pb-2 pt-0.5">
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
          {skillCount ? (
            <button
              type="button"
              onClick={() => {
                onChange("/");
                window.requestAnimationFrame(() => textareaRef.current?.focus());
              }}
              title="使用技能  /"
              className={cx(
                "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-colors duration-150 tactile",
                slashActive
                  ? "bg-accent-soft text-accent"
                  : "text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink",
              )}
            >
              <Icon name="slash" size={14.5} strokeWidth={1.65} />
            </button>
          ) : null}
          {imageCapable ? (
            <button
              type="button"
              onClick={onToggleImageMode}
              title={imageMode ? "切换到对话模式" : "切换到画图模式"}
              className={cx(
                "inline-flex h-[28px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 tactile",
                imageMode
                  ? "border-accent-line/60 bg-accent-soft text-accent"
                  : "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
              )}
            >
              <Icon name="image" size={12.5} />
              画图
            </button>
          ) : null}
          {videoCapable ? (
            <button
              type="button"
              onClick={onToggleVideoMode}
              title={videoMode ? "切换到对话模式" : "切换到视频模式"}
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
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: Settings;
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
              min={0}
              max={1}
              step={0.01}
              value={draft.topP}
              label="Top P"
              onChange={(topP) => setDraft({ ...draft, topP })}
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
