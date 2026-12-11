// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";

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
import i18n from "../i18n";

const CAPABILITY_LABEL_KEYS: Record<string, string> = {
  chat: "engines.capabilityChat",
  vision: "engines.capabilityVision",
  image: "engines.capabilityImage",
  video: "engines.capabilityVideo",
  speech: "engines.capabilitySpeech",
  audio: "engines.capabilityAudio",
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
      return { color: "var(--good)", label: i18n.t("engines.statusRunning") };
    case "starting":
    case "loading":
      return { color: "var(--warn)", label: stateLabel(state) };
    case "unreachable":
    case "failed":
      return { color: "var(--bad)", label: stateLabel(state) };
    default:
      return { color: "var(--ink3)", label: i18n.t("engines.statusStopped") };
  }
}

export function EnginesPage() {
  const { t } = useTranslation();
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
        toast("success", t("engines.packInstalled", { engine: task.engine, version: task.version }));
        void refresh();
        void loadPackIndex();
      } else if (task.state === "failed") {
        toast("error", task.error ?? t("engines.installFailed"));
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
        toast("warning", t("engines.downloadModelFirst"));
        openSettingsSection("models");
      } else {
        toast("warning", t("engines.imageOnlyNotice"));
      }
      return;
    }
    setBusy(`start:${engine.id}`);
    try {
      selectEngine(engine.id, model);
      await api.startEngine(engine.id, model);
      toast("info", t("engines.startingToast", { name: engine.name }));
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
      toast("success", t("engines.stoppedToast", { name: engine.name }));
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
      toast("success", t("engines.restartingToast", { name: engine.name }));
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
      toast("success", t("engines.defaultSetToast", { name: engine.name }));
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
                  {t("engines.title")}
                </h1>
                <span className="text-[12px] text-ink3">{t("engines.subtitle")}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink3">
                <span>
                  <span className="num">{installed.length}</span> / {engines.length} {t("engines.installedCount")}
                </span>
                <span className="text-ink3/50">·</span>
                <span>
                  <span className="num">{running.length}</span> {t("engines.runningCount")}
                </span>
                <span className="text-ink3/50">·</span>
                <span className="num">{modelCount} {t("engines.localModelCount")}</span>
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
              {t("engines.checkUpdates")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon="models"
              onClick={() => openSettingsSection("models")}
            >
              {t("engines.modelLibrary")}
            </Button>
          </div>
        </header>

        {/* Runtime summary */}
        <div className="grid grid-cols-2 gap-y-4 border-b border-line py-3.5 lg:grid-cols-4 lg:gap-y-0 lg:divide-x lg:divide-line">
          <StatCell
            label={t("engines.runtime")}
            value={`${installed.length}`}
            unit={`/ ${engines.length}`}
            sub={
              installed.length
                ? installed.map((engine) => engine.name).join(" · ")
                : t("engines.noPackInstalled")
            }
          />
          <StatCell
            label={t("engines.running")}
            value={`${running.length}`}
            unit={t("engines.unitCount")}
            live={running.length > 0}
            sub={
              running.length
                ? running
                    .map((engine) => (engine.runtime.auxiliary ? `${engine.name}${t("engines.imageSuffix")}` : engine.name))
                    .join(" · ")
                : t("engines.noRunningEngines")
            }
          />
          <StatCell
            label={t("engines.localModels")}
            value={`${modelCount}`}
            unit={t("engines.unitCount")}
            sub={`${bytes(totalBytes)} ${t("engines.weights")}`}
          />
          <StatCell
            label={t("engines.availableUpdates")}
            value={`${updateCount}`}
            unit={t("engines.unitEngines")}
            live={updateCount > 0}
            sub={updateCount > 0 ? t("engines.updatesAvailable") : t("engines.allUpToDate")}
          />
        </div>

        <section className="mt-5">
          <div className="mb-1 flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold text-ink">{t("engines.runtime")}</h2>
            <span className="text-[11px] text-ink3">
              {t("engines.runtimeHint")}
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
        title={t("engines.uninstallRuntimeTitle")}
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              {t("engines.cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!removeTarget) return;
                try {
                  await api.removePack(removeTarget.engine.id, removeTarget.version);
                  toast("success", t("engines.uninstallToast"));
                  setRemoveTarget(null);
                  await refresh();
                  await loadPackIndex();
                } catch (error) {
                  toast("error", errorMessage(error));
                }
              }}
            >
              {t("engines.uninstall")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {t("engines.removeConfirm", { id: removeTarget?.engine.id })}
        </p>
      </Modal>

      <Modal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === "restart" ? t("engines.restartEngineTitle") : t("engines.stopEngineTitle")}
        width={410}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t("engines.cancel")}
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
              {confirm?.kind === "restart" ? t("engines.restart") : t("engines.stop")}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {confirm?.kind === "restart"
            ? t("engines.restartWarning")
            : t("engines.stopWarning")}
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
  const { t } = useTranslation();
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
              {engine.installed ? `v${engine.installed.version}` : t("engines.notInstalled")}
            </span>
            {defaultIsHere ? (
              <Pill className="h-[18px] px-1.5 text-[9.5px]">{t("engines.defaultPill")}</Pill>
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
                {runtime.auxiliary ? `${t("engines.imageService")} · ${tone.label}` : tone.label}
              </span>
            ) : null}
            {packIsHeadline && packUpdate ? (
              <button
                type="button"
                onClick={onInstall}
                title={
                  upstreamUpdate
                    ? t("engines.updateTitleBoth", { version: upstreamUpdate.version, pack: packUpdate })
                    : undefined
                }
                className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent transition-colors hover:brightness-95"
              >
                {t("engines.packUpdateBadge", { version: packUpdate })}
              </button>
            ) : upstreamUpdate ? (
              <button
                type="button"
                onClick={onInstall}
                title={t("engines.upstreamTitle", { version: upstreamUpdate.version })}
                className="rounded-full border border-accent-line bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent transition-colors hover:brightness-95"
              >
                {t("engines.upstreamBadge", { version: upstreamUpdate.version })}
              </button>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-2 text-[12px] leading-[1.55] text-ink2">
            {engine.summary}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink3">
            <span>{engine.license ?? "—"}</span>
            <span className="text-ink3/50">·</span>
            <span>{engine.switchMode === "hot" ? t("engines.hotSwitch") : t("engines.restartSwitch")}</span>
            <span className="text-ink3/50">·</span>
            <span>
              {engine.installed
                ? t("engines.modelsBytes", { count: engine.models.length, bytes: bytes(localBytes) })
                : t("engines.runtimeNotDownloaded")}
            </span>
            <span className="text-ink3/50">·</span>
            <span className="font-mono">
              {running && runtime.port
                ? `127.0.0.1:${runtime.port}`
                : t("engines.portLabel", { port: engine.configuredPort ?? engine.defaultPort })}
            </span>
            {upstreamRow?.error ? (
              <>
                <span className="text-ink3/50">·</span>
                <span className="text-warn" title={t("engines.upstreamCheckFailedTitle", { error: upstreamRow.error })}>
                  {t("engines.upstreamCheckFailed")}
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
                    ? t("engines.imageHelper")
                    : runtime.model
                      ? displayModel(runtime.model)
                      : t("engines.noModelLoaded")}
                </span>
              </span>
              {runtime.startedAt ? (
                <span className="num">{t("engines.uptimeLabel", { uptime: uptime(runtime.startedAt) })}</span>
              ) : null}
              {runtime.memoryBytes ? (
                <span className="num">{t("engines.memoryLabel", { memory: memory(runtime.memoryBytes) })}</span>
              ) : null}
              {runtime.activeRequests != null ? (
                <span className="num">
                  {runtime.activeRequests} {t("engines.requestCount")}
                  {runtime.waitingRequests ? ` · ${t("engines.queuedCount", { count: runtime.waitingRequests })}` : ""}
                </span>
              ) : null}
              {runtime.contextWindow && runtime.contextTokens != null ? (
                <span className="num">
                  {t("engines.contextUsage", { percent: Math.round((runtime.contextTokens / runtime.contextWindow) * 100) })}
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
                {running ? t("engines.stop") : t("engines.start")}
              </Button>
              <Button
                size="xs"
                variant={expanded ? "secondary" : "ghost"}
                icon="sliders"
                onClick={onToggle}
              >
                {expanded ? t("engines.collapse") : t("engines.configure")}
              </Button>
              <div className="relative" ref={menuOpen ? menuRef : undefined}>
                <IconButton
                  size="iconXs"
                  variant="secondary"
                  icon="more"
                  label={t("engines.more")}
                  onClick={onToggleMenu}
                />
                <Popover
                  open={menuOpen}
                  className="absolute right-0 top-[30px] z-30 w-[186px]"
                >
                  <MenuItem icon="play" label={t("engines.start")} onClick={menuAction(onStart)} />
                  <MenuItem icon="stop" label={t("engines.stop")} onClick={menuAction(onStop)} />
                  <MenuItem icon="refresh" label={t("engines.restart")} onClick={menuAction(onRestart)} />
                  <MenuDivider />
                  <MenuItem icon="pin" label={t("engines.setDefault")} onClick={menuAction(onSetDefault)} />
                  <MenuItem
                    icon="download"
                    label={t("engines.installOrUpdate")}
                    onClick={menuAction(onInstall)}
                  />
                  <MenuItem
                    icon="models"
                    label={t("engines.openModelLibrary")}
                    onClick={menuAction(() => onOpenModels(null))}
                  />
                  {engine.installed?.removable ? (
                    <MenuItem
                      icon="trash"
                      label={t("engines.uninstallRuntimeMenu")}
                      danger
                      onClick={menuAction(onUninstall)}
                    />
                  ) : null}
                  <MenuItem icon="folder" label={t("engines.revealPack")} onClick={menuAction(onReveal)} />
                  <MenuItem icon="external" label={t("engines.upstreamRepo")} onClick={menuAction(onExternal)} />
                  <MenuItem icon="logs" label={t("engines.viewLogs")} onClick={menuAction(onLogs)} />
                </Popover>
              </div>
            </>
          ) : (
            <Button size="xs" variant="primary" icon="download" onClick={onInstall}>
              {t("engines.downloadRuntime")}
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
  // 与共享解码管线同一道门控：只认按时间实测过的窗口速率
  // （liveDecodeMeasured）；MTPLX 的 latest 是上一请求终值，不当实时速度。
  const throughput = runtime.throughput;
  const live =
    throughput?.liveDecodeMeasured === true ? throughput.liveDecodeTps : null;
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
  const { t } = useTranslation();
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
        const label = CAPABILITY_LABEL_KEYS[capability];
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
      toast("success", t("engines.configSaved"));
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
      toast("success", t("engines.argsReset"));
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
          <DetailHeading title={t("engines.process")} meta={t("engines.effectiveNextStart")} />
          <div className="divide-y divide-line/60">
            <ConfigRow
              title={t("engines.enable")}
              detail={t("engines.enableDetail")}
              control={
                <Switch checked={enabled} onChange={setEnabled} label={t("engines.enable")} />
              }
            />
            <ConfigRow
              title={t("engines.autoStart")}
              detail={t("engines.autoStartDetail")}
              control={
                <Switch checked={autoStart} onChange={setAutoStart} label={t("engines.autoStart")} />
              }
            />
            <ConfigRow
              title={t("engines.preferredPort")}
              detail={t("engines.preferredPortDetail", { port: engine.defaultPort })}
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
              title={t("engines.localModels")}
              meta={t("engines.localModelsMeta", {
                count: engine.models.length,
                bytes: bytes(engine.models.reduce((sum, model) => sum + model.bytes, 0)),
              })}
              action={
                <Button
                  size="xs"
                  variant="ghost"
                  icon="chevronRight"
                  onClick={() => onOpenModels(null)}
                >
                  {t("engines.manage")}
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
                      {t(label)} {count}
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
                    {t("engines.moreModels", { count: engine.models.length - recentModels.length })}
                  </button>
                ) : null}
              </>
            ) : (
              <div className="border-t border-line/60 py-4 text-[10.5px] leading-4 text-ink3">
                {t("engines.noWeights")}
              </div>
            )}
          </section>
        </section>

        <section>
          <DetailHeading title={t("engines.launchArgs")} meta={t("engines.launchArgsMeta")} />
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.titleKey}>
                <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                  {t(group.titleKey)}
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
            {t("engines.launchArgsNote")}
          </p>
        </section>
      </div>

      <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas/95 pb-2 pt-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink3">
          <span>{t("engines.runtime")}</span>
          <span className="font-mono text-ink2">v{engine.installed?.version ?? "—"}</span>
          <span className="text-ink3/50">·</span>
          <span>{engine.installed?.source ?? "—"}</span>
          {packUpdate ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="text-accent">{t("engines.packAvailable", { version: packUpdate })}</span>
            </>
          ) : null}
          {upstreamUpdate ? (
            <>
              <span className="text-ink3/50">·</span>
              <span className="text-accent">{t("engines.upstreamBadge", { version: upstreamUpdate.version })}</span>
            </>
          ) : null}
          <span className="text-ink3/50">·</span>
          <span>{t("engines.effectiveNextStart")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {dirty ? (
            <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              {t("engines.unsaved")}
            </span>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void reset()}
          >
            {t("engines.restoreDefaults")}
          </Button>
          <Button
            size="xs"
            variant="primary"
            loading={busy}
            disabled={!dirty}
            onClick={() => void save()}
          >
            {t("engines.save")}
          </Button>
          <Button size="xs" variant="secondary" icon="download" onClick={onInstall}>
            {packUpdate || upstreamUpdate ? t("engines.installUpdates") : t("engines.runtimeVersion")}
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
            {t("engines.upstream")}
          </Button>
          {engine.installed?.removable ? (
            <Button size="xs" variant="danger" icon="trash" onClick={onUninstall}>
              {t("engines.uninstall")}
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
  titleKey: string;
  detailKey: string;
  type: "bool" | "text" | "number";
  placeholder?: string;
}

interface TuningGroup {
  titleKey: string;
  rows: TuningRow[];
}

function tuningGroups(engine: string): TuningGroup[] {
  const groups: TuningGroup[] = [];
  if (engine === "splash") {
    groups.push({
      titleKey: "engines.tuningAccelTitle",
      rows: [
        { key: "dflash", titleKey: "engines.dflashTitle", detailKey: "engines.dflashDetail", type: "bool" },
        { key: "pleSsdOffload", titleKey: "engines.pleSsdOffloadTitle", detailKey: "engines.pleSsdOffloadDetail", type: "bool" },
        { key: "pleMemory", titleKey: "engines.pleMemoryTitle", detailKey: "engines.pleMemoryDetail", type: "text", placeholder: "2G" },
        { key: "maxMemory", titleKey: "engines.maxMemoryTitle", detailKey: "engines.maxMemoryDetail", type: "text", placeholder: "24G" },
        { key: "idleReleaseOff", titleKey: "engines.idleReleaseOffTitle", detailKey: "engines.idleReleaseOffDetail", type: "bool" },
      ],
    });
    groups.push({
      titleKey: "engines.tuningContextTitle",
      rows: [
        { key: "maxContext", titleKey: "engines.maxContextTitle", detailKey: "engines.maxContextDetail", type: "text", placeholder: "256K" },
        { key: "languageOnly", titleKey: "engines.languageOnlyTitle", detailKey: "engines.languageOnlyDetail", type: "bool" },
      ],
    });
  }
  if (engine === "mtplx") {
    groups.push({
      titleKey: "engines.tuningSpecTitle",
      rows: [
        { key: "mtp", titleKey: "engines.mtpTitle", detailKey: "engines.mtpDetailMtplx", type: "bool" },
        { key: "loadMtp", titleKey: "engines.loadMtpTitle", detailKey: "engines.loadMtpDetail", type: "bool" },
        { key: "mtpQuantBits", titleKey: "engines.mtpQuantBitsTitle", detailKey: "engines.mtpQuantBitsDetail", type: "number", placeholder: "4" },
      ],
    });
  }
  if (engine === "mlx-serve") {
    groups.push({
      titleKey: "engines.tuningSpecTitle",
      rows: [
        { key: "mtp", titleKey: "engines.mtpTitle", detailKey: "engines.mtpDetailMlx", type: "bool" },
      ],
    });
  }
  groups.push({
    titleKey: "engines.tuningCacheTitle",
    rows: [
      { key: "prefixCacheDiskGb", titleKey: "engines.prefixCacheDiskGbTitle", detailKey: "engines.prefixCacheDiskGbDetail", type: "number", placeholder: "20" },
      { key: "extraArguments", titleKey: "engines.extraArgumentsTitle", detailKey: "engines.extraArgumentsDetail", type: "text", placeholder: "--flag value" },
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
  const { t } = useTranslation();
  if (row.type === "bool") {
    return (
      <ConfigRow
        title={t(row.titleKey)}
        detail={t(row.detailKey)}
        control={
          <Switch
            checked={tuning[row.key] === true}
            onChange={(next) => onChange({ [row.key]: next } as Partial<Tuning>)}
            label={t(row.titleKey)}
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
        <div className="text-[11.5px] font-medium text-ink2">{t(row.titleKey)}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{t(row.detailKey)}</div>
        {input}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{t(row.titleKey)}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{t(row.detailKey)}</div>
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
  const { t } = useTranslation();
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
  const [showMeta, setShowMeta] = useState(false);
  const active = tasks.find(
    (task) =>
      task.engine === engine?.id &&
      ["waiting", "downloading", "verifying", "extracting"].includes(task.state),
  );
  const selectedTask = tasks.find(
    (task) => task.engine === engine?.id && task.version === selected,
  );
  const noInstallable = releases.every((row) => installed.has(row.version));
  const hiddenInstalled = (engine?.installedVersions ?? []).filter(
    (pack) =>
      pack.version !== engine?.installed?.version &&
      !releases.some((row) => row.version === pack.version),
  );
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
      title={t("engines.packSheetTitle", { name: engine.name })}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("engines.close")}
          </Button>
          <Button variant="ghost" icon="refresh" onClick={onReload}>
            {t("engines.recheck")}
          </Button>
          {active ? (
            <Button variant="danger" onClick={() => onCancel(active.id)}>
              {t("engines.cancelInstall")}
            </Button>
          ) : upstreamOnly && noInstallable && upstreamPage ? (
            <Button
              variant="primary"
              icon="external"
              onClick={() => onOpenExternal(upstreamPage)}
            >
              {t("engines.viewUpstream", { version: upstream?.latest?.version })}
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
              {installed.has(selected) ? t("engines.installed") : t("engines.install")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink3">
          <span className="inline-flex items-center gap-1.5">
            {engine.installed ? (
              <>
                <span>{t("engines.installed")}</span>
                <span className="font-mono text-[11px] text-ink">v{engine.installed.version}</span>
                <span className="font-mono text-[9px]">{engine.installed.source}</span>
              </>
            ) : (
              <span className="text-ink2">{t("engines.notInstalled")}</span>
            )}
          </span>

          {upstream?.latest ? (
            <button
              type="button"
              onClick={() => onOpenExternal(upstream.latest!.pageUrl)}
              className="inline-flex min-w-0 items-center gap-1 transition-colors hover:text-ink2"
            >
              <span>{t("engines.githubUpstream")}</span>
              <span className="font-mono text-[10.5px] text-ink2">
                v{upstream.latest.version}
              </span>
              {upstream.latest.prerelease ? (
                <span className="text-warn">{t("engines.prerelease")}</span>
              ) : null}
              {upstream.status === "update" ? (
                <span className="text-accent">{t("engines.newerThanInstalled")}</span>
              ) : upstream.status === "current" ? (
                <span>{t("engines.upToDate")}</span>
              ) : null}
              {upstream.cached ? <span>{t("engines.cachedResult")}</span> : null}
              <Icon name="external" size={9} className="shrink-0" />
            </button>
          ) : null}

          <span className="num ml-auto inline-flex shrink-0 items-center gap-2">
            {index?.updatedAt
              ? `${t("engines.indexUpdated")} ${new Date(
                  index.updatedAt * 1000,
                ).toLocaleString(undefined, {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : t("engines.loadingIndex")}
            <button
              type="button"
              onClick={() => setShowMeta((value) => !value)}
              className="underline decoration-dotted underline-offset-2 transition-colors hover:text-ink2"
            >
              {showMeta ? t("engines.hideDetails") : t("engines.details")}
            </button>
          </span>
        </div>

        {showMeta ? (
          <div className="rounded-[9px] border border-line bg-well/50 px-3 py-2 text-[10px] leading-4 text-ink3">
            <div className="flex min-w-0 items-start gap-1.5">
              <Icon name="folder" size={11} className="mt-0.5 shrink-0" />
              <span className="min-w-0 selectable break-all font-mono">
                {index?.source ?? t("engines.loadingIndex")}
              </span>
            </div>
            {index?.sourceNote ? (
              <p className="mt-1 text-warn">{index.sourceNote}</p>
            ) : null}
            <p className="mt-1">{t("engines.archiveNote", { id: engine.id })}</p>
          </div>
        ) : null}

        {index?.error ? (
          <div className="flex items-start gap-1.5 rounded-[9px] border border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_8%,transparent)] px-3 py-2 text-[10.5px] leading-4 text-warn">
            <Icon name="warning" size={11} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-all">{index.error}</span>
          </div>
        ) : null}

        {upstream?.error ? (
          <div className="text-[9.5px] leading-4 text-warn">{upstream.error}</div>
        ) : null}

        {hiddenInstalled.length ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-ink3">{t("engines.otherInstalled")}</span>
            {hiddenInstalled.map((pack) => (
              <span
                key={`${pack.root}-${pack.version}`}
                className="inline-flex h-[22px] items-center gap-1 rounded-full border border-line bg-well px-2 font-mono text-[9.5px] text-ink2"
              >
                v{pack.version}
                <span className="text-ink3">{pack.source}</span>
              </span>
            ))}
          </div>
        ) : null}

        {upstreamOnly && upstream?.latest ? (
          <div className="text-[10px] leading-4 text-warn">
            {t("engines.upstreamNoPack", { version: upstream.latest.version })}
          </div>
        ) : null}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[10.5px] font-medium text-ink3">{t("engines.installableVersions")}</span>
            <span className="font-mono text-[9.5px] text-ink3">{t("engines.releaseCount", { count: releases.length })}</span>
          </div>
          <div className="max-h-[320px] space-y-1 overflow-y-auto pr-1">
            {releases.length === 0 ? (
              <div className="rounded-[9px] border border-dashed border-line px-3 py-6 text-center text-[10.5px] text-ink3">
                {t("engines.noArchives")}
              </div>
            ) : (
              releases.map((release) => {
                const isInstalled = installed.has(release.version);
                const task = selectedTask?.version === release.version ? selectedTask : null;
                return (
                  <div key={release.version}>
                    <button
                      type="button"
                      onClick={() => setSelected(release.version)}
                      className={[
                        "flex w-full items-center gap-2.5 rounded-[9px] border px-3 py-2 text-left transition-colors",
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
                      <span className="font-mono text-[11.5px] font-medium text-ink">
                        v{release.version}
                      </span>
                      {isInstalled ? (
                        <Pill tone="neutral" className="h-[17px] px-1.5 text-[8.5px]">
                          {t("engines.installed")}
                        </Pill>
                      ) : null}
                      {release.version === releases[0]?.version ? (
                        <Pill tone="accent" className="h-[17px] px-1.5 text-[8.5px]">
                          {upstreamOnly ? t("engines.indexLatest") : t("engines.latest")}
                        </Pill>
                      ) : null}
                      {release.minMacos ? (
                        <span className="shrink-0 text-[9px] text-ink3">
                          macOS {release.minMacos}+
                        </span>
                      ) : null}
                      {release.notes ? (
                        <span className="min-w-0 flex-1 truncate text-[9.5px] text-ink3">
                          {release.notes}
                        </span>
                      ) : (
                        <span className="flex-1" />
                      )}
                      <span className="num shrink-0 font-mono text-[9.5px] text-ink3">
                        {bytes(release.bytes)}
                      </span>
                    </button>
                    {task ? (
                      <div className="px-3 pb-1.5 pt-1">
                        <div className="flex items-center justify-between text-[9.5px] text-ink3">
                          <span>{task.phase || task.state}</span>
                          <span className="num">
                            {task.total > 0
                              ? `${Math.round((task.received / task.total) * 100)}%`
                              : ""}
                          </span>
                        </div>
                        <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]">
                          <div
                            className="h-full rounded-full bg-accent-fill transition-[width] duration-200"
                            style={{
                              width: `${
                                task.total > 0
                                  ? Math.min(100, (task.received / task.total) * 100)
                                  : 4
                              }%`,
                            }}
                          />
                        </div>
                        {task.error ? (
                          <div className="mt-1 text-[9.5px] text-bad">{task.error}</div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
