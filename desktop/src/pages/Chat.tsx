// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { convertFileSrc } from "@tauri-apps/api/core";

import { Icon } from "../components/Icon";
import { MarkdownView } from "../components/Markdown";
import { ModelPicker } from "../components/ModelPicker";
import {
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
  Spinner,
  Tag,
  Textarea,
  cx,
  engineColor,
  useClickOutside,
  usePresence,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { copyText, duration, greeting, shortModel, stateLabel } from "../lib/format";
import type { ChatMessage, EngineView, Settings } from "../lib/types";
import { useApp, type StreamState } from "../store";

const exampleBank = {
  general: [
    { title: "写一个 macOS 风格的计时器", detail: "单文件 HTML，键盘可用，状态清晰" },
    { title: "解释这段代码的性能瓶颈", detail: "先给结论，再列证据与改法" },
    { title: "把需求拆成可执行的计划", detail: "每步都有验收条件，不写空话" },
    { title: "用中文重写这段话", detail: "保留事实，去掉重复和套话" },
  ],
  reasoning: [
    { title: "逐步分析这个设计取舍", detail: "列出选项、代价与不可逆的点" },
    { title: "检查这份方案的漏洞", detail: "按影响面排序，给出最小修复" },
  ],
  vision: [{ title: "看看这张图里有什么", detail: "先挂一张图片，再让模型描述构图" }],
  tools: [{ title: "在当前工作目录里找一下", detail: "先打开一个工作目录，再让模型检索" }],
};

export function ChatPage() {
  const snapshot = useApp((state) => state.snapshot);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const selectEngine = useApp((state) => state.selectEngine);
  const setPage = useApp((state) => state.setPage);
  const send = useApp((state) => state.send);
  const generateImage = useApp((state) => state.generateImage);
  const generateVideo = useApp((state) => state.generateVideo);
  const stop = useApp((state) => state.stop);
  const toast = useApp((state) => state.toast);
  const draft = useApp((state) => state.composerDraft);
  const setDraft = useApp((state) => state.setComposerDraft);
  const phase = useApp((state) => state.chatPhase);

  const conversation = snapshot?.chat.conversation ?? [];
  const activeThreadId = snapshot?.chat.activeThreadId ?? null;
  const activeThread = snapshot?.chat.threads.find((thread) => thread.id === activeThreadId) ?? null;
  const engine =
    snapshot?.engines.find((row) => row.id === selectedEngineId) ??
    snapshot?.engines.find((row) => row.active) ??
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

  useEffect(() => {
    if (!textareaRef.current) return;
    const area = textareaRef.current;
    area.style.height = "0px";
    area.style.height = `${Math.min(180, Math.max(40, area.scrollHeight))}px`;
  }, [draft]);

  useEffect(() => {
    if (stickRef.current) scrollToBottom(scrollRef);
  }, [visibleMessages.length, activeThreadId]);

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
    const activeRuntime = snapshot?.engines.find((row) => row.active)?.runtime;
    const crossEngine =
      snapshot?.activeEngine != null &&
      snapshot.activeEngine !== engine.id &&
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
          ? `会先停止 ${snapshot?.engines.find((row) => row.id === snapshot.activeEngine)?.name ?? "当前引擎"}，再启动 ${engine.name}。`
          : `会卸下当前常驻权重，短暂中断 ${engine.name} 的服务。`,
      });
      return;
    }
    await doSend(text, images);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      const native = event.nativeEvent as unknown as { isComposing?: boolean };
      if (native.isComposing) return;
      event.preventDefault();
      void submit();
    }
  };

  const addImages = async () => {
    try {
      const picked = await api.pickImages();
      if (picked.length) setImages((current) => [...current, ...picked].slice(0, 4));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const suggestions = useMemo(() => {
    const caps = new Set(engine?.capabilities ?? []);
    const rows = [...exampleBank.general];
    if (caps.has("reasoning")) rows.push(...exampleBank.reasoning);
    if (caps.has("vision")) rows.push(...exampleBank.vision);
    if (caps.has("tool-use")) rows.push(...exampleBank.tools);
    return rows;
  }, [engine]);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  useEffect(() => {
    if (visibleMessages.length > 0) return;
    const timer = window.setInterval(
      () => setSuggestionIndex((index) => (index + 1) % suggestions.length),
      3800,
    );
    return () => window.clearInterval(timer);
  }, [suggestions.length, visibleMessages.length]);
  const suggestion = suggestions[suggestionIndex % suggestions.length];

  if (!snapshot) return null;
  const workspaceName = activeThread?.workspaceId?.split("/").filter(Boolean).pop();

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        {visibleMessages.length === 0 ? (
          <Welcome
            engine={engine}
            suggestion={suggestion}
            onSuggestion={(text) => {
              setDraft(text);
              textareaRef.current?.focus();
            }}
            onModels={() => setPage("models")}
            onEngines={() => setPage("engines")}
            capabilities={engine?.capabilities ?? []}
          />
        ) : (
          <div className="mx-auto w-full max-w-[700px] px-6 pb-6 pt-3">
            {workspaceName ? (
              <div className="mb-3 flex justify-center">
                <span className="inline-flex h-[20px] items-center gap-1 rounded-full bg-well px-2 text-[9.5px] text-ink3">
                  <Icon name="folder" size={10} />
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

      <div className="relative shrink-0 px-4 pb-4 pt-1">
        <JumpToBottom
          visible={jumpVisible}
          onClick={() => {
            stickRef.current = true;
            scrollToBottom(scrollRef);
            setJumpVisible(false);
          }}
        />

        <div className="mx-auto w-full max-w-[700px]">
          {!streaming &&
          (imageMode ||
            videoMode ||
            (runtime &&
              runtime.state !== "ready" &&
              runtime.state !== "stopped" &&
              runtime.state !== "failed")) ? (
            <div className="mb-1 flex h-[18px] items-center gap-1.5 px-1 text-[10px] text-ink3">
              {videoMode ? (
                <>
                  <Icon name="film" size={11} className="text-accent" />
                  <span>视频模型 · 768×512 · 49 帧 · 20 步 · 发送后生成一段视频</span>
                </>
              ) : imageMode ? (
                <>
                  <Icon name="image" size={11} className="text-accent" />
                  <span>图像模型 · 1024×1024 · 发送后生成一张图</span>
                </>
              ) : (
                <>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: engineColor(engine?.id ?? "", engine?.accent) }} />
                  <span>
                    {engine?.name} {stateLabel(runtime?.state ?? "starting")}
                    {runtime?.phase ? ` · ${runtime.phase}` : ""}；发送时会自动准备
                  </span>
                </>
              )}
            </div>
          ) : null}

          <Composer
            value={draft}
            onChange={setDraft}
            onSend={() => void submit()}
            onStop={() => activeTurnId && void stop(activeTurnId)}
            streaming={streaming}
            engine={engine}
            model={model}
            images={images}
            onAddImages={() => void addImages()}
            onRemoveImage={(index) => setImages((current) => current.filter((_, at) => at !== index))}
            onPickModel={() => setPickerOpen(true)}
            onOpenParams={() => setParamsOpen(true)}
            textareaRef={textareaRef}
            onKeyDown={onKeyDown}
            thinkingMode={snapshot.settings.thinkingMode}
            reasoningEffort={snapshot.settings.reasoningEffort}
            imageMode={imageMode}
            imageCapable={imageCapable}
            videoMode={videoMode}
            videoCapable={videoCapable}
            onToggleImageMode={() => {
              setImageMode((value) => !value);
              setVideoMode(false);
            }}
            onToggleVideoMode={() => {
              setVideoMode((value) => !value);
              setImageMode(false);
            }}
            onThinkingChange={(mode, effort) =>
              void useApp.getState().updateSettings({
                thinkingMode: mode,
                ...(effort ? { reasoningEffort: effort } : {}),
              })
            }
          />
        </div>
      </div>

      <ModelPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        engines={snapshot.engines}
        value={model}
        onPick={(pickedEngine, row) => selectEngine(pickedEngine.id, row.id)}
        footerHint="选择其它引擎的模型时，发送会先停掉当前引擎；同一引擎换模型则需要短暂卸载权重。"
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
        settings={snapshot.settings}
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
        "glass-panel group absolute -top-10 left-1/2 z-20 flex h-[32px] w-[32px] -translate-x-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile",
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

function Welcome({
  engine,
  suggestion,
  onSuggestion,
  onModels,
  onEngines,
  capabilities,
}: {
  engine: EngineView | null;
  suggestion: { title: string; detail: string };
  onSuggestion: (text: string) => void;
  onModels: () => void;
  onEngines: () => void;
  capabilities: string[];
}) {
  return (
    <div className="flex min-h-[calc(100vh-220px)] flex-col items-center justify-center px-6 pb-10 pt-8">
      <div
        className="stagger-item relative mb-4 flex h-11 w-11 items-center justify-center"
        style={{ "--stagger": 0 } as CSSProperties}
      >
        <span className="breathing-dot absolute inset-[-12px] rounded-full bg-accent-soft blur-md" />
        <span className="animate-float-slow relative flex h-11 w-11 items-center justify-center rounded-[13px] bg-accent-fill text-on-accent shadow-[0_8px_24px_-4px_var(--accent-glow)]">
          <Icon name="bolt" size={21} />
        </span>
      </div>
      <h2
        className="stagger-item text-center text-[21px] font-semibold tracking-[-0.02em] text-ink"
        style={{ "--stagger": 1 } as CSSProperties}
      >
        {greeting()}，今天想让本机模型做什么？
      </h2>
      <p
        className="stagger-item mt-1.5 text-center text-[11.5px] text-ink3"
        style={{ "--stagger": 2 } as CSSProperties}
      >
        {engine
          ? `${engine.name} · ${shortModel(engine.runtime.model ?? engine.lastModel)} 常驻在你的 Mac 上`
          : "先装一个引擎运行时，再下载一个模型"}
      </p>

      <button
        type="button"
        key={suggestion.title}
        onClick={() => onSuggestion(suggestion.title)}
        className="interactive-card group mt-7 flex w-full max-w-[520px] items-center gap-3 rounded-[14px] border border-line bg-surface px-4 py-3 text-left surface-card animate-fade-up tactile"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-accent-soft text-accent transition-transform duration-200 group-hover:scale-105">
          <Icon name="spark" size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-ink">{suggestion.title}</span>
          <span className="mt-0.5 block truncate text-[11px] text-ink3">{suggestion.detail}</span>
        </span>
        <Icon
          name="arrowUp"
          size={14}
          className="shrink-0 rotate-45 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
        />
      </button>

      <div
        className="stagger-item mt-6 flex max-w-[620px] flex-wrap items-center justify-center gap-1.5"
        style={{ "--stagger": 3 } as CSSProperties}
      >
        <span className="mr-1 text-[10px] text-ink3">试试</span>
        <SuggestionChip icon="chat" label="写一段代码" onClick={() => onSuggestion("写一个 macOS 风格的计时器，单文件 HTML。")} />
        {capabilities.includes("reasoning") ? (
          <SuggestionChip icon="spark" label="深入分析" onClick={() => onSuggestion("逐步分析这个设计取舍，列出代价。")} />
        ) : null}
        {capabilities.includes("vision") ? (
          <SuggestionChip icon="image" label="看图" onClick={() => onSuggestion("看看这张图里有什么，先描述再判断。")} />
        ) : null}
        {capabilities.includes("tool-use") ? (
          <SuggestionChip icon="folder" label="工作目录" onClick={() => onSuggestion("在当前工作目录里找一下最近的改动。")} />
        ) : null}
        <SuggestionChip icon="models" label="换模型" onClick={onModels} />
        {!engine?.installed ? <SuggestionChip icon="engines" label="装引擎" onClick={onEngines} /> : null}
      </div>

      {engine && engine.runtime.state !== "ready" ? (
        <div
          className="stagger-item mt-5 flex items-center gap-2 rounded-full border border-line bg-well/60 px-3 py-1.5 text-[10.5px] text-ink3"
          style={{ "--stagger": 4 } as CSSProperties}
        >
          <Icon name="info" size={12} />
          {engine.name} 当前{stateLabel(engine.runtime.state)}，第一条消息会自动启动并加载模型。
        </div>
      ) : null}
    </div>
  );
}

function SuggestionChip({
  icon,
  label,
  onClick,
}: {
  icon: "chat" | "spark" | "image" | "folder" | "models" | "engines";
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-[10.5px] text-ink2 transition-[border-color,color,background-color,transform,box-shadow] duration-150 ease-[var(--ease-spring)] hover:-translate-y-px hover:border-accent-line hover:text-ink hover:shadow-sm tactile"
    >
      <Icon name={icon} size={11} />
      {label}
    </button>
  );
}

const UserMessage = memo(function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="group flex flex-col items-end py-3 animate-fade-up">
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
      {message.content ? (
        <div className="max-w-[86%] rounded-[15px] rounded-tr-[5px] border border-line bg-surface px-4 py-[10px] surface-card">
          <div className="selectable whitespace-pre-wrap text-[15px] leading-[1.6] text-ink">
            {message.content}
          </div>
        </div>
      ) : null}
      <div className="mt-1 flex h-5 items-center gap-1 pr-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        <span className="mr-1 font-mono text-[9.5px] text-ink3">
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

  return (
    <div className="group py-4 animate-fade-up">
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
    <div className="mb-1">
      <button
        type="button"
        onClick={onToggle}
        className="flex h-[22px] w-full items-center gap-1.5 text-left transition-colors hover:text-ink"
      >
        <Icon name="spark" size={11} className="shrink-0 text-ink3" />
        {live && !open ? (
          <span className="shimmer-label shrink-0 text-[12.5px] font-medium">正在思考</span>
        ) : (
          <span className="shrink-0 text-[12.5px] font-medium text-ink2">思考</span>
        )}
        {!live && seconds ? (
          <span className="shrink-0 font-mono text-[10.5px] text-ink3">{seconds.toFixed(1)}s</span>
        ) : null}
        {tail ? (
          <span className="min-w-0 flex-1 truncate text-[13px] text-ink3">{tail}</span>
        ) : (
          <span className="flex-1" />
        )}
        <Icon
          name="chevronRight"
          size={9}
          className={cx(
            "shrink-0 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
            open && "rotate-90",
          )}
        />
      </button>
      <Collapsible open={open}>
        <div className="mt-1.5 max-h-[240px] overflow-y-auto border-l-2 border-accent-line/60 pl-3">
          <div className="selectable whitespace-pre-wrap text-[12.5px] leading-[1.7] text-ink3">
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
    <div className="mb-2 overflow-hidden rounded-[10px] border border-line bg-well/40">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-[28px] w-full items-center gap-2 px-2.5 text-left transition-colors hover:bg-well/60"
      >
        <Icon name="tool" size={11} className="text-ink3" />
        <span className="text-[10.5px] font-medium text-ink2">
          工具调用 {tools.length} 项
        </span>
        <span className="ml-auto flex items-center gap-1 text-[9.5px] text-ink3">
          {open ? "收起" : "展开"}
          <Icon
            name="chevronRight"
            size={9}
            className={cx(
              "transition-transform duration-200 ease-[var(--ease-spring)]",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      <Collapsible open={open}>
        <div className="space-y-1 border-t border-line p-2">
          {tools.map((tool) => (
            <div key={tool.callId} className="rounded-[8px] bg-surface px-2.5 py-1.5 animate-fade-in">
              <div className="flex items-center gap-1.5">
                {tool.status === "running" ? (
                  <Spinner size={10} />
                ) : (
                  <span className="inline-flex animate-pop-in">
                    <Icon name="check" size={10} className="text-good" />
                  </span>
                )}
                <Tag>{tool.name}</Tag>
                <span className="truncate font-mono text-[9.5px] text-ink3">
                  {tool.arguments}
                </span>
              </div>
              {tool.result ? (
                <pre className="selectable mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap font-mono text-[9.5px] leading-4 text-ink3">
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
    <div className="mb-2 overflow-hidden rounded-[10px] border border-line bg-well/40">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-[28px] w-full items-center gap-2 px-2.5 text-left transition-colors hover:bg-well/60"
      >
        <Icon name="tool" size={11} className="text-ink3" />
        <span className="text-[10.5px] font-medium text-ink2">工具调用 {calls.length} 项</span>
        <span className="ml-auto flex items-center gap-1 text-[9.5px] text-ink3">
          {open ? "收起" : "展开"}
          <Icon
            name="chevronRight"
            size={9}
            className={cx(
              "transition-transform duration-200 ease-[var(--ease-spring)]",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      <Collapsible open={open}>
        <div className="space-y-1.5 border-t border-line p-2">
          {calls.map((call) => (
            <div key={call.id || call.name} className="rounded-lg bg-surface px-2.5 py-2">
              <div className="flex items-center gap-1.5">
                <Tag>{call.name || "tool"}</Tag>
                <span className="truncate font-mono text-[10px] text-ink3">{call.id}</span>
              </div>
              <pre className="selectable mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-4 text-ink2">
                {call.arguments || "{}"}
              </pre>
              {results.find((result) => result.callId === call.id) ? (
                <pre className="selectable mt-1 max-h-[160px] overflow-auto whitespace-pre-wrap rounded-[6px] bg-well px-2 py-1.5 font-mono text-[9.5px] leading-4 text-ink3">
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

function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  engine,
  model,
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
  onToggleImageMode,
  onToggleVideoMode,
  onThinkingChange,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  engine: EngineView | null;
  model: string | null;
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
  onToggleImageMode: () => void;
  onToggleVideoMode: () => void;
  onThinkingChange: (mode: Settings["thinkingMode"], effort?: Settings["reasoningEffort"]) => void;
}) {
  const canSend = value.trim().length > 0 || images.length > 0;
  return (
    <div className="rounded-[18px] border border-line bg-surface/92 px-3 pb-2 pt-2 backdrop-blur-xl surface-card transition-[border-color,box-shadow] duration-200 focus-within:border-accent-line focus-within:shadow-[0_0_0_3px_var(--accent-soft),var(--shadow-float)]">
      {images.length ? (
        <div className="flex flex-wrap gap-1.5 px-1 pb-2">
          {images.map((path, index) => (
            <div key={path} className="group relative animate-pop-in">
              <LocalImage
                path={path}
                className="h-[52px] w-[52px] rounded-[9px] border border-line object-cover"
              />
              <button
                type="button"
                onClick={() => onRemoveImage(index)}
                className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line bg-surface text-ink3 shadow-sm transition-colors hover:text-bad tactile"
                aria-label="移除图片"
              >
                <Icon name="close" size={9} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={
          videoMode
            ? "描述想生成的视频…"
            : imageMode
              ? "描述想生成的画面…"
              : "问问 FlashCat"
        }
        rows={1}
        className="max-h-[180px] min-h-[40px] w-full resize-none bg-transparent px-1.5 py-1 text-[14.5px] leading-[1.6] text-ink outline-none placeholder:text-ink3"
      />
      <div className="mt-1 flex items-center gap-1">
        <button
          type="button"
          onClick={onAddImages}
          title="添加图片"
          className="flex h-[28px] w-[28px] items-center justify-center rounded-full text-ink3 transition-colors duration-150 hover:bg-well hover:text-ink tactile"
        >
          <Icon name="plus" size={15} />
        </button>
        {imageCapable ? (
          <button
            type="button"
            onClick={onToggleImageMode}
            title={imageMode ? "切换到对话模式" : "切换到画图模式"}
            className={cx(
              "inline-flex h-[28px] items-center gap-1 rounded-full px-2 text-[10.5px] transition-colors duration-150 tactile",
              imageMode
                ? "bg-accent-soft text-accent"
                : "text-ink3 hover:bg-well",
            )}
          >
            <Icon name={imageMode ? "image" : "chat"} size={12} />
            {imageMode ? "画图" : "对话"}
          </button>
        ) : null}
        {videoCapable ? (
          <button
            type="button"
            onClick={onToggleVideoMode}
            title={videoMode ? "切换到对话模式" : "切换到视频模式"}
            className={cx(
              "inline-flex h-[28px] items-center gap-1 rounded-full px-2 text-[10.5px] transition-colors duration-150 tactile",
              videoMode
                ? "bg-accent-soft text-accent"
                : "text-ink3 hover:bg-well",
            )}
          >
            <Icon name="film" size={12} />
            视频
          </button>
        ) : null}
        <div className="flex min-w-0 flex-1 justify-center">
          <button
            type="button"
            onClick={onPickModel}
            className="flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] text-ink2 transition-colors duration-150 hover:bg-well hover:text-ink tactile"
            title={model ?? "选择模型"}
          >
            {engine ? (
              <EngineMark engine={engine.id} accent={engine.accent} size={16} />
            ) : (
              <Icon name="models" size={13} />
            )}
            <span className="max-w-[340px] truncate font-medium">{shortModel(model)}</span>
            <Icon name="chevronDown" size={10} className="text-ink3" />
          </button>
        </div>
        <ThinkingMenu
          mode={thinkingMode}
          effort={reasoningEffort}
          onChange={onThinkingChange}
          onOpenParams={onOpenParams}
        />
        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            className="relative ml-1 flex h-[28px] w-[28px] items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--bad)_14%,transparent)] text-bad transition-colors hover:bg-[color-mix(in_oklab,var(--bad)_22%,transparent)] tactile"
            aria-label="停止生成"
          >
            <PulseDot color="var(--bad)" size={28} className="pointer-events-none absolute inset-0 opacity-20" />
            <Icon name="stop" size={11} className="relative" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSend}
            disabled={!canSend}
            className={cx(
              "ml-1 flex h-[28px] w-[28px] items-center justify-center rounded-full transition-[background-color,color,transform,box-shadow,filter] duration-200 ease-[var(--ease-spring)]",
              canSend
                ? "bg-accent-fill text-on-accent shadow-[0_2px_10px_-2px_var(--accent-glow)] hover:scale-105 hover:brightness-105 active:scale-92"
                : "bg-well text-ink3",
            )}
            aria-label="发送"
          >
            <Icon name="arrowUp" size={14} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
}

function ThinkingMenu({
  mode,
  effort,
  onChange,
  onOpenParams,
}: {
  mode: Settings["thinkingMode"];
  effort: Settings["reasoningEffort"];
  onChange: (mode: Settings["thinkingMode"], effort?: Settings["reasoningEffort"]) => void;
  onOpenParams: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const effortLabel =
    effort === "xhigh" ? "极高" : effort === "high" ? "高" : effort === "low" ? "低" : "中";
  const label = mode === "automatic" ? "自动" : mode === "off" ? "关" : effortLabel;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cx(
          "inline-flex h-[28px] items-center gap-1 rounded-full px-2 text-[10.5px] transition-colors duration-150 tactile",
          mode === "off" ? "text-ink3 hover:bg-well" : "text-ink2 hover:bg-well",
        )}
        title="思考模式"
      >
        <Icon
          name="spark"
          size={11}
          className={mode === "off" ? "opacity-45" : "text-accent"}
        />
        {label}
      </button>
      <Popover
        open={open}
        direction="up"
        className="absolute bottom-[34px] right-0 z-40 w-[174px] py-1"
      >
        <ThinkOption label="自动" active={mode === "automatic"} onClick={() => { onChange("automatic"); setOpen(false); }} />
        <ThinkOption label="关闭" active={mode === "off"} onClick={() => { onChange("off"); setOpen(false); }} />
        <div className="my-1 h-px bg-line" />
        <ThinkOption label="低" active={mode === "on" && effort === "low"} onClick={() => { onChange("on", "low"); setOpen(false); }} />
        <ThinkOption label="中" active={mode === "on" && effort === "medium"} onClick={() => { onChange("on", "medium"); setOpen(false); }} />
        <ThinkOption label="高" active={mode === "on" && effort === "high"} onClick={() => { onChange("on", "high"); setOpen(false); }} />
        <ThinkOption label="极高" active={mode === "on" && effort === "xhigh"} onClick={() => { onChange("on", "xhigh"); setOpen(false); }} />
        <div className="my-1 h-px bg-line" />
        <ThinkOption
          label="生成参数…"
          active={false}
          onClick={() => {
            setOpen(false);
            onOpenParams();
          }}
        />
      </Popover>
    </div>
  );
}

function ThinkOption({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[27px] w-full items-center justify-between px-2.5 text-left text-[11.5px] text-ink2 hover:bg-well"
    >
      {label}
      {active ? <Icon name="check" size={11} className="text-accent" /> : null}
    </button>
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
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[11px] text-ink2">
              温度 <span className="font-mono text-[10px] text-ink3">{draft.temperature.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={draft.temperature}
              onChange={(event) => setDraft({ ...draft, temperature: Number(event.target.value) })}
              className="w-full accent-[var(--accent-fill)]"
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[11px] text-ink2">
              Top P <span className="font-mono text-[10px] text-ink3">{draft.topP.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={draft.topP}
              onChange={(event) => setDraft({ ...draft, topP: Number(event.target.value) })}
              className="w-full accent-[var(--accent-fill)]"
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1.5 flex items-baseline justify-between text-[11px] text-ink2">
            最大输出
            <span className="text-[9.5px] text-ink3">留空 = 模型自身上限</span>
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
          <span className="mb-1.5 block text-[11px] text-ink2">思考模式</span>
          <Segmented
            value={draft.thinkingMode}
            onChange={(value) => setDraft({ ...draft, thinkingMode: value })}
            options={[
              { value: "automatic", label: "自动" },
              { value: "off", label: "关闭" },
              { value: "on", label: "开启" },
            ]}
          />
          {draft.thinkingMode === "on" ? (
            <div className="mt-2">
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
          <span className="mb-1.5 block text-[11px] text-ink2">系统提示</span>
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
