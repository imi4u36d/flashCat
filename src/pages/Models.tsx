// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type CSSProperties } from "react";

import { Icon } from "../components/Icon";
import { FamilyMark } from "../components/FamilyMark";
import { HubSheet } from "../components/HubSheet";
import {
  Button,
  Drawer,
  Empty,
  EngineMark,
  Field,
  IconButton,
  Input,
  MenuDivider,
  MenuItem,
  Modal,
  Pill,
  Popover,
  Progress,
  Segmented,
  Spinner,
  Switch,
  Tag,
  cx,
  useClickOutside,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { isSpeechModel } from "../lib/capabilities";
import { bytes, displayModel, relativeTime, shortModel } from "../lib/format";
import type {
  DownloadSource,
  DownloadTask,
  DraftOptions,
  EngineView,
  ModelRow,
  ModelSettingField,
  OmlxModelSettings,
  Recommendation,
} from "../lib/types";
import { useApp } from "../store";

export function ModelsPage() {
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const downloads = useApp((state) => state.snapshot?.downloads) ?? [];
  const settings = useApp((state) => state.snapshot?.settings);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectEngine = useApp((state) => state.selectEngine);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const modelSquareOpen = useApp((state) => state.modelSquareOpen);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);

  const installed = engines.filter((engine) => engine.installed);
  const [tab, setTab] = useState<string>(
    selectedEngineId && installed.some((engine) => engine.id === selectedEngineId)
      ? selectedEngineId
      : installed[0]?.id ?? "all",
  );
  const [recommendations, setRecommendations] = useState<Record<string, Recommendation[]>>({});
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ engine: EngineView; model: ModelRow } | null>(null);
  const [switchTarget, setSwitchTarget] = useState<{ engine: EngineView; model: ModelRow } | null>(null);
  const [draftTarget, setDraftTarget] = useState<{ engine: EngineView; model: ModelRow } | null>(null);
  const [omlxTarget, setOmlxTarget] = useState<{ engine: EngineView; model: ModelRow } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (modelSquareOpen) {
      setHubOpen(true);
      setModelSquareOpen(false);
    }
  }, [modelSquareOpen, setModelSquareOpen]);

  useEffect(() => {
    const targets = installed.filter(
      (engine) => engine.id === "splash" || engine.id === "mtplx",
    );
    if (!targets.length) return;
    let alive = true;
    setLoadingRecs(true);
    Promise.all(
      targets.map(async (engine) => {
        const rows = await api.recommendations(engine.id);
        return [engine.id, rows] as const;
      }),
    )
      .then((entries) => {
        if (alive) setRecommendations(Object.fromEntries(entries));
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoadingRecs(false);
      });
    return () => {
      alive = false;
    };
  }, [installed.map((engine) => `${engine.id}:${engine.installed?.version}`).join("|")]);

  const scope = engines.find((engine) => engine.id === tab) ?? null;
  const scopeModels = scope ? scope.models : installed.flatMap((engine) => engine.models);
  const activeTasks = downloads.filter(
    (task) =>
      task.state === "downloading" || task.state === "pending" || task.state === "paused",
  );
  const wholeDownloading = activeTasks.filter(
    (task) => task.state === "downloading" || task.state === "pending",
  ).length;

  const recs = (scope ? recommendations[scope.id] ?? [] : []).filter(
    (row) => !row.installed,
  );
  const recMeta = useMemo(() => {
    const map = new Map<string, Recommendation>();
    for (const rows of Object.values(recommendations)) {
      for (const row of rows) {
        map.set(row.id, row);
      }
    }
    return map;
  }, [recommendations]);

  const useModel = async (engine: EngineView, model: ModelRow) => {
    // Image models are a drawing capability, not chat weights: using one only
    // records the default for generate_images. The chat model, its resident
    // weights and the composer selection all stay untouched.
    if (isSpeechModel(model)) {
      toast(
        "info",
        `${shortModel(model.id)} 是语音模型，对话里让 AI 用语音回答时会自动使用`,
      );
      return;
    }
    if (model.capabilities.includes("image")) {
      setBusy(`use:${engine.id}:${model.id}`);
      try {
        await api.setImageModel(engine.id, model.id);
        toast("info", `${shortModel(model.id)} 已设为默认画图模型，对话中按需调用`);
      } catch (error) {
        toast("error", errorMessage(error));
      } finally {
        setBusy(null);
      }
      return;
    }
    selectEngine(engine.id, model.id);
    if (engine.runtime.state === "ready") {
      if (engine.runtime.model === model.id) return;
      setSwitchTarget({ engine, model });
      return;
    }
    setBusy(`use:${engine.id}:${model.id}`);
    try {
      await api.startEngine(engine.id, model.id);
      toast("info", `${engine.name} 正在加载 ${shortModel(model.id)}`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const confirmSwitch = async () => {
    if (!switchTarget) return;
    setBusy("switch");
    try {
      await api.switchModel(switchTarget.engine.id, switchTarget.model.id);
      toast("success", `已切换到 ${shortModel(switchTarget.model.id)}`);
      setSwitchTarget(null);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const removeModel = async () => {
    if (!deleteTarget) return;
    setBusy("delete");
    try {
      if (deleteTarget.model.shared) {
        await api.deleteSharedModel(deleteTarget.model.id);
        toast("success", "共享副本与授权已删除");
      } else {
        await api.deleteModel(deleteTarget.engine.id, deleteTarget.model.id);
        toast("success", "权重目录已删除");
      }
      setDeleteTarget(null);
      await refresh();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const downloadRecommendation = async (engine: EngineView, row: Recommendation) => {
    try {
      const source =
        settings?.hubSource === "hfMirror" ? "hfMirror" : "huggingFace";
      await api.downloadModel(engine.id, row.repo, row.variant, null, source);
      toast("info", `开始下载 ${row.name}`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  if (!settings) return null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-10 pt-5">
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
          <div className="flex flex-wrap items-center gap-1">
            {engines.map((engine) => {
              const count = engine.installed ? engine.models.length : 0;
              const active = tab === engine.id;
              return (
                <button
                  key={engine.id}
                  type="button"
                  onClick={() => setTab(engine.id)}
                  disabled={!engine.installed}
                  className={cx(
                    "inline-flex h-[30px] items-center gap-2 rounded-[8px] px-3 text-[12px] font-medium transition-colors duration-150 tactile",
                    active
                      ? "bg-well font-semibold text-ink"
                      : "text-ink2 hover:bg-well/50 hover:text-ink",
                    !engine.installed && "opacity-45",
                  )}
                >
                  <EngineMark engine={engine.id} accent={engine.accent} size={16} />
                  <span>{engine.name}</span>
                  {engine.installed ? (
                    <span
                      className={cx(
                        "num font-mono text-[11px]",
                        active ? "font-semibold text-accent" : "text-ink3",
                      )}
                    >
                      {count}
                    </span>
                  ) : (
                    <span className="text-[10.5px] text-ink3">未安装</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {downloads.length ? (
              <Button
                size="xs"
                variant="secondary"
                pill
                icon={wholeDownloading ? undefined : "pause"}
                onClick={() => setDownloadsOpen(true)}
              >
                {wholeDownloading ? <Spinner size={11} /> : null}
                下载中心{activeTasks.length ? ` ${activeTasks.length}` : ""}
              </Button>
            ) : null}
          </div>
        </div>

        {installed.length === 0 ? (
          <Empty
            className="mt-6"
            icon="engines"
            title="还没有安装引擎运行时"
            detail="模型归属由引擎决定。先安装一个 pack，本机权重与推荐才会出现在这里。"
            action={
              <Button variant="primary" size="sm" onClick={() => setPage("engines")}>
                去引擎页
              </Button>
            }
          />
        ) : (
          <>
            <SectionTitle title="已安装" count={scopeModels.length} className="mt-6" />
            <div key={`installed:${tab}`} className="divide-y divide-line border-t border-b border-line">
              {scopeModels.length === 0 ? (
                <div className="py-8 text-center text-[11.5px] text-ink3 animate-fade-in">
                  这个引擎还没有权重。从下面的推荐里挑一个，或从模型广场自定义下载。
                </div>
              ) : (
                scopeModels.map((model, index) => {
                  const engine = engines.find((row) => row.id === model.engine)!;
                  const key = `${model.engine}:${model.id}`;
                  const resident =
                    engine.runtime.model === model.id ||
                    engine.lastModel === model.id;
                  const current = selectedEngineId === engine.id && resident;
                  const imageDefault =
                    model.capabilities.includes("image") &&
                    engine.imageModel === model.id;
                  return (
                    <ModelRowView
                      key={key}
                      model={model}
                      index={index}
                      resident={resident}
                      current={current}
                      imageDefault={imageDefault}
                      memoryGb={recMeta.get(model.id)?.memoryGb}
                      quant={recMeta.get(model.id)?.quant ?? model.quantization}
                      hidden={hidden.has(key)}
                      busy={busy === `use:${model.engine}:${model.id}`}
                      onUse={() => void useModel(engine, model)}
                      onToggleHidden={() =>
                        setHidden((value) => {
                          const next = new Set(value);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                      onReveal={() => void api.revealPath(model.path)}
                      onDraft={
                        engine.id === "splash"
                          ? () => setDraftTarget({ engine, model })
                          : undefined
                      }
                      onSettings={() => setOmlxTarget({ engine, model })}
                      onDelete={() => setDeleteTarget({ engine, model })}
                    />
                  );
                })
              )}
            </div>

            {scope && (scope.id === "splash" || scope.id === "mtplx") ? (
              <>
                <SectionTitle
                  title="推荐"
                  count={recs.length}
                  className="mt-7"
                  trailing={
                    loadingRecs && !recs.length ? (
                      <span className="flex items-center gap-1 text-[10px] text-ink3">
                        <Spinner size={10} /> 读取 pack 目录
                      </span>
                    ) : null
                  }
                />
                {recs.length === 0 ? (
                  <div className="border-t border-line py-5 text-[11.5px] leading-5 text-ink3">
                    {loadingRecs
                      ? "正在读取 pack 里的推荐目录…"
                      : "按这台 Mac 的内存没有可推荐档位；可以从模型广场自定义下载一个更小的权重。"}
                  </div>
                ) : (
                  <div key={`recs:${tab}`} className="divide-y divide-line border-t border-b border-line">
                    {recs.map((row, index) => {
                      const task = downloads.find(
                        (item) =>
                          item.engine === scope.id &&
                          (item.repo === row.repo || item.model === row.id),
                      );
                      return (
                        <RecommendationRow
                          key={row.id}
                          row={row}
                          index={index}
                          task={task}
                          onDownload={() => void downloadRecommendation(scope, row)}
                          onPause={() => task && void api.pauseDownload(task.id)}
                          onResume={() => task && void api.resumeDownload(task.id)}
                        />
                      );
                    })}
                  </div>
                )}
              </>
            ) : null}
          </>
        )}
      </div>

      <HubSheet
        open={hubOpen}
        onClose={() => setHubOpen(false)}
        onManual={() => setDownloadOpen(true)}
      />

      <CustomDownloadModal
        open={downloadOpen}
        onClose={() => setDownloadOpen(false)}
        engines={installed}
        initialEngine={tab !== "all" ? tab : selectedEngineId ?? installed[0]?.id ?? ""}
        onStart={async (engines, repo, variant, shared, source) => {
          try {
            if (shared) {
              await api.downloadSharedModel(
                engines,
                repo,
                variant || null,
                null,
                source,
                true,
              );
              toast("info", `开始下载或更新 ${repo}，授权 ${engines.length} 个引擎`);
            } else {
              await api.downloadModel(
                engines[0],
                repo,
                variant || null,
                null,
                source,
                true,
              );
              toast("info", `开始下载或更新 ${repo}`);
            }
            setDownloadOpen(false);
          } catch (error) {
            toast("error", errorMessage(error));
          }
        }}
      />

      <Drawer
        open={downloadsOpen}
        onClose={() => setDownloadsOpen(false)}
        title="下载中心"
        width={420}
      >
        <div className="space-y-2">
          {downloads.length === 0 ? (
            <div className="py-8 text-center text-[11px] text-ink3">还没有下载任务。</div>
          ) : (
            downloads.map((task) => (
              <DownloadTaskCard
                key={task.id}
                task={task}
                engines={engines}
                onPause={() => void api.pauseDownload(task.id)}
                onResume={() => void api.resumeDownload(task.id)}
                onCancel={() => void api.cancelDownload(task.id)}
                onRemove={() => void api.removeDownload(task.id).then(() => refresh())}
              />
            ))
          )}
        </div>
      </Drawer>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget?.model.shared ? "删除共享副本" : "删除权重"}
        width={440}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="danger" loading={busy === "delete"} onClick={() => void removeModel()}>
              {deleteTarget?.model.shared ? "删除共享副本" : "删除"}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          {deleteTarget?.model.shared
            ? "这会删除 shared-models 里的唯一一份权重，并解除所有引擎的授权，无法撤销。"
            : "这会直接删除磁盘上的权重目录，无法撤销。如果它正被引擎常驻，请先切换或停止引擎。"}
        </p>
        <div className="mt-2 space-y-1 rounded-lg bg-well px-2.5 py-2">
          <div className="font-mono text-[11px] text-ink">{deleteTarget?.model.id}</div>
          <div className="selectable break-all font-mono text-[9.5px] text-ink3">
            {deleteTarget?.model.path}
          </div>
        </div>
      </Modal>

      <DraftBindingModal
        target={draftTarget}
        onClose={() => setDraftTarget(null)}
      />

      <ModelSettingsDrawer
        engine={omlxTarget?.engine ?? null}
        model={omlxTarget?.model ?? null}
        onClose={() => setOmlxTarget(null)}
      />

      <Modal
        open={Boolean(switchTarget)}
        onClose={() => setSwitchTarget(null)}
        title="切换模型"
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSwitchTarget(null)}>
              取消
            </Button>
            <Button variant="primary" loading={busy === "switch"} onClick={() => void confirmSwitch()}>
              切换
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          切换会先卸下当前常驻权重，{switchTarget?.engine.name} 会短暂不可用。
        </p>
        <div className="mt-2 rounded-lg bg-well px-2.5 py-2 font-mono text-[11px] text-ink">
          {switchTarget?.model.id}
        </div>
      </Modal>
    </div>
  );
}

function SectionTitle({
  title,
  count,
  trailing,
  className,
}: {
  title: string;
  count: number;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("mb-2.5 flex items-center gap-2", className)}>
      <span className="text-[13px] font-semibold text-ink">{title}</span>
      <span className="num font-mono text-[11.5px] text-ink3">
        {count}
      </span>
      {trailing ? <span className="ml-auto">{trailing}</span> : null}
    </div>
  );
}

function ModelRowView({
  model,
  index,
  resident,
  current,
  imageDefault,
  memoryGb,
  quant,
  hidden,
  busy,
  onUse,
  onToggleHidden,
  onReveal,
  onDraft,
  onSettings,
  onDelete,
}: {
  model: ModelRow;
  index: number;
  resident: boolean;
  current: boolean;
  imageDefault: boolean;
  memoryGb?: number;
  quant?: string | null;
  hidden: boolean;
  busy: boolean;
  onUse: () => void;
  onToggleHidden: () => void;
  onReveal: () => void;
  onDraft?: () => void;
  onSettings?: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setMenuOpen(false));
  return (
    <div
      className={cx(
        "stagger-item group relative -mx-2 flex min-h-[62px] items-center gap-3.5 rounded-[10px] px-3 py-2.5 transition-colors hover:bg-well/55",
        hidden && "opacity-55",
        menuOpen && "z-20",
      )}
      style={{ "--stagger": Math.min(index, 10) } as CSSProperties}
    >
      {resident || current ? (
        <span className="animate-pop-in absolute left-0.5 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent" />
      ) : null}
      <FamilyMark id={model.id} hint={model.family} size={34} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[13.5px] font-semibold text-ink">{displayModel(model.id)}</span>
          {imageDefault ? (
            <Pill tone="accent" className="h-[19px] shrink-0 px-1.5 text-[10.5px]">
              默认画图
            </Pill>
          ) : null}
          <button
            type="button"
            onClick={onToggleHidden}
            title={hidden ? "显示这个模型" : "隐藏这个模型"}
            className="shrink-0 rounded-[5px] p-1 text-ink3 transition-colors hover:bg-well hover:text-ink2 tactile"
          >
            <Icon name="eye" size={12.5} />
          </button>
        </div>
        <div className="mt-1 flex items-center gap-2 text-[11.5px] text-ink3">
          {quant ? <Tag>{quant}</Tag> : null}
          <span className="font-mono">{bytes(model.bytes)}</span>
          {memoryGb ? <span>· {memoryGb} GB 内存起</span> : null}
          <span>· {relativeTime(model.modified)}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {resident ? (
          <Pill tone="accent" dot className="h-[26px] px-2.5 text-[11.5px]">
            使用中
          </Pill>
        ) : isSpeechModel(model) ? (
          <Pill className="h-[26px] shrink-0 px-2.5 text-[11.5px]">语音模型</Pill>
        ) : (
          <Button
            size="xs"
            variant="secondary"
            pill
            loading={busy}
            onClick={onUse}
            className="min-w-[54px]"
          >
            {model.capabilities.includes("image") ? "设为画图" : "使用"}
          </Button>
        )}
        <div className="relative" ref={ref}>
          <IconButton
            size="iconXs"
            variant="secondary"
            pill
            icon="more"
            label="模型操作"
            onClick={() => setMenuOpen((value) => !value)}
          />
          <Popover
            open={menuOpen}
            className="absolute right-0 top-[30px] z-30 w-[168px]"
          >
            <MenuItem icon="folder" label="显示权重目录" onClick={() => { setMenuOpen(false); onReveal(); }} />
            <MenuItem icon="copy" label="复制模型 id" onClick={() => { setMenuOpen(false); void navigator.clipboard.writeText(model.id); }} />
            {onDraft ? (
              <MenuItem
                icon="spark"
                label="DFlash2 草稿头"
                onClick={() => {
                  setMenuOpen(false);
                  onDraft();
                }}
              />
            ) : null}
            {onSettings ? (
              <MenuItem
                icon="sliders"
                label="模型设置"
                onClick={() => {
                  setMenuOpen(false);
                  onSettings();
                }}
              />
            ) : null}
            <MenuDivider />
            <MenuItem
              icon="trash"
              label="删除"
              danger
              onClick={() => {
                setMenuOpen(false);
                onDelete();
              }}
            />
          </Popover>
        </div>
      </div>
    </div>
  );
}

function RecommendationRow({
  row,
  index,
  task,
  onDownload,
  onPause,
  onResume,
}: {
  row: Recommendation;
  index: number;
  task?: DownloadTask;
  onDownload: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  const active =
    task && (task.state === "downloading" || task.state === "pending" || task.state === "paused");
  const fraction = task && task.total > 0 ? task.received / task.total : 0;
  return (
    <div
      className="stagger-item group -mx-2 flex min-h-[62px] items-center gap-3.5 rounded-[10px] px-3 py-2.5 transition-colors hover:bg-well/55"
      style={{ "--stagger": Math.min(index, 10) } as CSSProperties}
    >
      <FamilyMark id={row.repo || row.id} hint={row.name} size={34} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-semibold text-ink">{row.name}</div>
        <div className="mt-1 flex items-center gap-2 text-[11.5px] text-ink3">
          {row.variant ? <Tag>{row.variant}</Tag> : null}
          <span className="font-mono">≈{row.sizeGb} GB</span>
          <span>· {row.memoryGb} GB 内存起</span>
          {task?.state === "downloading" ? (
            <span className="ml-1 font-mono font-medium text-accent">{Math.round(fraction * 100)}%</span>
          ) : null}
        </div>
        {active ? <Progress value={fraction} animated={task?.state === "downloading"} className="mt-2 h-1" /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {row.installed ? (
          <Pill tone="neutral" className="h-[26px] px-2.5 text-[11.5px]">
            已安装
          </Pill>
        ) : active ? (
          <Button
            size="xs"
            variant="soft"
            pill
            icon={task?.state === "paused" ? "play" : "pause"}
            onClick={task?.state === "paused" ? onResume : onPause}
          >
            {task?.state === "paused" ? "继续" : "暂停"}
          </Button>
        ) : (
          <Button
            size="xs"
            variant="secondary"
            pill
            icon="download"
            onClick={onDownload}
          >
            下载
          </Button>
        )}
      </div>
    </div>
  );
}

function DownloadTaskCard({
  task,
  engines,
  onPause,
  onResume,
  onCancel,
  onRemove,
}: {
  task: DownloadTask;
  engines: EngineView[];
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const fraction = task.total > 0 ? task.received / task.total : 0;
  const active = task.state === "downloading" || task.state === "pending";
  const resumable =
    task.state === "paused" || task.state === "failed" || task.state === "cancelled";
  return (
    <div className="rounded-[10px] border border-line px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="truncate text-[11.5px] font-medium text-ink">{task.model}</span>
        {task.source === "modelScope" ? (
          <Pill tone="info" className="h-[17px] px-1.5 text-[8.5px]">
            ModelScope
          </Pill>
        ) : null}
        {task.shared?.length ? (
          <Pill tone="neutral" className="h-[17px] px-1.5 text-[8.5px]">
            {task.shared.length === engines.length
              ? "共享给全部引擎"
              : `共享给 ${task.shared
                  .map((id) => engines.find((engine) => engine.id === id)?.name ?? id)
                  .join("/")}`}
          </Pill>
        ) : null}
        {task.updating ? (
          <Pill tone="info" className="h-[17px] px-1.5 text-[8.5px]">
            增量更新
          </Pill>
        ) : null}
        <Pill
          tone={
            task.state === "done"
              ? "good"
              : task.state === "failed"
                ? "bad"
                : task.state === "paused"
                  ? "warn"
                  : "neutral"
          }
          className="ml-auto"
        >
          {task.state === "downloading"
            ? task.phase === "verifying"
              ? "校验中"
              : task.updating
                ? "更新中"
                : "下载中"
            : task.state === "paused"
              ? "已暂停"
              : task.state === "done"
                ? task.updating
                  ? task.total === 0
                    ? "已是最新"
                    : "更新完成"
                  : "已完成"
                : task.state === "failed"
                  ? task.updating
                    ? "更新失败"
                    : "失败"
                  : task.state === "cancelled"
                    ? "已取消"
                    : "等待中"}
        </Pill>
      </div>
      <div className="mt-1 flex items-center gap-2 text-[10px] text-ink3">
        <span className="font-mono">
          {task.state === "done" && task.updating && task.total === 0
            ? "没有文件变化"
            : `${bytes(task.received)} / ${bytes(task.total)}`}
        </span>
        {task.state === "done" && task.updating && task.total === 0 ? null : (
          <span className="font-mono">{Math.round(fraction * 100)}%</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {active ? <IconButton icon="pause" label="暂停" onClick={onPause} /> : null}
          {resumable ? <IconButton icon="play" label="继续" onClick={onResume} /> : null}
          {active || task.state === "paused" ? (
            <IconButton icon="close" label="取消" onClick={onCancel} />
          ) : (
            <IconButton icon="trash" label="清理记录" onClick={onRemove} />
          )}
        </div>
      </div>
      {task.state !== "done" ? <Progress value={fraction} className="mt-1.5 h-1" /> : null}
      {task.error ? <div className="mt-1 text-[10px] text-bad">{task.error}</div> : null}
    </div>
  );
}

function DraftBindingModal({
  target,
  onClose,
}: {
  target: { engine: EngineView; model: ModelRow } | null;
  onClose: () => void;
}) {
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);
  const [options, setOptions] = useState<DraftOptions | null>(null);
  const [choice, setChoice] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOptions(null);
    void api
      .draftOptions(target.engine.id, target.model.id)
      .then((data) => {
        if (cancelled) return;
        setOptions(data);
        setChoice(
          data.current === "off"
            ? "off"
            : data.current === "custom" && data.selectedPath
              ? data.selectedPath
              : "auto",
        );
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const save = async () => {
    if (!target) return;
    setSaving(true);
    try {
      await api.setDraftAssignment(target.engine.id, target.model.id, choice);
      const running =
        target.engine.runtime.state !== "stopped" &&
        target.engine.runtime.model === target.model.id;
      toast(
        "success",
        running
          ? "草稿头设置已保存，重启 Splash 后生效"
          : "草稿头设置已保存，下次启动生效",
      );
      await refresh();
      onClose();
    } catch (reason) {
      toast("error", errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const dflashOff = target?.engine.tuning.dflash === false;
  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title="DFlash2 草稿头"
      width={540}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!options?.editable || loading || Boolean(error)}
            onClick={() => void save()}
          >
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg bg-well px-3 py-2">
          <div className="text-[10px] text-ink3">主模型</div>
          <div className="mt-0.5 selectable break-all font-mono text-[11px] text-ink">
            {target?.model.id}
          </div>
        </div>

        {dflashOff ? (
          <div className="flex gap-2 rounded-[9px] border border-warn/30 bg-warn/5 px-3 py-2 text-[10.5px] leading-4 text-ink2">
            <Icon name="warning" size={13} className="mt-0.5 shrink-0 text-warn" />
            引擎配置里已关闭「DFlash2 投机解码」，启动时不会传 --draft；下面保存的绑定会保留，
            但要先在那里打开才生效。关闭后 Splash 仍会从 HF 缓存解析官方草稿头。
          </div>
        ) : null}

        {loading ? (
          <div className="flex h-[160px] items-center justify-center text-[11px] text-ink3">
            <Spinner size={12} />
            <span className="ml-2">正在查找本机草稿头…</span>
          </div>
        ) : error ? (
          <div className="rounded-[9px] border border-bad/30 px-3 py-2 text-[10.5px] text-bad">
            {error}
          </div>
        ) : options ? (
          options.editable ? (
            <div className="space-y-3">
              {options.note ? (
                <div className="flex gap-2 rounded-[9px] border border-line bg-well/40 px-3 py-2 text-[10px] leading-4 text-ink2">
                  <Icon name="info" size={12} className="mt-0.5 shrink-0 text-ink3" />
                  {options.note}
                </div>
              ) : null}
              <div className="space-y-1">
                <DraftChoiceRow
                  selected={choice === "auto"}
                  title="自动"
                  detail={
                    options.automatic
                      ? `${options.automatic.label} · ${options.automatic.path}`
                      : "没有检测到可用的草稿头；启动时 Splash 会从 HF 缓存解析官方草稿头，缓存里没有时会启动失败"
                  }
                  onClick={() => setChoice("auto")}
                />
                <DraftChoiceRow
                  selected={choice === "off"}
                  title="不指定草稿头"
                  detail="启动时不传 --draft；Splash 仍会从 HF 缓存解析官方草稿头，缓存里没有时会启动失败"
                  onClick={() => setChoice("off")}
                />
              </div>
              {options.options.length > 0 ? (
                <div>
                  <div className="mb-1.5 text-[10.5px] font-semibold text-ink">
                    其他已安装草稿头
                  </div>
                  <div className="max-h-[220px] space-y-1 overflow-y-auto pr-1">
                    {options.options.map((option) => (
                      <DraftChoiceRow
                        key={option.id}
                        selected={choice === option.path}
                        title={option.label}
                        detail={`${option.path} · ${bytes(option.bytes)}`}
                        onClick={() => setChoice(option.path)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
              <p className="text-[10px] leading-4 text-ink3">
                选择只对这个主模型生效，存在 engines.json 的 draftAssignments 里；
                Splash 下次启动时按这里的路径传 --draft。
              </p>
            </div>
          ) : (
            <div className="rounded-[9px] border border-line px-3 py-3 text-[10.5px] leading-5 text-ink3">
              {options.note ?? "这个模型不能单独绑定草稿头。"}
              {options.automatic ? (
                <div className="mt-2 selectable break-all rounded-md bg-well px-2 py-1.5 font-mono text-[9.5px] text-ink2">
                  自动：{options.automatic.path}
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </div>
    </Modal>
  );
}

function DraftChoiceRow({
  selected,
  title,
  detail,
  onClick,
}: {
  selected: boolean;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex w-full items-start gap-2.5 rounded-[9px] border px-3 py-2.5 text-left",
        selected
          ? "border-accent-line bg-accent-soft"
          : "border-line hover:border-line-strong",
      )}
    >
      <span
        className={cx(
          "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
          selected ? "border-accent bg-accent text-on-accent" : "border-line-strong",
        )}
      >
        {selected ? <Icon name="check" size={8} strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-medium text-ink">{title}</span>
        <span className="mt-0.5 block selectable break-all font-mono text-[9.5px] leading-4 text-ink3">
          {detail}
        </span>
      </span>
    </button>
  );
}

function CustomDownloadModal({
  open,
  onClose,
  engines,
  initialEngine,
  onStart,
}: {
  open: boolean;
  onClose: () => void;
  engines: EngineView[];
  initialEngine: string;
  onStart: (
    engines: string[],
    repo: string,
    variant: string,
    shared: boolean,
    source: DownloadSource,
  ) => Promise<void>;
}) {
  const hubSource = useApp((state) => state.snapshot?.settings.hubSource);
  const updateSettings = useApp((state) => state.updateSettings);
  const [engine, setEngine] = useState(initialEngine);
  const [source, setSource] = useState<DownloadSource>(
    hubSource === "hfMirror" || hubSource === "modelScope"
      ? hubSource
      : "huggingFace",
  );
  const [shared, setShared] = useState(false);
  const [sharedTargets, setSharedTargets] = useState<string[]>([]);
  const [repo, setRepo] = useState("");
  const [variant, setVariant] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setEngine(initialEngine);
      const stored = hubSource;
      setSource(
        stored === "hfMirror" || stored === "modelScope"
          ? stored
          : "huggingFace",
      );
      setShared(false);
      setSharedTargets(initialEngine ? [initialEngine] : []);
      setRepo("");
      setVariant("");
    }
  }, [open, initialEngine]);

  useEffect(() => {
    if (!shared && source === "modelScope" && engine === "splash") {
      setEngine(engines.find((row) => row.id !== "splash")?.id ?? "");
    }
  }, [shared, source, engine, engines]);

  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(repo.trim());
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="模型广场"
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            icon="download"
            loading={busy}
            disabled={!valid || (shared ? sharedTargets.length === 0 : !engine)}
            onClick={async () => {
              setBusy(true);
              try {
                await onStart(
                  shared ? sharedTargets : [engine],
                  repo.trim(),
                  variant.trim(),
                  shared,
                  source,
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            开始下载
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="模型来源">
          <Segmented
            value={source}
            onChange={(next) => {
              const value = next as DownloadSource;
              setSource(value);
              void updateSettings({ hubSource: value });
            }}
            options={[
              { value: "huggingFace", label: "Hugging Face" },
              { value: "hfMirror", label: "HF-Mirror" },
              { value: "modelScope", label: "ModelScope" },
            ]}
          />
        </Field>
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-line bg-well/30 px-3 py-2.5">
          <div>
            <div className="text-[11.5px] font-medium text-ink">多个引擎共享这份权重</div>
            <div className="mt-0.5 text-[10px] leading-4 text-ink3">
              只下载一份到 shared-models，授权引擎用软链读取。
            </div>
          </div>
          <Switch
            checked={shared}
            onChange={(next) => {
              setShared(next);
              if (next && sharedTargets.length === 0 && engine) {
                setSharedTargets([engine]);
              }
            }}
            label="共享下载"
          />
        </div>
        {shared ? (
          <Field label="授权给哪些引擎">
            <div className="flex flex-wrap gap-1.5">
              {engines.map((row) => {
                const selected = sharedTargets.includes(row.id);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      setSharedTargets((current) =>
                        current.includes(row.id)
                          ? current.filter((id) => id !== row.id)
                          : [...current, row.id],
                      )
                    }
                    className={cx(
                      "inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium",
                      selected
                        ? "border-accent-line bg-accent-soft text-ink"
                        : "border-line text-ink2 hover:border-line-strong",
                    )}
                  >
                    <EngineMark engine={row.id} accent={row.accent} size={16} />
                    {row.name}
                    {selected ? (
                      <Icon name="check" size={10} strokeWidth={3} className="text-accent" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </Field>
        ) : (
          <Field label="下载到哪个引擎">
            <Segmented
              value={engine}
              onChange={setEngine}
              options={engines
                .filter(
                  (row) => source !== "modelScope" || row.id !== "splash",
                )
                .map((row) => ({ value: row.id, label: row.name }))}
            />
          </Field>
        )}
        <Field
          label={source === "modelScope" ? "ModelScope 仓库" : "Hugging Face 仓库"}
          hint={valid || !repo ? "owner/name" : "格式应为 owner/name"}
        >
          <Input
            autoFocus
            value={repo}
            placeholder={
              source === "modelScope"
                ? "Qwen/Qwen3-8B-GGUF"
                : "mlx-community/Qwen3-8B-4bit"
            }
            onChange={(event) => setRepo(event.target.value)}
          />
        </Field>
        <Field label="GGUF 量化（可选）" hint="只有 Splash 的 GGUF 仓库需要">
          <Input value={variant} placeholder="UD-Q4_K_M" onChange={(event) => setVariant(event.target.value)} />
        </Field>
        <p className="text-[10.5px] leading-4 text-ink3">
          {shared
            ? "权重只下载一份，落到 shared-models 后按授权表给引擎建软链；Splash 直接读共享路径。"
            : source === "modelScope"
              ? "ModelScope 仓库直接写入所选引擎的模型目录；Splash 的单引擎安装器只支持 Hugging Face，因此不在这里列出。"
              : "权重会落在所选引擎自己的模型目录。Splash 的仓库由 pack 自带的安装器装配，视觉投影与 DFlash2 draft 会一起准备。"}
        </p>
      </div>
    </Modal>
  );
}

/// Per-model settings, in one drawer for every engine.
///
/// Two storage paths behind one interface, because the engines differ:
///
/// - **oMLX** owns a settings API. The page reads and writes its store, so a
///   change made in oMLX's own web UI shows up here and the reverse. oMLX has 63
///   writable fields across seven sections; only the ones that actually take
///   effect are shown (see below).
/// - **Splash, MTPLX, MLX-Serve** take these as `serve` arguments, so the values
///   live in `engines.json` and land on the next launch. Splash and MTPLX
///   restart to change models; MLX-Serve picks them up when the model loads.
///
/// Sampling defaults are in neither path. Every engine resolves them as "the
/// request wins" and flashCat's gateway sends all six on every request, so a
/// per-model value could never take effect. See docs/model-settings.md.
function ModelSettingsDrawer({
  engine,
  model,
  onClose,
}: {
  engine: EngineView | null;
  model: ModelRow | null;
  onClose: () => void;
}) {
  const toast = useApp((state) => state.toast);
  const isOmlx = engine?.id === "omlx";
  const [omlx, setOmlx] = useState<OmlxModelSettings | null>(null);
  const [fields, setFields] = useState<ModelSettingField[] | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!engine || !model) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOmlx(null);
    setFields(null);
    setDraft({});
    const load =
      engine.id === "omlx"
        ? api.omlxModelSettings(engine.id).then((rows) => {
            const match = rows.find((item) => item.id === model.id);
            if (!match) {
              throw new Error("oMLX 没有列出这个模型；它可能还没有被扫描到。");
            }
            setOmlx(match);
          })
        : api.modelSettingsFields(engine.id, model.id).then(setFields);
    load
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [engine, model]);

  // oMLX's current values live in its settings object; the other engines' in the
  // rows the backend returned, each already carrying its stored value.
  const current = useMemo<Record<string, unknown>>(() => {
    if (isOmlx) return (omlx?.settings ?? {}) as Record<string, unknown>;
    return Object.fromEntries((fields ?? []).map((field) => [field.key, field.value]));
  }, [isOmlx, omlx, fields]);

  // Only what the user changed is sent. oMLX's request model tells "field
  // absent" (leave it) apart from "field sent as null" (reset to its default),
  // so sending every field would silently reset the ones this page does not
  // show.
  const changed = useMemo(() => {
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (JSON.stringify(value) !== JSON.stringify(current[key])) {
        patch[key] = value;
      }
    }
    return patch;
  }, [draft, current]);

  const value = (key: string): unknown => (key in draft ? draft[key] : current[key]);

  const save = async () => {
    if (!engine || !model) return;
    setSaving(true);
    try {
      if (isOmlx) {
        const result = await api.updateOmlxModelSettings(engine.id, model.id, changed);
        // Saving is not applying. A speculative setting needs the model reloaded,
        // and a busy engine defers that; say which of those happened.
        toast(
          result.reloadDeferred ? "warning" : "success",
          result.reloadDeferred
            ? "设置已保存，但引擎正在忙，仍在使用旧参数"
            : result.requiresReload
              ? result.autoReloaded
                ? "设置已保存，模型已按新参数重新加载"
                : "设置已保存，模型已卸载，下次使用时按新参数加载"
              : "设置已保存",
        );
      } else {
        await api.updateModelSettings(engine.id, model.id, changed);
        // These are launch arguments: Splash and MTPLX restart to change models,
        // so the value lands on the next start rather than now.
        toast("success", "设置已保存，下次启动引擎时生效");
      }
      setDraft({});
      onClose();
    } catch (reason) {
      toast("error", errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (!engine || !model) return;
    setSaving(true);
    try {
      if (isOmlx) {
        await api.resetOmlxModelSettings(engine.id, model.id);
      } else {
        await api.resetModelSettings(engine.id, model.id);
      }
      setDraft({});
      toast("success", "已恢复默认设置");
      onClose();
    } catch (reason) {
      toast("error", errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  if (!engine || !model) return null;

  return (
    <Drawer
      open
      onClose={onClose}
      title={`模型设置 · ${displayModel(model.id)}`}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={() => void reset()} disabled={saving || loading}>
            恢复默认
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={loading || Object.keys(changed).length === 0}
            onClick={() => void save()}
          >
            保存
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="flex h-[160px] items-center justify-center text-[11px] text-ink3">
          <Spinner size={12} />
          <span className="ml-2">正在读取模型设置…</span>
        </div>
      ) : error ? (
        <div className="rounded-[9px] border border-bad/30 px-3 py-2.5 text-[11px] leading-5 text-bad">
          {error}
        </div>
      ) : isOmlx && omlx ? (
        <div className="space-y-5">
          <div className="rounded-[10px] bg-well/60 px-3 py-2.5 text-[10.5px] leading-4 text-ink3">
            这些设置存在 oMLX 自己的设置里，在 oMLX 的界面里能看到同样的值。留空表示跟随默认。
          </div>

          <SettingSection title="基本设置">
            <SettingText
              label="模型别名"
              hint="API 请求可以用这个别名调用，而不必用模型名"
              value={value("model_alias")}
              defaultValue={current["model_alias"]}
              placeholder={model.id}
              onChange={(next) => setDraft((patch) => ({ ...patch, model_alias: next }))}
            />
            <SettingNumber
              label="上下文窗口"
              hint="超出这个长度的提示会被拒绝"
              value={value("max_context_window")}
              defaultValue={current["max_context_window"]}
              placeholder={omlx.contextLength ? String(omlx.contextLength) : "默认"}
              onChange={(next) => setDraft((patch) => ({ ...patch, max_context_window: next }))}
            />
            <SettingSwitch
              label="允许模型自带代码"
              detail="执行权重目录里的 tokenizer / processor 代码。带自定义代码的模型需要打开。"
              value={value("trust_remote_code")}
              defaultValue={current["trust_remote_code"]}
              onChange={(next) => setDraft((patch) => ({ ...patch, trust_remote_code: next }))}
            />
          </SettingSection>

          {/* Sampling defaults are deliberately absent. oMLX resolves them as
              request > model > global, and flashCat's gateway sends all six on
              every request (chat.rs and gateway.rs), so a per-model value here
              could never win. The one path where it would — `force_sampling` —
              is not something flashCat sends. See docs/model-settings.md. */}
          <SettingSection
            title="思考"
            detail={
              omlx.reasoningEfforts.length
                ? `这个模型支持 ${omlx.reasoningEfforts.join(" / ")}`
                : undefined
            }
          >
            <SettingSwitch
              label="开启思考"
              detail={
                omlx.thinkingDefault == null
                  ? undefined
                  : `默认${omlx.thinkingDefault ? "开启" : "关闭"}；改这个要重新加载模型`
              }
              value={value("enable_thinking")}
              defaultValue={current["enable_thinking"]}
              onChange={(next) => setDraft((patch) => ({ ...patch, enable_thinking: next }))}
            />
            <SettingNumber
              label="思考预算"
              hint="思考 token 上限；请求自己带预算时以请求为准"
              value={value("thinking_budget_tokens")}
              defaultValue={current["thinking_budget_tokens"]}
              onChange={(next) =>
                setDraft((patch) => ({ ...patch, thinking_budget_tokens: next }))
              }
            />
            {/* oMLX only reads the budget when this is on, so setting a number
                alone would be a field that changes nothing. */}
            <SettingSwitch
              label="启用思考预算"
              detail="关掉时上面的数字不生效"
              value={value("thinking_budget_enabled")}
              defaultValue={current["thinking_budget_enabled"]}
              onChange={(next) =>
                setDraft((patch) => ({ ...patch, thinking_budget_enabled: next }))
              }
            />
          </SettingSection>
        </div>
      ) : fields ? (
        <div className="space-y-5">
          <div className="rounded-[10px] bg-well/60 px-3 py-2.5 text-[10.5px] leading-4 text-ink3">
            {engine.id === "mlx-serve"
              ? "这些设置存在应用里，加载模型时生效。留空表示跟随模型。"
              : "这些设置存在应用里，作为启动参数下发；换模型或重启引擎时生效。留空表示跟随模型。"}
          </div>

          <SettingSection title="模型设置">
            {fields.map((field) =>
              // An engine with no argument for a setting shows it greyed out and
              // says why, rather than hiding it: the user can see the capability
              // exists and what it lacks. Same rule oMLX's own UI follows.
              field.flag === null ? (
                <div key={field.key} className="opacity-45">
                  <div className="text-[12.5px] font-medium text-ink2">{field.title}</div>
                  <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">
                    {engine.name} 没有这个启动参数
                  </div>
                </div>
              ) : (
                <SettingNumber
                  key={field.key}
                  label={field.title}
                  hint={field.detail}
                  value={value(field.key)}
                  defaultValue={field.value}
                  onChange={(next) =>
                    setDraft((patch) => ({ ...patch, [field.key]: next }))
                  }
                />
              ),
            )}
          </SettingSection>
        </div>
      ) : null}
    </Drawer>
  );
}

function SettingSection({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink3">
          {title}
        </div>
        {detail ? <div className="mt-0.5 text-[10.5px] text-ink3">{detail}</div> : null}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

/// A numeric setting. An empty field means unset, sent as `null` so oMLX resets
/// it to its default rather than leaving the previous value in place.
function SettingNumber({
  label,
  hint,
  value,
  defaultValue,
  placeholder,
  step,
  min,
  max,
  onChange,
}: {
  label: string;
  hint?: string;
  value: unknown;
  defaultValue: unknown;
  placeholder?: string;
  step?: number;
  min?: number;
  max?: number;
  onChange: (next: number | null) => void;
}) {
  return (
    <Field label={label} hint={defaultValue != null ? `默认 ${defaultValue}` : hint}>
      <Input
        type="number"
        value={value == null ? "" : String(value)}
        step={step}
        min={min}
        max={max}
        placeholder={placeholder ?? "默认"}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === "" ? null : Number(raw));
        }}
      />
    </Field>
  );
}

function SettingText({
  label,
  hint,
  value,
  defaultValue,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  value: unknown;
  defaultValue: unknown;
  placeholder?: string;
  onChange: (next: string | null) => void;
}) {
  return (
    <Field label={label} hint={hint ?? (defaultValue != null ? `默认 ${defaultValue}` : undefined)}>
      <Input
        value={value == null ? "" : String(value)}
        placeholder={placeholder ?? "默认"}
        onChange={(event) => {
          const raw = event.target.value.trim();
          onChange(raw === "" ? null : raw);
        }}
      />
    </Field>
  );
}

function SettingSwitch({
  label,
  detail,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  detail?: string;
  value: unknown;
  defaultValue: unknown;
  /// A switch can only turn a setting on or off; going back to "unset" is the
  /// reset button's job, not this control's.
  onChange: (next: boolean) => void;
}) {
  // An unset tri-state renders as the default but stays unset until touched:
  // writing the default into the store would make "follow the default"
  // indistinguishable from "explicitly set to this".
  const effective =
    value == null ? defaultValue === true : Boolean(value);
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-ink2">{label}</div>
        {detail ? <div className="mt-0.5 text-[10.5px] leading-4 text-ink3">{detail}</div> : null}
      </div>
      <Switch checked={effective} onChange={onChange} label={label} />
    </div>
  );
}
