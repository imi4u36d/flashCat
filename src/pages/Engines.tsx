// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type RefObject } from "react";

import { FamilyMark } from "../components/FamilyMark";
import { Icon } from "../components/Icon";
import {
  Button,
  EngineMark,
  IconButton,
  Input,
  MenuDivider,
  MenuItem,
  Modal,
  Pill,
  Popover,
  PulseDot,
  Switch,
  cx,
  useClickOutside,
} from "../components/ui";
import { api, errorMessage, on } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import {
  bytes,
  compact,
  displayModel,
  memory,
  stateLabel,
  uptime,
} from "../lib/format";
import type {
  EngineView,
  PackIndexView,
  PackTaskView,
  Tuning,
  UpstreamStatus,
} from "../lib/types";
import { useApp } from "../store";

const CAPABILITY_LABELS: Record<string, string> = {
  chat: "对话",
  vision: "视觉",
  image: "画图",
  video: "视频",
  speech: "语音",
  audio: "语音",
};

function runtimeRunning(runtime: EngineView["runtime"]): boolean {
  return runtime.state !== "stopped" && runtime.state !== "failed";
}

function runtimeTone(state: EngineView["runtime"]["state"]): {
  color: string;
  label: string;
} {
  switch (state) {
    case "ready":
      return { color: "var(--good)", label: "运行中" };
    case "starting":
    case "loading":
      return { color: "var(--warn)", label: stateLabel(state) };
    case "unreachable":
    case "failed":
      return { color: "var(--bad)", label: stateLabel(state) };
    default:
      return { color: "var(--ink3)", label: "已停止" };
  }
}

export function EnginesPage() {
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const issues = useApp((state) => state.snapshot?.issues) ?? [];
  const defaultEngine = useApp((state) => state.snapshot?.settings.defaultEngine) ?? null;
  const selectEngine = useApp((state) => state.selectEngine);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);

  const [installTarget, setInstallTarget] = useState<EngineView | null>(null);
  const [packIndex, setPackIndex] = useState<PackIndexView | null>(null);
  const [upstream, setUpstream] = useState<Record<string, UpstreamStatus>>({});
  const [packTasks, setPackTasks] = useState<PackTaskView[]>([]);
  const [removeTarget, setRemoveTarget] = useState<{ engine: EngineView; version: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "stop" | "restart"; engine: EngineView } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuFor(null));

  const installed = engines.filter((engine) => engine.installed);
  const running = engines.filter((engine) => runtimeRunning(engine.runtime));
  const modelCount = installed.reduce((count, engine) => count + engine.models.length, 0);
  const totalBytes = installed.reduce(
    (sum, engine) => sum + engine.models.reduce((bytesSum, model) => bytesSum + model.bytes, 0),
    0,
  );
  const updateCount = engines.filter(
    (engine) =>
      Boolean(latestNewer(engine, packIndex)) ||
      Boolean(upstreamNewer(engine, upstream[engine.id])),
  ).length;

  const loadPackIndex = async (force = false) => {
    try {
      setPackIndex(await api.packIndex(force));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const loadUpstream = async (force = false) => {
    try {
      const rows = await api.checkUpstream(force);
      setUpstream(Object.fromEntries(rows.map((row) => [row.engine, row])));
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  /// 更新入口在运行时面板里；打开时拉一次在线索引，刚发布的版本不用等 6 小时缓存。
  const openInstall = (engine: EngineView) => {
    setInstallTarget(engine);
    void loadPackIndex(true);
    void loadUpstream();
  };

  const openExternal = (url: string | null | undefined) => {
    if (!url) return;
    void api.openPath(url).catch((error) => toast("error", errorMessage(error)));
  };

  useEffect(() => {
    // The index is a few KB; refresh it on entry so a just-published runtime
    // shows its update badge instead of waiting out the six-hour cache.
    void loadPackIndex(true);
    void loadUpstream();
    void api.packTasks().then(setPackTasks).catch(() => undefined);
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisten: Array<() => void> = [];
    void on<UpstreamStatus[]>("upstream://changed", (rows) => {
      setUpstream(Object.fromEntries(rows.map((row) => [row.engine, row])));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisten) fn();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    void on<PackTaskView>("pack://progress", (task) => {
      setPackTasks((current) => {
        const exists = current.some((row) => row.id === task.id);
        return exists ? current.map((row) => (row.id === task.id ? task : row)) : [...current, task];
      });
      if (task.state === "done") {
        toast("success", `${task.engine} ${task.version} 已安装`);
        void refresh();
        void loadPackIndex();
      } else if (task.state === "failed") {
        toast("error", task.error ?? "运行时安装失败");
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    void on<{ engine: string }>("packs://changed", () => {
      void refresh();
      void loadPackIndex();
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  }, []);

  const checkAll = async () => {
    setChecking(true);
    try {
      await Promise.allSettled([loadPackIndex(true), loadUpstream(true), refresh()]);
    } finally {
      setChecking(false);
    }
  };

  const start = async (engine: EngineView) => {
    // Only chat/video weights are foreground engines. Image models are started
    // by the drawing helper when `generate_images` needs them.
    const model =
      [engine.lastModel, ...engine.models.map((row) => row.id)].find(
        (id) =>
          Boolean(id) &&
          !isImageModel(engine.models.find((row) => row.id === id)),
      ) ?? null;
    if (!model) {
      if (engine.models.length === 0) {
        toast("warning", "先下载一个模型");
        openSettingsSection("models");
      } else {
        toast("warning", "这个引擎只装了图像模型，画图时会在后台自动启动");
      }
      return;
    }
    setBusy(`start:${engine.id}`);
    try {
      selectEngine(engine.id, model);
      await api.startEngine(engine.id, model);
      toast("info", `${engine.name} 正在启动`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const stop = async (engine: EngineView) => {
    setBusy(`stop:${engine.id}`);
    try {
      await api.stopEngine(engine.id);
      toast("success", `${engine.name} 已停止`);
      setConfirm(null);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const restart = async (engine: EngineView) => {
    setBusy(`restart:${engine.id}`);
    try {
      await api.restartEngine(
        engine.id,
        engine.runtime.auxiliary
          ? engine.lastModel
          : (engine.runtime.model ?? engine.lastModel),
      );
      toast("success", `${engine.name} 正在重启`);
      setConfirm(null);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const setDefault = async (engine: EngineView) => {
    try {
      await api.setDefaultEngine(engine.id);
      await refresh();
      toast("success", `${engine.name} 设为下次启动的默认引擎`);
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const openModels = (engine: EngineView, model?: string | null) => {
    selectEngine(engine.id, model ?? null);
    openSettingsSection("models");
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1120px] px-6 pb-10 pt-4">
        {/* Masthead */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[11px] border border-line text-ink3">
              <Icon name="engines" size={20} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.025em] sm:text-[24px]">
                  引擎
                </h1>
                <span className="text-[12px] text-ink3">运行时、进程与本地模型</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink3">
                <span>
                  <span className="num">{installed.length}</span> / {engines.length} 已安装
                </span>
                <span className="text-ink3/50">·</span>
                <span>
                  <span className="num">{running.length}</span> 个运行中
                </span>
                <span className="text-ink3/50">·</span>
                <span className="num">{modelCount} 个本地模型</span>
                <span className="text-ink3/50">·</span>
                <span className="font-mono">{bytes(totalBytes)}</span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
            <Button
              size="sm"
              variant="secondary"
              icon="refresh"
              loading={checking}
              onClick={() => void checkAll()}
            >
              检查更新
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon="models"
              onClick={() => openSettingsSection("models")}
            >
              模型库
            </Button>
          </div>
        </header>

        {/* Runtime summary */}
        <div className="grid grid-cols-2 gap-y-4 border-b border-line py-3.5 lg:grid-cols-4 lg:gap-y-0 lg:divide-x lg:divide-line">
          <StatCell
            label="运行时"
            value={`${installed.length}`}
            unit={`/ ${engines.length}`}
            sub={
              installed.length
                ? installed.map((engine) => engine.name).join(" · ")
                : "还没有安装 pack"
            }
          />
          <StatCell
            label="运行中"
            value={`${running.length}`}
            unit="个"
            live={running.length > 0}
            sub={
              running.length
                ? running
                    .map((engine) => (engine.runtime.auxiliary ? `${engine.name}（图像）` : engine.name))
                    .join(" · ")
                : "没有引擎在运行"
            }
          />
          <StatCell
            label="本地模型"
            value={`${modelCount}`}
            unit="个"
            sub={`${bytes(totalBytes)} 权重`}
          />
          <StatCell
            label="可用更新"
            value={`${updateCount}`}
            unit="个引擎"
            live={updateCount > 0}
            sub={updateCount > 0 ? "运行时或上游有新版" : "已是最新"}
          />
        </div>

        <section className="mt-5">
          <div className="mb-1 flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold text-ink">运行时</h2>
            <span className="text-[11px] text-ink3">
              展开引擎行，调整进程与启动参数
            </span>
          </div>
          <div className="border-t border-line">
            {engines.map((engine) => (
              <EngineRow
                key={engine.id}
                engine={engine}
                defaultEngine={defaultEngine}
                packUpdate={latestNewer(engine, packIndex)}
                upstreamRow={upstream[engine.id]}
                expanded={expanded === engine.id}
                menuOpen={menuFor === engine.id}
                menuRef={menuRef}
                busy={busy}
                onToggle={() =>
                  setExpanded((current) => (current === engine.id ? null : engine.id))
                }
                onToggleMenu={() =>
                  setMenuFor((current) => (current === engine.id ? null : engine.id))
                }
                onInstall={() => openInstall(engine)}
                onStart={() => void start(engine)}
                onStop={() => setConfirm({ kind: "stop", engine })}
                onRestart={() => setConfirm({ kind: "restart", engine })}
                onSetDefault={() => void setDefault(engine)}
                onUninstall={() => {
                  if (engine.installed) {
                    setRemoveTarget({ engine, version: engine.installed.version });
                  }
                }}
                onReveal={() => {
                  if (engine.installed) void api.revealPath(engine.installed.root);
                }}
                onExternal={() => {
                  if (engine.upstreamRepository) {
                    openExternal(`https://github.com/${engine.upstreamRepository}`);
                  }
                }}
                onLogs={() => openSettingsSection("logs")}
                onOpenModels={(model) => openModels(engine, model)}
                onSaved={async () => {
                  await refresh();
                }}
              />
            ))}
          </div>
        </section>

        {issues.length ? (
          <div className="mt-3 rounded-[10px] border border-[color-mix(in_oklab,var(--warn)_26%,transparent)] bg-[color-mix(in_oklab,var(--warn)_7%,transparent)] px-3 py-2 text-[11px] leading-5 text-warn">
            {issues.join(" · ")}
          </div>
        ) : null}
      </div>

      <PackSheet
        engine={installTarget}
        index={packIndex}
        upstream={installTarget ? upstream[installTarget.id] ?? null : null}
        tasks={packTasks}
        onClose={() => setInstallTarget(null)}
        onReload={() => {
          void loadPackIndex(true);
          void loadUpstream(true);
        }}
        onInstall={async (version) => {
          if (!installTarget) return;
          try {
            const task = await api.installPack(installTarget.id, version);
            setPackTasks((current) => [...current.filter((row) => row.id !== task.id), task]);
          } catch (error) {
            toast("error", errorMessage(error));
          }
        }}
        onCancel={(id) => void api.cancelPackInstall(id)}
        onOpenExternal={openExternal}
      />

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="卸载运行时"
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!removeTarget) return;
                try {
                  await api.removePack(removeTarget.engine.id, removeTarget.version);
                  toast("success", "运行时已卸载；模型与设置保留");
                  setRemoveTarget(null);
                  await refresh();
                  await loadPackIndex();
                } catch (error) {
                  toast("error", errorMessage(error));
                }
              }}
            >
              卸载
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          只删除 <span className="font-mono">{removeTarget?.engine.id}</span> 的运行时目录，不删除模型、
          会话或设置。卸载后这个引擎不能启动，直到重新安装。
        </p>
      </Modal>

      <Modal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === "restart" ? "重启引擎" : "停止引擎"}
        width={410}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              loading={Boolean(busy)}
              onClick={() => {
                if (!confirm) return;
                if (confirm.kind === "stop") void stop(confirm.engine);
                else void restart(confirm.engine);
              }}
            >
              {confirm?.kind === "restart" ? "重启" : "停止"}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {confirm?.kind === "restart"
            ? "重启会先停掉进程再重新加载权重，期间网关请求会失败。"
            : "停止后网关请求会失败，直到再次启动。权重与 pack 不会被删除。"}
        </p>
      </Modal>
    </div>
  );
}

function StatCell({
  label,
  value,
  unit,
  sub,
  live,
}: {
  label: string;
  value: string;
  unit: string;
  sub: string;
  live?: boolean;
}) {
  return (
    <div className="min-w-0 pl-0 pr-4 even:pl-4 even:pr-0 lg:px-4 lg:first:pl-0 lg:last:pr-0">
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink3">
        {label}
        {live ? (
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--good)" }} />
        ) : null}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="num text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">
          {value}
        </span>
        <span className="text-[11px] text-ink3">{unit}</span>
      </div>
      <div className="mt-1 truncate text-[10.5px] text-ink3" title={sub}>
        {sub}
      </div>
    </div>
  );
}

function EngineRow({
  engine,
  defaultEngine,
  packUpdate,
  upstreamRow,
  expanded,
  menuOpen,
  menuRef,
  busy,
  onToggle,
  onToggleMenu,
  onInstall,
  onStart,
  onStop,
  onRestart,
  onSetDefault,
  onUninstall,
  onReveal,
  onExternal,
  onLogs,
  onOpenModels,
  onSaved,
}: {
  engine: EngineView;
  defaultEngine: string | null;
  packUpdate: string | null;
  upstreamRow: UpstreamStatus | undefined;
  expanded: boolean;
  menuOpen: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  busy: string | null;
  onToggle: () => void;
  onToggleMenu: () => void;
  onInstall: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onSetDefault: () => void;
  onUninstall: () => void;
  onReveal: () => void;
  onExternal: () => void;
  onLogs: () => void;
  onOpenModels: (model?: string | null) => void;
  onSaved: () => Promise<void>;
}) {
  const runtime = engine.runtime;
  const running = runtimeRunning(runtime);
  const tone = runtimeTone(runtime.state);
  const upstreamUpdate = upstreamNewer(engine, upstreamRow);
  const packIsHeadline =
    Boolean(packUpdate) &&
    (!upstreamUpdate || compareVersion(packUpdate!, upstreamUpdate.version) >= 0);
  const localBytes = engine.models.reduce((sum, model) => sum + model.bytes, 0);
  const defaultIsHere = Boolean(defaultEngine) && defaultEngine === engine.id;
  const menuAction = (action: () => void) => () => {
    onToggleMenu();
    action();
  };

  return (
    <article className={cx("relative border-b border-line", menuOpen && "z-20")}>
      <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:gap-4">
        <EngineMark
          engine={engine.id}
          accent={engine.accent}
          size={38}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[14.5px] font-semibold tracking-[-0.01em] text-ink">
              {engine.name}
            </h3>
            <span className="font-mono text-[11px] text-ink3">
              {engine.installed ? `v${engine.installed.version}` : "未安装"}
            </span>
            {defaultIsHere ? (
              <Pill className="h-[18px] px-1.5 text-[9.5px]">默认</Pill>
            ) : null}
            {engine.installed ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink2">
                {running ? (
                  <PulseDot
                    color={tone.color}
                    size={5}
                    active={runtime.state === "ready"}
                  />
                ) : (
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: tone.color }}
                  />
                )}
                {runtime.auxiliary ? `图像服务 · ${tone.label}` : tone.label}
              </span>
            ) : null}
            {packIsHeadline && packUpdate ? (
              <button
                type="button"
                onClick={onInstall}
                title={
                  upstreamUpdate
                    ? `上游 ${upstreamUpdate.version}；pack 归档 v${packUpdate}`
                    : undefined
                }
                className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent transition-colors hover:brightness-95"
              >
                pack v{packUpdate} 可更新
              </button>
            ) : upstreamUpdate ? (
              <button
                type="button"
                onClick={onInstall}
                title={`上游 ${upstreamUpdate.version}；打开运行时面板查看安装选项`}
                className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent transition-colors hover:brightness-95"
              >
                上游 v{upstreamUpdate.version}
              </button>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-2 text-[12px] leading-[1.55] text-ink2">
            {engine.summary}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink3">
            <span>{engine.license ?? "—"}</span>
            <span className="text-ink3/50">·</span>
            <span>{engine.switchMode === "hot" ? "热切换模型" : "重启换模型"}</span>
            <span className="text-ink3/50">·</span>
            <span>
              {engine.installed
                ? `${engine.models.length} 个模型 · ${bytes(localBytes)}`
                : "未下载运行时"}
            </span>
            <span className="text-ink3/50">·</span>
            <span className="font-mono">
              {running && runtime.port
                ? `127.0.0.1:${runtime.port}`
                : `端口 ${engine.configuredPort ?? engine.defaultPort}`}
            </span>
            {upstreamRow?.error ? (
              <>
                <span className="text-ink3/50">·</span>
                <span className="text-warn" title={`上游检查失败：${upstreamRow.error}`}>
                  上游检查失败
                </span>
              </>
            ) : null}
          </div>
          {running ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink3">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-ink2">
                <Icon name="chip" size={11} className="shrink-0" />
                <span className="truncate">
                  {runtime.auxiliary
                    ? "图像辅助进程"
                    : runtime.model
                      ? displayModel(runtime.model)
                      : "未加载模型"}
                </span>
              </span>
              {runtime.startedAt ? (
                <span className="num">已运行 {uptime(runtime.startedAt)}</span>
              ) : null}
              {runtime.memoryBytes ? (
                <span className="num">内存 {memory(runtime.memoryBytes)}</span>
              ) : null}
              {runtime.activeRequests != null ? (
                <span className="num">
                  {runtime.activeRequests} 个请求
                  {runtime.waitingRequests ? ` · ${runtime.waitingRequests} 排队` : ""}
                </span>
              ) : null}
              {runtime.contextWindow && runtime.contextTokens != null ? (
                <span className="num">
                  上下文 {Math.round((runtime.contextTokens / runtime.contextWindow) * 100)}%
                </span>
              ) : null}
              <LiveRate runtime={runtime} />
            </div>
          ) : null}
          {runtime.error && (runtime.state === "failed" || runtime.state === "unreachable") ? (
            <div className="mt-1 line-clamp-2 text-[10.5px] leading-4 text-bad">
              {runtime.error}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-start">
          {engine.installed ? (
            <>
              <Button
                size="xs"
                variant={running ? "danger" : "soft"}
                icon={running ? "stop" : "play"}
                loading={
                  busy === `start:${engine.id}` ||
                  busy === `stop:${engine.id}` ||
                  busy === `restart:${engine.id}`
                }
                onClick={running ? onStop : onStart}
              >
                {running ? "停止" : "启动"}
              </Button>
              <Button
                size="xs"
                variant={expanded ? "secondary" : "ghost"}
                icon="sliders"
                onClick={onToggle}
              >
                {expanded ? "收起" : "配置"}
              </Button>
              <div className="relative" ref={menuOpen ? menuRef : undefined}>
                <IconButton
                  size="iconXs"
                  variant="secondary"
                  icon="more"
                  label="更多"
                  onClick={onToggleMenu}
                />
                <Popover
                  open={menuOpen}
                  className="absolute right-0 top-[30px] z-30 w-[186px]"
                >
                  <MenuItem icon="play" label="启动" onClick={menuAction(onStart)} />
                  <MenuItem icon="stop" label="停止" onClick={menuAction(onStop)} />
                  <MenuItem icon="refresh" label="重启" onClick={menuAction(onRestart)} />
                  <MenuDivider />
                  <MenuItem icon="pin" label="设为默认" onClick={menuAction(onSetDefault)} />
                  <MenuItem
                    icon="download"
                    label="安装 / 更新运行时…"
                    onClick={menuAction(onInstall)}
                  />
                  <MenuItem
                    icon="models"
                    label="打开模型库"
                    onClick={menuAction(() => onOpenModels(null))}
                  />
                  {engine.installed?.removable ? (
                    <MenuItem
                      icon="trash"
                      label="卸载运行时…"
                      danger
                      onClick={menuAction(onUninstall)}
                    />
                  ) : null}
                  <MenuItem icon="folder" label="显示 pack" onClick={menuAction(onReveal)} />
                  <MenuItem icon="external" label="上游仓库" onClick={menuAction(onExternal)} />
                  <MenuItem icon="logs" label="查看日志" onClick={menuAction(onLogs)} />
                </Popover>
              </div>
            </>
          ) : (
            <Button size="xs" variant="primary" icon="download" onClick={onInstall}>
              下载运行时
            </Button>
          )}
        </div>
      </div>

      {expanded && engine.installed ? (
        <EngineDetail
          engine={engine}
          packUpdate={packUpdate}
          upstreamRow={upstreamRow}
          onInstall={onInstall}
          onUninstall={onUninstall}
          onReveal={onReveal}
          onExternal={onExternal}
          onOpenModels={onOpenModels}
          onSaved={onSaved}
        />
      ) : null}
    </article>
  );
}

function LiveRate({ runtime }: { runtime: EngineView["runtime"] }) {
  const live = runtime.throughput?.liveDecodeTps ?? null;
  if (!live || live <= 0) return null;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-accent">
      <PulseDot color="var(--accent)" size={4} active />
      {compact(live)} tok/s
    </span>
  );
}

function EngineDetail({
  engine,
  packUpdate,
  upstreamRow,
  onInstall,
  onUninstall,
  onReveal,
  onExternal,
  onOpenModels,
  onSaved,
}: {
  engine: EngineView;
  packUpdate: string | null;
  upstreamRow: UpstreamStatus | undefined;
  onInstall: () => void;
  onUninstall: () => void;
  onReveal: () => void;
  onExternal: () => void;
  onOpenModels: (model?: string | null) => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useApp((state) => state.toast);
  const [tuning, setTuning] = useState<Tuning>(engine.tuning ?? {});
  const [port, setPort] = useState(String(engine.configuredPort ?? engine.defaultPort));
  const [autoStart, setAutoStart] = useState(engine.autoStart);
  const [enabled, setEnabled] = useState(engine.enabled);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => tuningGroups(engine.id), [engine.id]);

  const resolvedPort = Number(port) || engine.defaultPort;
  const signature = JSON.stringify({
    tuning,
    port: resolvedPort,
    autoStart,
    enabled,
  });
  const [baseline, setBaseline] = useState(signature);
  const dirty = signature !== baseline;

  const upstreamUpdate = upstreamNewer(engine, upstreamRow);
  const recentModels = useMemo(
    () => [...engine.models].sort((left, right) => right.modified - left.modified).slice(0, 4),
    [engine.models],
  );
  const capabilityCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of engine.models) {
      for (const capability of model.capabilities) {
        const label = CAPABILITY_LABELS[capability];
        if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries());
  }, [engine.models]);

  const applyResult = (result: EngineView) => {
    const nextTuning = result.tuning ?? {};
    const nextPort = result.configuredPort ?? result.defaultPort;
    setTuning(nextTuning);
    setPort(String(nextPort));
    setAutoStart(result.autoStart);
    setEnabled(result.enabled);
    setBaseline(
      JSON.stringify({
        tuning: nextTuning,
        port: nextPort,
        autoStart: result.autoStart,
        enabled: result.enabled,
      }),
    );
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await api.updateEngineConfig({
        engine: engine.id,
        enabled,
        autoStart,
        port: resolvedPort,
        tuning,
      });
      applyResult(result);
      toast("success", "引擎配置已保存，下次启动生效");
      await onSaved();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      const result = await api.updateEngineConfig({
        engine: engine.id,
        enabled,
        autoStart,
        port: resolvedPort,
        tuning: {},
      });
      applyResult(result);
      toast("success", "启动参数已恢复推荐默认值");
      await onSaved();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-line pb-5 pt-4 sm:ml-[54px]">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
        <section>
          <DetailHeading title="进程" meta="保存后下次启动生效" />
          <div className="divide-y divide-line/60">
            <ConfigRow
              title="启用"
              detail="关闭后不会出现在选择与自动启动里"
              control={
                <Switch checked={enabled} onChange={setEnabled} label="启用" />
              }
            />
            <ConfigRow
              title="自动启动"
              detail="应用启动时拉起这个引擎"
              control={
                <Switch checked={autoStart} onChange={setAutoStart} label="自动启动" />
              }
            />
            <ConfigRow
              title="首选端口"
              detail={`默认 ${engine.defaultPort}，端口冲突时自动顺延`}
              control={
                <Input
                  value={port}
                  onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))}
                  className="!h-[30px] !w-[80px] text-right font-mono text-[11px]"
                />
              }
            />
          </div>

          <section className="mt-5">
            <DetailHeading
              title="本地模型"
              meta={`${engine.models.length} 个 · ${bytes(
                engine.models.reduce((sum, model) => sum + model.bytes, 0),
              )}`}
              action={
                <Button
                  size="xs"
                  variant="ghost"
                  icon="chevronRight"
                  onClick={() => onOpenModels(null)}
                >
                  管理
                </Button>
              }
            />
            {engine.models.length ? (
              <>
                <div className="flex flex-wrap gap-1">
                  {capabilityCounts.map(([label, count]) => (
                    <span
                      key={label}
                      className="inline-flex h-[20px] items-center rounded-full border border-line px-1.5 text-[9.5px] text-ink3"
                    >
                      {label} {count}
                    </span>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {recentModels.map((model) => (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => onOpenModels(model.id)}
                      className="flex min-w-0 items-center gap-2 rounded-[7px] border border-line px-2 py-1.5 text-left transition-colors hover:bg-well/50"
                    >
                      <FamilyMark id={model.id} hint={model.family} size={18} />
                      <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink2">
                        {displayModel(model.id)}
                      </span>
                      {model.quantization ? (
                        <span className="shrink-0 font-mono text-[8.5px] text-ink3">
                          {model.quantization}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                {engine.models.length > recentModels.length ? (
                  <button
                    type="button"
                    onClick={() => onOpenModels(null)}
                    className="mt-1.5 text-[10px] text-ink3 transition-colors hover:text-ink"
                  >
                    还有 {engine.models.length - recentModels.length} 个模型 →
                  </button>
                ) : null}
              </>
            ) : (
              <div className="border-t border-line/60 py-4 text-[10.5px] leading-4 text-ink3">
                还没有权重。去模型库下载一个，或从下面的运行时面板检查更新。
              </div>
            )}
          </section>
        </section>

        <section>
          <DetailHeading title="启动参数" meta="留空交给引擎默认值" />
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.title}>
                <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                  {group.title}
                </div>
                <div className="mt-0.5 divide-y divide-line/60">
                  {group.rows.map((row) => (
                    <ConfigField
                      key={row.key}
                      row={row}
                      tuning={tuning}
                      onChange={(patch) =>
                        setTuning((current) => ({ ...current, ...patch }))
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] leading-4 text-ink3">
            这些是进程级参数，换模型或重启后生效。上下文窗口、思考预算等属于权重的参数，
            在模型库的模型详情里按模型设置。
          </p>
        </section>
      </div>

      <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas/95 pb-2 pt-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink3">
          <span>运行时</span>
          <span className="font-mono text-ink2">v{engine.installed?.version ?? "—"}</span>
          <span className="text-ink3/50">·</span>
          <span>{engine.installed?.source ?? "—"}</span>
          {packUpdate ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="text-accent">pack v{packUpdate} 可用</span>
            </>
          ) : null}
          {upstreamUpdate ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="text-accent">上游 v{upstreamUpdate.version}</span>
            </>
          ) : null}
          <span className="text-ink3/50">·</span>
          <span>保存后下次启动生效</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {dirty ? (
            <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              未保存
            </span>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void reset()}
          >
            恢复参数默认
          </Button>
          <Button
            size="xs"
            variant="primary"
            loading={busy}
            disabled={!dirty}
            onClick={() => void save()}
          >
            保存
          </Button>
          <Button size="xs" variant="secondary" icon="download" onClick={onInstall}>
            {packUpdate || upstreamUpdate ? "安装更新" : "运行时版本"}
          </Button>
          <Button size="xs" variant="ghost" icon="folder" onClick={onReveal}>
            pack
          </Button>
          <Button
            size="xs"
            variant="ghost"
            icon="external"
            disabled={!engine.upstreamRepository}
            onClick={onExternal}
          >
            上游
          </Button>
          {engine.installed?.removable ? (
            <Button size="xs" variant="danger" icon="trash" onClick={onUninstall}>
              卸载
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DetailHeading({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-ink3">
        {title}
      </span>
      {meta ? <span className="text-[9.5px] text-ink3">{meta}</span> : null}
      {action ? <span className="ml-auto">{action}</span> : null}
    </div>
  );
}

function ConfigRow({
  title,
  detail,
  control,
}: {
  title: string;
  detail: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

interface TuningRow {
  key: keyof Tuning;
  title: string;
  detail: string;
  type: "bool" | "text" | "number";
  placeholder?: string;
}

interface TuningGroup {
  title: string;
  rows: TuningRow[];
}

function tuningGroups(engine: string): TuningGroup[] {
  const groups: TuningGroup[] = [];
  if (engine === "splash") {
    groups.push({
      title: "加速与内存",
      rows: [
        { key: "dflash", title: "DFlash2 草稿", detail: "随主模型一起解析；关闭后没有投机加速", type: "bool" },
        { key: "pleSsdOffload", title: "PLE 表流式读取", detail: "把几十 GB 的 n-gram 表留在 SSD", type: "bool" },
        { key: "pleMemory", title: "PLE 内存预算", detail: "例如 2G；留空跟随开关", type: "text", placeholder: "2G" },
        { key: "maxMemory", title: "最大内存", detail: "例如 24G", type: "text", placeholder: "24G" },
        { key: "idleReleaseOff", title: "常驻权重", detail: "空闲时不释放权重", type: "bool" },
      ],
    });
    groups.push({
      title: "上下文与视觉",
      rows: [
        { key: "maxContext", title: "最大上下文", detail: "例如 256K", type: "text", placeholder: "256K" },
        { key: "languageOnly", title: "仅语言", detail: "跳过视觉装配", type: "bool" },
      ],
    });
  }
  if (engine === "mtplx") {
    groups.push({
      title: "投机解码",
      rows: [
        { key: "mtp", title: "MTP", detail: "关闭后退化为普通 AR", type: "bool" },
        { key: "loadMtp", title: "预加载 MTP 头", detail: "首个请求不必再等头部加载", type: "bool" },
        { key: "mtpQuantBits", title: "MTP 量化位数", detail: "例如 4；留空跟随引擎", type: "number", placeholder: "4" },
      ],
    });
  }
  if (engine === "mlx-serve") {
    groups.push({
      title: "投机解码",
      rows: [
        { key: "mtp", title: "MTP", detail: "引擎支持的模型才生效", type: "bool" },
      ],
    });
  }
  groups.push({
    title: "缓存与附加",
    rows: [
      { key: "prefixCacheDiskGb", title: "落盘前缀缓存", detail: "GB；0 关闭，留空跟随引擎", type: "number", placeholder: "20" },
      { key: "extraArguments", title: "附加参数", detail: "按 shell 规则分词，直接追加到启动命令", type: "text", placeholder: "--flag value" },
    ],
  });
  return groups;
}

function ConfigField({
  row,
  tuning,
  onChange,
}: {
  row: TuningRow;
  tuning: Tuning;
  onChange: (patch: Partial<Tuning>) => void;
}) {
  if (row.type === "bool") {
    return (
      <ConfigRow
        title={row.title}
        detail={row.detail}
        control={
          <Switch
            checked={tuning[row.key] === true}
            onChange={(next) => onChange({ [row.key]: next } as Partial<Tuning>)}
            label={row.title}
          />
        }
      />
    );
  }
  const value = tuning[row.key];
  const wide = row.key === "extraArguments";
  const input = (
    <Input
      type={row.type === "number" ? "number" : "text"}
      value={value === null || value === undefined ? "" : String(value)}
      placeholder={row.placeholder}
      onChange={(event) => {
        const raw = event.target.value;
        if (row.type === "number") {
          onChange({ [row.key]: raw === "" ? null : Number(raw) } as Partial<Tuning>);
        } else {
          onChange({ [row.key]: raw === "" ? null : raw } as Partial<Tuning>);
        }
      }}
      className={
        wide
          ? "mt-1.5 !h-[30px] w-full font-mono text-[11px]"
          : "!h-[30px] !w-[120px] text-right font-mono text-[11px]"
      }
    />
  );
  if (wide) {
    return (
      <div className="py-2.5">
        <div className="text-[11.5px] font-medium text-ink2">{row.title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{row.detail}</div>
        {input}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{row.title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{row.detail}</div>
      </div>
      <div className="shrink-0">{input}</div>
    </div>
  );
}

function upstreamNewer(
  engine: EngineView,
  status: UpstreamStatus | undefined,
): UpstreamStatus["latest"] {
  if (!engine.installed || !status || status.status !== "update" || !status.latest) {
    return null;
  }
  return compareVersion(status.latest.version, engine.installed.version) > 0
    ? status.latest
    : null;
}

function latestNewer(engine: EngineView, index: PackIndexView | null): string | null {
  if (!engine.installed || !index) return null;
  const latest = index.engines[engine.id]?.[0]?.version;
  if (!latest) return null;
  return compareVersion(latest, engine.installed.version) > 0 ? latest : null;
}

function compareVersion(left: string, right: string): number {
  const parts = (value: string) =>
    value
      .split(/[^0-9A-Za-z]+/)
      .filter(Boolean)
      .map((part) => {
        const number = Number(part);
        return Number.isNaN(number) ? part.toLowerCase() : number;
      });
  const a = parts(left);
  const b = parts(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const one = a[index] ?? 0;
    const two = b[index] ?? 0;
    if (one === two) continue;
    if (typeof one === "number" && typeof two === "number") return one - two;
    return String(one).localeCompare(String(two));
  }
  return 0;
}

function PackSheet({
  engine,
  index,
  upstream,
  tasks,
  onClose,
  onReload,
  onInstall,
  onCancel,
  onOpenExternal,
}: {
  engine: EngineView | null;
  index: PackIndexView | null;
  upstream: UpstreamStatus | null;
  tasks: PackTaskView[];
  onClose: () => void;
  onReload: () => void;
  onInstall: (version: string) => Promise<void>;
  onCancel: (id: string) => void;
  onOpenExternal: (url: string) => void;
}) {
  const releases = engine && index ? index.engines[engine.id] ?? [] : [];
  const installed = new Set(
    engine?.installedVersions.map((pack) => pack.version) ?? [],
  );
  const latestIndex = releases[0]?.version ?? null;
  const upstreamOnly = Boolean(
    engine?.installed &&
      upstream?.latest &&
      compareVersion(upstream.latest.version, engine.installed.version) > 0 &&
      (!latestIndex || compareVersion(upstream.latest.version, latestIndex) > 0),
  );
  const [selected, setSelected] = useState("");
  const [starting, setStarting] = useState(false);
  const active = tasks.find(
    (task) =>
      task.engine === engine?.id &&
      ["waiting", "downloading", "verifying", "extracting"].includes(task.state),
  );
  const selectedTask = tasks.find(
    (task) => task.engine === engine?.id && task.version === selected,
  );
  const noInstallable = releases.every((row) => installed.has(row.version));
  const upstreamPage = upstream?.latest?.pageUrl ?? null;
  // 打开面板会强制刷新索引；只有版本集合或已安装集合变化时才重置选择，
  // 否则一次异步刷新会把用户刚点中的版本顶回去。
  const releaseKey = releases.map((row) => row.version).join(",");
  const installedKey = Array.from(installed).sort().join(",");

  useEffect(() => {
    if (!engine) return;
    const next = releases.find((row) => !installed.has(row.version));
    setSelected(next?.version ?? releases[0]?.version ?? "");
  }, [engine?.id, releaseKey, installedKey]);

  if (!engine) return null;
  return (
    <Modal
      open={Boolean(engine)}
      onClose={onClose}
      title={`${engine.name} 运行时`}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
          <Button variant="ghost" icon="refresh" onClick={onReload}>
            重新检查
          </Button>
          {active ? (
            <Button variant="danger" onClick={() => onCancel(active.id)}>
              取消安装
            </Button>
          ) : upstreamOnly && noInstallable && upstreamPage ? (
            <Button
              variant="primary"
              icon="external"
              onClick={() => onOpenExternal(upstreamPage)}
            >
              查看上游 v{upstream?.latest?.version}
            </Button>
          ) : (
            <Button
              variant="primary"
              icon="download"
              loading={starting}
              disabled={!selected || !index?.available || installed.has(selected)}
              onClick={async () => {
                if (!selected) return;
                setStarting(true);
                try {
                  await onInstall(selected);
                } finally {
                  setStarting(false);
                }
              }}
            >
              {installed.has(selected) ? "已安装" : "安装"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-[9px] border border-line bg-well/50 px-3 py-2 text-[10px] leading-4 text-ink3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Icon name="folder" size={11} />
            <span>索引来源：</span>
            <span className="min-w-0 selectable break-all font-mono">
              {index?.source ?? "读取中…"}
            </span>
            {index?.updatedAt ? (
              <span className="num ml-auto shrink-0">
                {new Date(index.updatedAt * 1000).toLocaleString(undefined, {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            ) : null}
          </div>
          {index?.sourceNote ? (
            <p className="mt-1 text-warn">{index.sourceNote}</p>
          ) : null}
          <p className="mt-1">
            归档先校验 SHA-256 再解包；安装写入支持目录的 engines/{engine.id}/&lt;version&gt;。
            pack 不随应用打包。
          </p>
        </div>

        {index?.error ? (
          <div className="rounded-[9px] border border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_8%,transparent)] px-3 py-2 text-[10.5px] leading-4 text-warn">
            {index.error}
          </div>
        ) : null}

        {upstream ? (
          <div className="rounded-[9px] border border-line bg-well/40 px-3 py-2.5">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold text-ink">GitHub 上游</span>
                  {upstream.latest ? (
                    <>
                      <span className="font-mono text-[11px] text-ink">
                        v{upstream.latest.version}
                      </span>
                      {upstream.latest.prerelease ? (
                        <Pill tone="warn" className="h-[17px] px-1.5 text-[8.5px]">
                          预发布
                        </Pill>
                      ) : null}
                      {upstream.status === "update" ? (
                        <Pill tone="accent" className="h-[17px] px-1.5 text-[8.5px]">
                          比已装新
                        </Pill>
                      ) : upstream.status === "current" ? (
                        <Pill tone="accent" className="h-[17px] px-1.5 text-[8.5px]">
                          已最新
                        </Pill>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-[10px] text-ink3">没有读到发布记录</span>
                  )}
                </div>
                {upstream.latest?.title ? (
                  <div className="mt-0.5 truncate text-[10px] text-ink3">
                    {upstream.latest.title}
                  </div>
                ) : null}
                <div className="mt-0.5 text-[9.5px] leading-4 text-ink3">
                  {upstreamOnly ? (
                    <span className="text-warn">
                      上游 v{upstream.latest?.version} 还没有配套 pack 归档，应用内暂不能安装；
                      可先查看 Release，等 flashCat 更新 pack 索引后再安装。
                    </span>
                  ) : (
                    <>
                      上游只做版本比对；应用内安装仍使用 pack 索引归档。
                      {upstream.cached ? "（缓存结果）" : ""}
                    </>
                  )}
                </div>
                {upstream.error ? (
                  <div className="mt-1 text-[9.5px] leading-4 text-warn">
                    {upstream.error}
                  </div>
                ) : null}
              </div>
              {upstream.latest?.pageUrl ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="external"
                  onClick={() => onOpenExternal(upstream.latest!.pageUrl)}
                >
                  Release
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {engine.installedVersions.length ? (
          <div>
            <div className="mb-1 text-[10.5px] font-medium text-ink3">已安装</div>
            <div className="flex flex-wrap gap-1">
              {engine.installedVersions.map((pack) => (
                <span
                  key={`${pack.root}-${pack.version}`}
                  className="inline-flex h-[22px] items-center gap-1 rounded-full border border-line bg-well px-2 font-mono text-[9.5px] text-ink2"
                >
                  v{pack.version}
                  <span className="text-ink3">{pack.source}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[10.5px] font-medium text-ink3">可安装版本</span>
            <span className="font-mono text-[9.5px] text-ink3">{releases.length} 个</span>
          </div>
          <div className="max-h-[300px] space-y-1 overflow-y-auto pr-1">
            {releases.length === 0 ? (
              <div className="rounded-[9px] border border-dashed border-line px-3 py-6 text-center text-[10.5px] text-ink3">
                索引里没有这个引擎的归档。
              </div>
            ) : (
              releases.map((release) => {
                const isInstalled = installed.has(release.version);
                return (
                  <button
                    key={release.version}
                    type="button"
                    onClick={() => setSelected(release.version)}
                    className={[
                      "flex w-full items-center gap-3 rounded-[9px] border px-3 py-2 text-left transition-colors",
                      selected === release.version
                        ? "border-accent-line bg-accent-soft"
                        : "border-line hover:border-line-strong",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                        selected === release.version
                          ? "border-accent bg-accent text-on-accent"
                          : "border-line-strong",
                      ].join(" ")}
                    >
                      {selected === release.version ? (
                        <Icon name="check" size={8} strokeWidth={3} />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11.5px] font-medium text-ink">
                          v{release.version}
                        </span>
                        {isInstalled ? (
                          <Pill tone="neutral" className="h-[17px] px-1.5 text-[8.5px]">
                            已安装
                          </Pill>
                        ) : null}
                        {release.version === releases[0]?.version ? (
                          <Pill tone="accent" className="h-[17px] px-1.5 text-[8.5px]">
                            {upstreamOnly ? "索引最新" : "最新"}
                          </Pill>
                        ) : null}
                        {release.minMacos ? (
                          <span className="text-[9px] text-ink3">
                            macOS {release.minMacos}+
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex items-center gap-2 text-[9.5px] text-ink3">
                        <span className="font-mono">{bytes(release.bytes)}</span>
                        {release.notes ? (
                          <span className="truncate">{release.notes}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {selectedTask ? (
          <div className="rounded-[9px] border border-line bg-well/50 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] text-ink3">
              <span>{selectedTask.phase || selectedTask.state}</span>
              <span className="font-mono">
                {selectedTask.total > 0
                  ? `${Math.round((selectedTask.received / selectedTask.total) * 100)}%`
                  : ""}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]">
              <div
                className="h-full rounded-full bg-accent-fill transition-[width] duration-200"
                style={{
                  width: `${
                    selectedTask.total > 0
                      ? Math.min(100, (selectedTask.received / selectedTask.total) * 100)
                      : 4
                  }%`,
                }}
              />
            </div>
            {selectedTask.error ? (
              <div className="mt-1 text-[9.5px] text-bad">{selectedTask.error}</div>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
