// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type CSSProperties } from "react";

import { Icon } from "../components/Icon";
import {
  Button,
  Card,
  Drawer,
  EngineMark,
  Field,
  Input,
  Modal,
  Pill,
  Popover,
  PulseDot,
  SectionHeader,
  Switch,
  engineColor,
  useClickOutside,
} from "../components/ui";
import { api, errorMessage, on } from "../lib/api";
import { bytes, stateLabel } from "../lib/format";
import type {
  EngineView,
  PackIndexView,
  PackTaskView,
  Tuning,
  UpstreamStatus,
} from "../lib/types";
import { useApp } from "../store";

export function EnginesPage() {
  const snapshot = useApp((state) => state.snapshot);
  const selectEngine = useApp((state) => state.selectEngine);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);

  const engines = snapshot?.engines ?? [];
  const [configTarget, setConfigTarget] = useState<EngineView | null>(null);
  const [installTarget, setInstallTarget] = useState<EngineView | null>(null);
  const [packIndex, setPackIndex] = useState<PackIndexView | null>(null);
  const [upstream, setUpstream] = useState<Record<string, UpstreamStatus>>({});
  const [packTasks, setPackTasks] = useState<PackTaskView[]>([]);
  const [removeTarget, setRemoveTarget] = useState<{ engine: EngineView; version: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "stop" | "restart"; engine: EngineView } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuFor(null));

  const loadPackIndex = async () => {
    try {
      setPackIndex(await api.packIndex());
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const loadUpstream = async (force = false) => {
    try {
      const rows = await api.checkUpstream(force);
      setUpstream(
        Object.fromEntries(rows.map((row) => [row.engine, row])),
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  useEffect(() => {
    void loadPackIndex();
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

  const start = async (engine: EngineView) => {
    const model = engine.lastModel ?? engine.models[0]?.id ?? null;
    if (!model) {
      toast("warning", "先下载一个模型");
      setPage("models");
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
      await api.restartEngine(engine.id, engine.runtime.model ?? engine.lastModel);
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

  if (!snapshot) return null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-8 pt-4">
        <div className="grid gap-3 lg:grid-cols-2">
          {engines.map((engine, index) => {
            const runtime = engine.runtime;
            const running = runtime.state !== "stopped" && runtime.state !== "failed";
            const installMenu = menuFor === engine.id;
            const packUpdate = latestNewer(engine, packIndex);
            const upstreamRow = upstream[engine.id];
            const upstreamUpdate = upstreamNewer(engine, upstreamRow);
            const packIsHeadline =
              Boolean(packUpdate) &&
              (!upstreamUpdate ||
                compareVersion(packUpdate!, upstreamUpdate.version) >= 0);
            const accent = engineColor(engine.id, engine.accent);
            return (
              <Card
                key={engine.id}
                interactive
                className={`stagger-item relative px-[18px] py-[17px]${installMenu ? " z-20" : ""}`}
                style={
                  {
                    "--stagger": index,
                    backgroundImage:
                      engine.active && running
                        ? `radial-gradient(240px circle at 0% 0%, color-mix(in oklab, ${accent} 10%, transparent), transparent 70%)`
                        : undefined,
                  } as CSSProperties
                }
              >
                <div className="flex items-start gap-3">
                  <EngineMark engine={engine.id} accent={engine.accent} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                        {engine.name}
                      </h3>
                      {engine.installed ? (
                        <Pill tone="accent" dot>
                          已安装
                        </Pill>
                      ) : (
                        <Pill tone="neutral" dot>
                          未安装
                        </Pill>
                      )}
                      {engine.active && running ? (
                        <span className="inline-flex items-center gap-1.5 text-[10px] text-ink2">
                          <PulseDot
                            color={runtime.state === "ready" ? "var(--good)" : "var(--warn)"}
                            size={5}
                          />
                          {stateLabel(runtime.state)}
                        </span>
                      ) : null}
                      {packIsHeadline && packUpdate ? (
                        <button
                          type="button"
                          onClick={() => setInstallTarget(engine)}
                          title={
                            upstreamUpdate
                              ? `上游 ${upstreamUpdate.version}；pack 归档 v${packUpdate}`
                              : undefined
                          }
                          className="rounded-full border border-accent-line bg-accent-soft px-1.5 py-px text-[9.5px] font-medium text-accent"
                        >
                          v{packUpdate} 可更新
                        </button>
                      ) : upstreamUpdate ? (
                        <button
                          type="button"
                          onClick={() => void api.openPath(upstreamUpdate.pageUrl)}
                          title={`GitHub 上游 ${upstreamUpdate.version}；应用内安装仍使用 pack 索引归档`}
                          className="rounded-full border border-accent-line bg-accent-soft px-1.5 py-px text-[9.5px] font-medium text-accent"
                        >
                          上游 v{upstreamUpdate.version}
                        </button>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-[10.5px] text-ink3">
                      <span className="font-mono">
                        {engine.installed ? `v${engine.installed.version}` : "—"}
                      </span>
                      <span>·</span>
                      <span>{engine.license ?? "—"}</span>
                      {upstreamRow?.error ? (
                        <>
                          <span>·</span>
                          <span
                            className="text-warn"
                            title={`上游检查失败：${upstreamRow.error}`}
                          >
                            上游检查失败
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {engine.installed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfigTarget(engine)}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-ink3 transition-colors hover:bg-well hover:text-ink tactile"
                          title="引擎配置"
                        >
                          <Icon name="sliders" size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMenuFor(installMenu ? null : engine.id)}
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-line text-ink3 transition-colors hover:border-line-strong hover:text-ink tactile"
                          title="更多"
                        >
                          <Icon name="more" size={13} />
                        </button>
                        <Popover
                          ref={installMenu ? menuRef : undefined}
                          open={installMenu}
                          className="absolute right-3 top-[46px] z-30 w-[168px] py-1"
                        >
                          <EngineMenuItem icon="play" label="启动" onClick={() => { setMenuFor(null); void start(engine); }} />
                          <EngineMenuItem icon="stop" label="停止" onClick={() => { setMenuFor(null); setConfirm({ kind: "stop", engine }); }} />
                          <EngineMenuItem icon="refresh" label="重启" onClick={() => { setMenuFor(null); setConfirm({ kind: "restart", engine }); }} />
                          <div className="my-1 h-px bg-line" />
                          <EngineMenuItem icon="pin" label="设为默认" onClick={() => void setDefault(engine)} />
                          <EngineMenuItem icon="download" label="安装 / 更新运行时…" onClick={() => { setMenuFor(null); setInstallTarget(engine); }} />
                          {engine.installed?.removable ? (
                            <EngineMenuItem
                              icon="trash"
                              label="卸载运行时…"
                              onClick={() => {
                                setMenuFor(null);
                                if (engine.installed) setRemoveTarget({ engine, version: engine.installed.version });
                              }}
                            />
                          ) : null}
                          <EngineMenuItem icon="folder" label="显示 pack" onClick={() => { setMenuFor(null); if (engine.installed) void api.revealPath(engine.installed.root); }} />
                          <EngineMenuItem icon="external" label="上游仓库" onClick={() => { setMenuFor(null); if (engine.upstreamRepository) void api.openPath(`https://github.com/${engine.upstreamRepository}`); }} />
                          <EngineMenuItem icon="logs" label="查看日志" onClick={() => { setMenuFor(null); setPage("logs"); }} />
                        </Popover>
                        {running ? (
                          <button
                            type="button"
                            onClick={() => setConfirm({ kind: "stop", engine })}
                            disabled={busy === `stop:${engine.id}`}
                            className="ml-1 inline-flex h-[28px] items-center gap-1 rounded-[8px] bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] px-2.5 text-[11.5px] font-medium text-bad transition-colors hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)] tactile"
                          >
                            <Icon name="stop" size={10} />
                            停止
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void start(engine)}
                            disabled={busy === `start:${engine.id}`}
                            className="ml-1 inline-flex h-[28px] items-center gap-1 rounded-[8px] border border-accent-line bg-accent-soft px-2.5 text-[11.5px] font-medium text-accent transition-[filter,transform] hover:brightness-[0.98] tactile"
                          >
                            <Icon name="play" size={10} />
                            启动
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setInstallTarget(engine)}
                        className="inline-flex h-[28px] items-center gap-1 rounded-full bg-[#1d1d1f] px-3 text-[11.5px] font-medium text-white transition-[filter,transform] hover:brightness-110 dark:bg-white dark:text-[#1d1d1f] tactile"
                      >
                        <Icon name="download" size={11} />
                        下载
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-2.5 line-clamp-2 text-[11px] leading-[1.55] text-ink2">
                  {engine.summary}
                </p>
              </Card>
            );
          })}
        </div>

        {snapshot.issues.length ? (
          <div className="mt-3 rounded-[10px] border border-[color-mix(in_oklab,var(--warn)_26%,transparent)] bg-[color-mix(in_oklab,var(--warn)_7%,transparent)] px-3 py-2 text-[11px] leading-5 text-warn">
            {snapshot.issues.join(" · ")}
          </div>
        ) : null}
      </div>

      <EngineConfigDrawer
        engine={configTarget}
        onClose={() => setConfigTarget(null)}
        onSaved={async () => {
          setConfigTarget(null);
          await refresh();
        }}
      />

      <PackSheet
        engine={installTarget}
        index={packIndex}
        upstream={installTarget ? upstream[installTarget.id] ?? null : null}
        tasks={packTasks}
        onClose={() => setInstallTarget(null)}
        onReload={() => {
          void loadPackIndex();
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

function EngineMenuItem({
  icon,
  label,
  onClick,
}: {
  icon: "play" | "stop" | "refresh" | "pin" | "folder" | "external" | "logs" | "download" | "trash";
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] text-ink2 hover:bg-well"
    >
      <Icon name={icon} size={12} />
      {label}
    </button>
  );
}

function EngineConfigDrawer({
  engine,
  onClose,
  onSaved,
}: {
  engine: EngineView | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useApp((state) => state.toast);
  const [tuning, setTuning] = useState<Tuning>({});
  const [port, setPort] = useState("");
  const [autoStart, setAutoStart] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!engine) return;
    setTuning(engine.tuning ?? {});
    setPort(String(engine.configuredPort ?? engine.defaultPort));
    setAutoStart(engine.autoStart);
    setEnabled(engine.enabled);
  }, [engine]);

  const rows = useMemo(() => (engine ? tuningRows(engine.id) : []), [engine]);

  if (!engine) return null;

  const save = async (reset = false) => {
    setBusy(true);
    try {
      await api.updateEngineConfig({
        engine: engine.id,
        enabled,
        autoStart,
        port: Number(port) || engine.defaultPort,
        tuning: reset ? {} : tuning,
      });
      toast("success", reset ? "已恢复引擎推荐默认值" : "引擎配置已保存，下次启动生效");
      await onSaved();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={Boolean(engine)}
      onClose={onClose}
      title={`${engine.name} 配置`}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={() => void save(true)} disabled={busy}>
            恢复推荐默认
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save(false)}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-[11px] border border-line bg-well/50 px-3 py-2.5">
          <EngineMark engine={engine.id} accent={engine.accent} size={32} />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium text-ink">{engine.installed?.version ?? "未安装"}</div>
            <div className="truncate font-mono text-[9.5px] text-ink3">
              {engine.installed?.root ?? "没有 pack"}
            </div>
          </div>
          <Pill tone={engine.switchMode === "hot" ? "info" : "neutral"}>
            {engine.switchMode === "hot" ? "hot" : "restart"}
          </Pill>
        </div>

        <div>
          <ConfigRow
            title="启用"
            detail="关闭后不会出现在选择与自动启动里"
            control={<Switch checked={enabled} onChange={setEnabled} label="启用" />}
          />
          <ConfigRow
            title="自动启动"
            detail="应用启动时拉起这个引擎"
            control={<Switch checked={autoStart} onChange={setAutoStart} label="自动启动" />}
          />
          <ConfigRow
            title="首选端口"
            detail={`默认 ${engine.defaultPort}，端口冲突时自动顺延`}
            control={
              <Input
                value={port}
                onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))}
                className="h-8 w-[88px] text-right font-mono text-[11px]"
              />
            }
          />
        </div>

        <div>
          <SectionHeader title="启动参数" detail="留空交给引擎默认值；下次启动生效" />
          <div className="space-y-3">
            {rows.map((row) => (
              <ConfigField
                key={row.key}
                row={row}
                tuning={tuning}
                onChange={(patch) => setTuning((current) => ({ ...current, ...patch }))}
              />
            ))}
          </div>
        </div>

        <div className="rounded-[10px] bg-well/60 px-3 py-2.5 text-[10px] leading-4 text-ink3">
          调优字段只在真正启动时下发；正在运行的引擎需要重启才会采用新的参数。
        </div>
      </div>
    </Drawer>
  );
}

interface TuningRow {
  key: keyof Tuning;
  title: string;
  detail: string;
  type: "bool" | "text" | "number";
  placeholder?: string;
}

function tuningRows(engine: string): TuningRow[] {
  const rows: TuningRow[] = [];
  if (engine === "splash") {
    rows.push(
      { key: "dflash", title: "DFlash2 草稿", detail: "随主模型一起解析；关闭后没有投机加速", type: "bool" },
      { key: "pleSsdOffload", title: "PLE 表流式读取", detail: "把几十 GB 的 n-gram 表留在 SSD", type: "bool" },
      { key: "pleMemory", title: "PLE 内存预算", detail: "例如 2G；留空跟随开关", type: "text", placeholder: "2G" },
      { key: "maxMemory", title: "最大内存", detail: "例如 24G", type: "text", placeholder: "24G" },
      { key: "maxContext", title: "最大上下文", detail: "例如 256K", type: "text", placeholder: "256K" },
      { key: "languageOnly", title: "仅语言", detail: "跳过视觉装配", type: "bool" },
      { key: "idleReleaseOff", title: "常驻权重", detail: "空闲时不释放权重", type: "bool" },
    );
  }
  if (engine === "omlx") {
    rows.push(
      { key: "mtp", title: "MTP 投机解码", detail: "oMLX 默认开启", type: "bool" },
      { key: "dflash", title: "DFlash 头", detail: "与 MTP 互斥，优先 DFlash", type: "bool" },
    );
  }
  if (engine === "mtplx") {
    rows.push(
      { key: "mtp", title: "MTP", detail: "关闭后退化为普通 AR", type: "bool" },
      { key: "loadMtp", title: "预加载 MTP 头", detail: "首个请求不必再等头部加载", type: "bool" },
      { key: "mtpQuantBits", title: "MTP 量化位数", detail: "例如 4；留空跟随引擎", type: "number", placeholder: "4" },
    );
  }
  if (engine === "mlx-serve") {
    rows.push({ key: "mtp", title: "MTP", detail: "引擎支持的模型才生效", type: "bool" });
  }
  rows.push(
    { key: "prefixCacheDiskGb", title: "落盘前缀缓存", detail: "GB；0 关闭，留空跟随引擎", type: "number", placeholder: "20" },
    { key: "thinkingBudget", title: "思考预算", detail: "tokens；留空不限制", type: "number", placeholder: "2048" },
    { key: "extraArguments", title: "附加参数", detail: "按 shell 规则分词，直接追加到启动命令", type: "text", placeholder: "--flag value" },
  );
  return rows;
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
    <div className="flex items-center justify-between gap-4 border-b border-line py-2.5 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[11.5px] font-medium text-ink2">{title}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-ink3">{detail}</div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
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
  return (
    <Field label={row.title} hint={row.detail}>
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
      />
    </Field>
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
}: {
  engine: EngineView | null;
  index: PackIndexView | null;
  upstream: UpstreamStatus | null;
  tasks: PackTaskView[];
  onClose: () => void;
  onReload: () => void;
  onInstall: (version: string) => Promise<void>;
  onCancel: (id: string) => void;
}) {
  const releases = engine && index ? index.engines[engine.id] ?? [] : [];
  const installed = new Set(
    engine?.installedVersions.map((pack) => pack.version) ?? [],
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

  useEffect(() => {
    if (!engine) return;
    const next = releases.find((row) => !installed.has(row.version));
    setSelected(next?.version ?? releases[0]?.version ?? "");
  }, [engine?.id, index]);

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
          <div className="flex items-center gap-1.5">
            <Icon name="folder" size={11} />
            索引来源：<span className="selectable font-mono">{index?.source ?? "读取中…"}</span>
          </div>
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
                  上游只做版本比对；应用内安装仍使用 pack 索引归档。
                  {upstream.cached ? "（缓存结果）" : ""}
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
                  onClick={() => void api.openPath(upstream.latest!.pageUrl)}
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
                        {isInstalled ? <Pill tone="neutral" className="h-[17px] px-1.5 text-[8.5px]">已安装</Pill> : null}
                        {release.version === releases[0]?.version ? (
                          <Pill tone="accent" className="h-[17px] px-1.5 text-[8.5px]">最新</Pill>
                        ) : null}
                        {release.minMacos ? (
                          <span className="text-[9px] text-ink3">macOS {release.minMacos}+</span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex items-center gap-2 text-[9.5px] text-ink3">
                        <span className="font-mono">{bytes(release.bytes)}</span>
                        {release.notes ? <span className="truncate">{release.notes}</span> : null}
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
