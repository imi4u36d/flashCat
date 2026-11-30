// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState } from "react";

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
  SectionHeader,
  Switch,
  useClickOutside,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { stateLabel } from "../lib/format";
import type { EngineView, Tuning } from "../lib/types";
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
  const [confirm, setConfirm] = useState<{ kind: "stop" | "restart"; engine: EngineView } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuFor(null));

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
          {engines.map((engine) => {
            const runtime = engine.runtime;
            const running = runtime.state !== "stopped" && runtime.state !== "failed";
            const installMenu = menuFor === engine.id;
            return (
              <Card key={engine.id} className="relative px-[18px] py-[17px]">
                <div className="flex items-start gap-3">
                  <EngineMark engine={engine.id} accent={engine.accent} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                        {engine.name}
                      </h3>
                      {engine.installed ? (
                        <Pill tone="good" dot>
                          已安装
                        </Pill>
                      ) : (
                        <Pill tone="neutral" dot>
                          未安装
                        </Pill>
                      )}
                      {engine.active && running ? (
                        <span className="text-[10px] text-ink3">· {stateLabel(runtime.state)}</span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-[10.5px] text-ink3">
                      <span className="font-mono">
                        {engine.installed ? `v${engine.installed.version}` : "—"}
                      </span>
                      <span>·</span>
                      <span>{engine.license ?? "—"}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {engine.installed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfigTarget(engine)}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-ink3 hover:bg-well hover:text-ink"
                          title="引擎配置"
                        >
                          <Icon name="sliders" size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMenuFor(installMenu ? null : engine.id)}
                          className="flex h-7 w-7 items-center justify-center rounded-full border border-line text-ink3 hover:text-ink"
                          title="更多"
                        >
                          <Icon name="more" size={13} />
                        </button>
                        {installMenu ? (
                          <div
                            ref={menuRef}
                            className="absolute right-3 top-[46px] z-30 w-[168px] overflow-hidden rounded-[9px] border border-line bg-surface py-1 shadow-xl animate-fade-in"
                          >
                            <EngineMenuItem icon="play" label="启动" onClick={() => { setMenuFor(null); void start(engine); }} />
                            <EngineMenuItem icon="stop" label="停止" onClick={() => { setMenuFor(null); setConfirm({ kind: "stop", engine }); }} />
                            <EngineMenuItem icon="refresh" label="重启" onClick={() => { setMenuFor(null); setConfirm({ kind: "restart", engine }); }} />
                            <div className="my-1 h-px bg-line" />
                            <EngineMenuItem icon="pin" label="设为默认" onClick={() => void setDefault(engine)} />
                            <EngineMenuItem icon="folder" label="显示 pack" onClick={() => { setMenuFor(null); if (engine.installed) void api.revealPath(engine.installed.root); }} />
                            <EngineMenuItem icon="external" label="上游仓库" onClick={() => { setMenuFor(null); if (engine.upstreamRepository) void api.openPath(`https://github.com/${engine.upstreamRepository}`); }} />
                            <EngineMenuItem icon="logs" label="查看日志" onClick={() => { setMenuFor(null); setPage("logs"); }} />
                          </div>
                        ) : null}
                        {running ? (
                          <button
                            type="button"
                            onClick={() => setConfirm({ kind: "stop", engine })}
                            disabled={busy === `stop:${engine.id}`}
                            className="ml-1 inline-flex h-[28px] items-center gap-1 rounded-[8px] bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] px-2.5 text-[11.5px] font-medium text-bad"
                          >
                            <Icon name="stop" size={10} />
                            停止
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void start(engine)}
                            disabled={busy === `start:${engine.id}`}
                            className="ml-1 inline-flex h-[28px] items-center gap-1 rounded-[8px] bg-[color-mix(in_oklab,var(--good)_13%,transparent)] px-2.5 text-[11.5px] font-medium text-good"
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
                        className="inline-flex h-[28px] items-center gap-1 rounded-full bg-[#1d1d1f] px-3 text-[11.5px] font-medium text-white hover:brightness-110 dark:bg-white dark:text-[#1d1d1f]"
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

      <Modal
        open={Boolean(installTarget)}
        onClose={() => setInstallTarget(null)}
        title={`安装 ${installTarget?.name ?? ""} 运行时`}
        width={520}
        footer={
          <>
            <Button
              variant="ghost"
              icon="folder"
              onClick={() => {
                if (!snapshot) return;
                void api.revealPath(`${snapshot.supportDir}/engines`).catch(() => {
                  void api.openPath(snapshot.supportDir);
                });
              }}
            >
              打开 engines 目录
            </Button>
            <Button
              variant="secondary"
              icon="refresh"
              onClick={async () => {
                try {
                  await api.refreshPacks();
                  await refresh();
                  setInstallTarget(null);
                  toast("success", "已重新扫描");
                } catch (error) {
                  toast("error", errorMessage(error));
                }
              }}
            >
              重新扫描
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[12px] leading-5 text-ink2">
            运行时 pack 不随应用打包。把 <span className="font-mono">{installTarget?.id}</span> 的
            pack 放进下面的目录，目录里要有 <span className="font-mono">manifest.json</span>，然后重新扫描：
          </p>
          <div className="selectable break-all rounded-[9px] bg-well px-2.5 py-2 font-mono text-[10px] text-ink2">
            {snapshot?.supportDir}/engines/{installTarget?.id}/&lt;version&gt;
          </div>
          <p className="text-[10.5px] leading-4 text-ink3">
            也可以继续用命令行安装：<span className="font-mono">flashcat engines install {installTarget?.id}</span>
            （新栈的控制接口已兼容状态、引擎启停、模型与设置路由）。
          </p>
        </div>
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
  icon: "play" | "stop" | "refresh" | "pin" | "folder" | "external" | "logs";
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
