// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState } from "react";

import { Icon } from "./Icon";
import {
  Button,
  EngineMark,
  Switch,
  Input,
  Modal,
  Pill,
  Segmented,
  Spinner,
  Tag,
  cx,
} from "./ui";
import { api, errorMessage } from "../lib/api";
import { bytes, relativeTime } from "../lib/format";
import type {
  DownloadSource,
  EngineView,
  HubItem,
  HubPage,
  HubRepo,
} from "../lib/types";
import { useApp } from "../store";

const sorts = [
  { value: "downloads", label: "下载最多" },
  { value: "modified", label: "最近更新" },
  { value: "likes", label: "最多喜欢" },
];

export function HubSheet({
  open,
  onClose,
  onManual,
}: {
  open: boolean;
  onClose: () => void;
  onManual: () => void;
}) {
  const snapshot = useApp((state) => state.snapshot);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const updateSettings = useApp((state) => state.updateSettings);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);

  const [query, setQuery] = useState("");
  const initialSource = ((): DownloadSource => {
    const value = snapshot?.settings.hubSource;
    return value === "hfMirror" || value === "modelScope"
      ? value
      : "huggingFace";
  })();
  const [source, setSource] = useState<DownloadSource>(initialSource);
  const [sort, setSort] = useState("downloads");
  const [format, setFormat] = useState<"all" | "gguf" | "mlx">("all");
  const [pageIndex, setPageIndex] = useState(0);
  const [result, setResult] = useState<HubPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<HubRepo | null>(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [targetEngine, setTargetEngine] = useState<string>("");
  const [variant, setVariant] = useState("");
  const [starting, setStarting] = useState(false);
  const [sharedMode, setSharedMode] = useState(false);
  const [sharedTargets, setSharedTargets] = useState<string[]>([]);
  const [autoTried, setAutoTried] = useState(false);

  const installed = useMemo(
    () => (snapshot?.engines ?? []).filter((engine) => engine.installed),
    [snapshot?.engines],
  );

  const runSearch = async (nextPage = 0) => {
    setLoading(true);
    try {
      const pageData = await api.hubSearch({
        query,
        sort,
        format: format === "all" ? "" : format,
        page: nextPage,
        source,
      });
      if (pageData.error && source === "huggingFace" && !autoTried) {
        setAutoTried(true);
        const mirror = await api.hubSearch({
          query,
          sort,
          format: format === "all" ? "" : format,
          page: nextPage,
          source: "hfMirror",
        });
        if (!mirror.error) {
          setSource("hfMirror");
          setResult(mirror);
          setPageIndex(nextPage);
          return;
        }
      }
      setResult(pageData);
      setPageIndex(nextPage);
    } catch (error) {
      setResult({
        items: [],
        page: nextPage,
        hasMore: false,
        source,
        error: errorMessage(error),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const stored = snapshot?.settings.hubSource;
    const next: DownloadSource =
      stored === "hfMirror" || stored === "modelScope"
        ? stored
        : "huggingFace";
    if (next !== source) setSource(next);
  }, [open, snapshot?.settings.hubSource]);

  useEffect(() => {
    if (!open) return;
    void runSearch(0);
  }, [open, source, sort, format]);

  useEffect(() => {
    if (!open || sharedMode || source !== "modelScope" || targetEngine !== "splash") {
      return;
    }
    const next = installed.find((engine) => engine.id !== "splash");
    setTargetEngine(next?.id ?? "");
  }, [open, sharedMode, source, targetEngine]);

  useEffect(() => {
    if (!open) {
      setSelectedRepo(null);
      setQuery("");
      setPageIndex(0);
      setAutoTried(false);
    }
  }, [open]);

  const openRepo = async (item: HubItem) => {
    setRepoLoading(true);
    try {
      const repo = await api.hubRepo(item.id, source);
      setSelectedRepo(repo);
      const compatible = installed.filter(
        (engine) =>
          source !== "modelScope" || sharedMode || engine.id !== "splash",
      );
      const suggested = repo.suggestedEngines.find((id) =>
        compatible.some((engine) => engine.id === id),
      );
      const fallback = compatible.find((engine) => engine.id === selectedEngineId)?.id;
      setTargetEngine(suggested ?? fallback ?? compatible[0]?.id ?? "");
      const first = suggested ?? fallback ?? compatible[0]?.id ?? "";
      setSharedTargets(first ? [first] : []);
      setSharedMode(false);
      setVariant(repo.variants[0]?.id ?? "");
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setRepoLoading(false);
    }
  };

  const download = async () => {
    if (!selectedRepo) return;
    if (!sharedMode && !targetEngine) {
      toast("warning", "先安装一个引擎运行时");
      return;
    }
    if (sharedMode && sharedTargets.length === 0) {
      toast("warning", "共享下载至少选择一个引擎");
      return;
    }
    setStarting(true);
    try {
      if (sharedMode) {
        await api.downloadSharedModel(
          sharedTargets,
          selectedRepo.id,
          variant || null,
          source,
        );
        toast(
          "info",
          `开始共享下载 ${selectedRepo.id}，授权 ${sharedTargets.length} 个引擎`,
        );
      } else {
        await api.downloadModel(targetEngine, selectedRepo.id, variant || null, source);
        toast("info", `开始下载 ${selectedRepo.id}`);
      }
      setSelectedRepo(null);
      onClose();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setStarting(false);
    }
  };

  const candidateEngines: EngineView[] = selectedRepo
    ? (
        installed.filter(
          (engine) =>
            selectedRepo.suggestedEngines.length === 0 ||
            selectedRepo.suggestedEngines.includes(engine.id),
        ).length > 0
          ? installed.filter(
              (engine) =>
                selectedRepo.suggestedEngines.length === 0 ||
                selectedRepo.suggestedEngines.includes(engine.id),
            )
          : installed
      ).filter(
        (engine) =>
          source !== "modelScope" || sharedMode || engine.id !== "splash",
      )
    : installed;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="模型广场"
      width={920}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onManual();
            }}
            className="text-[10.5px] text-ink3 hover:text-ink"
          >
            手动输入仓库 id →
          </button>
          <span className="text-[9.5px] text-ink3">
            {result?.source ? `来源 ${result.source}` : ""}
          </span>
        </div>
      }
    >
      {selectedRepo ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setSelectedRepo(null)}
            className="inline-flex items-center gap-1 text-[11px] text-ink3 hover:text-ink"
          >
            <Icon name="chevronLeft" size={12} />
            返回搜索结果
          </button>

          <div className="rounded-[12px] border border-line bg-well/40 p-4">
            <div className="flex flex-wrap items-start gap-3">
              <ModelMark />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="selectable break-all text-[13.5px] font-semibold text-ink">
                    {selectedRepo.id}
                  </span>
                  <Tag>{selectedRepo.format.toUpperCase()}</Tag>
                  {selectedRepo.gated ? <Pill tone="warn">受限仓库</Pill> : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-ink3">
                  <span className="font-mono">{bytes(selectedRepo.size)}</span>
                  <span>·</span>
                  <span>{selectedRepo.files.length} 个文件</span>
                  {selectedRepo.library ? (
                    <>
                      <span>·</span>
                      <span>{selectedRepo.library}</span>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
            {selectedRepo.error ? (
              <div className="mt-2 text-[10.5px] text-bad">{selectedRepo.error}</div>
            ) : null}
          </div>

          {selectedRepo.requiresVariant ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-ink">选择 GGUF 量化</span>
                <span className="text-[9.5px] text-ink3">
                  {selectedRepo.variants.length} 个文件
                </span>
              </div>
              <div className="max-h-[220px] space-y-1 overflow-y-auto pr-1">
                {selectedRepo.variants.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setVariant(row.id)}
                    className={cx(
                      "flex w-full items-center gap-3 rounded-[9px] border px-3 py-2 text-left",
                      variant === row.id
                        ? "border-accent-line bg-accent-soft"
                        : "border-line hover:border-line-strong",
                    )}
                  >
                    <span
                      className={cx(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                        variant === row.id ? "border-accent bg-accent text-on-accent" : "border-line-strong",
                      )}
                    >
                      {variant === row.id ? <Icon name="check" size={8} strokeWidth={3} /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">
                      {row.label}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-ink3">
                      {bytes(row.bytes)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-[10px] border border-line bg-well/30 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11.5px] font-medium text-ink">多个引擎共享这份权重</div>
                <div className="mt-0.5 text-[10px] leading-4 text-ink3">
                  只下载一份到 shared-models，授权引擎用软链读取；Splash 直接按绝对路径加载。
                </div>
              </div>
              <Switch
                checked={sharedMode}
                onChange={(next) => {
                  setSharedMode(next);
                  if (next && sharedTargets.length === 0 && targetEngine) {
                    setSharedTargets([targetEngine]);
                  }
                }}
                label="共享下载"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-ink">
                {sharedMode ? "授权给" : "下载到"}
              </span>
              {sharedMode ? (
                <span className="text-[9.5px] text-ink3">
                  已选 {sharedTargets.length} 个引擎
                </span>
              ) : null}
            </div>
            {candidateEngines.length === 0 ? (
              <div className="rounded-[9px] border border-line px-3 py-3 text-[10.5px] text-ink3">
                没有匹配这个格式的已安装引擎。
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setPage("engines");
                  }}
                  className="ml-1 text-accent hover:underline"
                >
                  去引擎页安装
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {candidateEngines.map((engine) => {
                  const selected = sharedMode
                    ? sharedTargets.includes(engine.id)
                    : targetEngine === engine.id;
                  return (
                    <button
                      key={engine.id}
                      type="button"
                      onClick={() => {
                        if (!sharedMode) {
                          setTargetEngine(engine.id);
                          return;
                        }
                        setSharedTargets((current) =>
                          current.includes(engine.id)
                            ? current.filter((id) => id !== engine.id)
                            : [...current, engine.id],
                        );
                      }}
                      className={cx(
                        "inline-flex h-[30px] items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium",
                        selected
                          ? "border-accent-line bg-accent-soft text-ink"
                          : "border-line text-ink2 hover:border-line-strong",
                      )}
                    >
                      <EngineMark engine={engine.id} accent={engine.accent} size={16} />
                      {engine.name}
                      {sharedMode && selected ? (
                        <Icon name="check" size={10} strokeWidth={3} className="text-accent" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {selectedRepo.format === "gguf" ? (
            <p className="text-[10px] leading-4 text-ink3">
              视觉投影与 DFlash2 draft 会跟着所选文件一起准备；单引擎下载到该引擎自己的目录，
              共享下载只保留一份并授权给所选引擎。
              {source === "modelScope"
                ? "ModelScope 走官方仓库；Splash 的单引擎安装器只支持 Hugging Face，请改用共享下载或其它引擎。"
                : "受限仓库需要在设置里填写 Hugging Face 访问令牌。"}
            </p>
          ) : null}

          <div className="flex justify-end gap-1.5 border-t border-line pt-3">
            <Button variant="ghost" onClick={() => setSelectedRepo(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              icon="download"
              loading={starting}
              disabled={
                Boolean(selectedRepo.error) ||
                (!sharedMode && !targetEngine) ||
                (sharedMode && sharedTargets.length === 0)
              }
              onClick={() => void download()}
            >
              下载 {bytes(selectedRepo.size)}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[240px] flex-1">
              <Icon
                name="search"
                size={13}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink3"
              />
              <Input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void runSearch(0);
                }}
                placeholder={
                  source === "modelScope"
                    ? "搜索 ModelScope 模型，例如 Qwen3.8-27B"
                    : "搜索 Hugging Face 模型，例如 Qwen3.8-27B"
                }
                className="h-[36px] pl-8"
              />
            </div>
            <Segmented
              size="sm"
              value={source}
              onChange={(next) => {
                const value = next as DownloadSource;
                setSource(value);
                void updateSettings({ hubSource: value });
                if (!sharedMode) {
                  const compatible = installed.filter(
                    (engine) => value !== "modelScope" || engine.id !== "splash",
                  );
                  if (!compatible.some((engine) => engine.id === targetEngine)) {
                    setTargetEngine(compatible[0]?.id ?? "");
                  }
                }
              }}
              options={[
                { value: "huggingFace", label: "Hugging Face" },
                { value: "hfMirror", label: "HF-Mirror" },
                { value: "modelScope", label: "ModelScope" },
              ]}
            />
            <Button size="sm" variant="primary" onClick={() => void runSearch(0)}>
              搜索
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-[9px] bg-well p-0.5">
              {[
                { value: "all", label: "全部" },
                { value: "gguf", label: "GGUF" },
                { value: "mlx", label: "MLX" },
              ].map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setFormat(item.value as typeof format)}
                  className={cx(
                    "h-[24px] rounded-[7px] px-2.5 text-[10.5px]",
                    format === item.value
                      ? "bg-surface text-ink shadow-sm"
                      : "text-ink3 hover:text-ink2",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-[9px] bg-well p-0.5">
              {sorts.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setSort(item.value)}
                  className={cx(
                    "h-[24px] rounded-[7px] px-2.5 text-[10.5px]",
                    sort === item.value
                      ? "bg-surface text-ink shadow-sm"
                      : "text-ink3 hover:text-ink2",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="ml-auto font-mono text-[9.5px] text-ink3">
              {result?.items.length ?? 0} 条
            </span>
          </div>

          <div className="min-h-[360px] max-h-[52vh] overflow-y-auto rounded-[12px] border border-line">
            {loading ? (
              <div className="flex h-[360px] items-center justify-center text-[11px] text-ink3">
                <Spinner size={12} />
                <span className="ml-2">正在搜索…</span>
              </div>
            ) : result?.error ? (
              <div className="flex h-[360px] flex-col items-center justify-center gap-2 px-6 text-center">
                <Icon name="warning" size={20} className="text-warn" />
                <div className="text-[11.5px] leading-5 text-ink3">{result.error}</div>
                {source === "huggingFace" ? (
                  <Button size="sm" variant="secondary" onClick={() => setSource("hfMirror")}>
                    用 HF-Mirror 重试
                  </Button>
                ) : null}
              </div>
            ) : !result || result.items.length === 0 ? (
              <div className="flex h-[360px] flex-col items-center justify-center text-center">
                <Icon name="search" size={20} className="text-ink3" />
                <div className="mt-2 text-[11.5px] text-ink3">没有匹配的 GGUF / MLX 仓库</div>
              </div>
            ) : (
              result.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-well/40"
                >
                  <ModelMark />
                  <button
                    type="button"
                    onClick={() => void openRepo(item)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="selectable break-all text-[12px] font-medium text-ink">
                        {item.id}
                      </span>
                      <Pill
                        tone={item.format === "gguf" ? "accent" : "info"}
                        className="h-[17px] px-1.5 text-[8.5px]"
                      >
                        {item.format.toUpperCase()}
                      </Pill>
                      {item.gated ? (
                        <Pill tone="warn" className="h-[17px] px-1.5 text-[8.5px]">
                          受限
                        </Pill>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] text-ink3">
                      <span>{compactNumber(item.downloads)} 下载</span>
                      <span>· {compactNumber(item.likes)} 喜欢</span>
                      {item.bytes ? <span>· {bytes(item.bytes)}</span> : null}
                      {item.lastModified ? (
                        <span>
                          ·{" "}
                          {relativeTime(new Date(item.lastModified).getTime() / 1000)}
                        </span>
                      ) : null}
                      {item.tags
                        .filter((tag) =>
                          ["mlx", "gguf", "vision", "reasoning"].includes(tag.toLowerCase()),
                        )
                        .slice(0, 3)
                        .map((tag) => (
                          <Tag key={tag}>{tag}</Tag>
                        ))}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openRepo(item)}
                    className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-full bg-well px-2.5 text-[10.5px] text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_9%,transparent)]"
                  >
                    <Icon name="download" size={10} />
                    选择
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between">
            <Button
              size="sm"
              variant="ghost"
              icon="chevronLeft"
              disabled={pageIndex === 0 || loading}
              onClick={() => void runSearch(Math.max(0, pageIndex - 1))}
            >
              上一页
            </Button>
            <span className="font-mono text-[9.5px] text-ink3">第 {pageIndex + 1} 页</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={!result?.hasMore || loading}
              onClick={() => void runSearch(pageIndex + 1)}
            >
              下一页
              <Icon name="chevronRight" size={11} />
            </Button>
          </div>

          {repoLoading ? (
            <div className="flex items-center justify-center gap-2 py-1 text-[10px] text-ink3">
              <Spinner size={10} />
              读取仓库文件…
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return String(value);
}

function ModelMark() {
  return (
    <span className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-[color-mix(in_oklab,#3B82F6_12%,var(--surface))] text-[#3B82F6]">
      <Icon name="models" size={15} />
    </span>
  );
}
