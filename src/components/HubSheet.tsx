// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "./Icon";
import { FamilyMark } from "./FamilyMark";
import {
  Button,
  EngineMark,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  Spinner,
  Switch,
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
  RepoInstall,
} from "../lib/types";
import { useApp } from "../store";

const sorts = [
  { value: "downloads", labelKey: "models.sortMostDownloads" },
  { value: "modified", labelKey: "models.sortRecentlyUpdated" },
  { value: "likes", labelKey: "models.sortMostLikes" },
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
  const { t } = useTranslation();
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const hubSource = useApp((state) => state.snapshot?.settings.hubSource);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const updateSettings = useApp((state) => state.updateSettings);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const toast = useApp((state) => state.toast);

  const [query, setQuery] = useState("");
  const initialSource = ((): DownloadSource => {
    const value = hubSource;
    return value === "hfMirror" || value === "modelScope"
      ? value
      : "huggingFace";
  })();
  const [source, setSource] = useState<DownloadSource>(initialSource);
  const [sort, setSort] = useState("downloads");
  const [format, setFormat] = useState<"all" | "gguf" | "mlx" | "draft">("all");
  const [pageIndex, setPageIndex] = useState(0);
  const [result, setResult] = useState<HubPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<HubRepo | null>(null);
  const [installs, setInstalls] = useState<RepoInstall[]>([]);
  const [repoLoading, setRepoLoading] = useState(false);
  const [targetEngine, setTargetEngine] = useState<string>("");
  const [variant, setVariant] = useState("");
  const [companion, setCompanion] = useState("");
  const [starting, setStarting] = useState(false);
  const [sharedMode, setSharedMode] = useState(false);
  const [sharedTargets, setSharedTargets] = useState<string[]>([]);
  const [autoTried, setAutoTried] = useState(false);

  const installed = useMemo(
    () => engines.filter((engine) => engine.installed),
    [engines],
  );

  // Monotonic request ids: a slower older response must never overwrite the
  // newest search results or repo detail.
  const searchSeqRef = useRef(0);
  const repoSeqRef = useRef(0);

  const runSearch = async (nextPage = 0) => {
    const seq = (searchSeqRef.current += 1);
    setLoading(true);
    try {
      const pageData = await api.hubSearch({
        query,
        sort,
        format: format === "all" ? "" : format,
        page: nextPage,
        source,
      });
      if (seq !== searchSeqRef.current) return;
      if (pageData.error && source === "huggingFace" && !autoTried) {
        setAutoTried(true);
        const mirror = await api.hubSearch({
          query,
          sort,
          format: format === "all" ? "" : format,
          page: nextPage,
          source: "hfMirror",
        });
        if (seq !== searchSeqRef.current) return;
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
      if (seq !== searchSeqRef.current) return;
      setResult({
        items: [],
        page: nextPage,
        hasMore: false,
        source,
        error: errorMessage(error),
      });
    } finally {
      if (seq === searchSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const next: DownloadSource =
      hubSource === "hfMirror" || hubSource === "modelScope"
        ? hubSource
        : "huggingFace";
    if (next !== source) setSource(next);
  }, [open, hubSource]);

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
      // Drop responses still in flight so they cannot repopulate a closed sheet.
      searchSeqRef.current += 1;
      repoSeqRef.current += 1;
      setLoading(false);
      setRepoLoading(false);
      setSelectedRepo(null);
      setInstalls([]);
      setQuery("");
      setPageIndex(0);
      setAutoTried(false);
    }
  }, [open]);

  const openRepo = async (item: HubItem) => {
    const seq = (repoSeqRef.current += 1);
    setRepoLoading(true);
    try {
      const [repo, localInstalls] = await Promise.all([
        api.hubRepo(item.id, source),
        api.repoInstalls(item.id).catch(() => [] as RepoInstall[]),
      ]);
      if (seq !== repoSeqRef.current) return;
      setSelectedRepo(repo);
      setInstalls(localInstalls);
      const compatible = installed.filter(
        (engine) =>
          source !== "modelScope" || sharedMode || engine.id !== "splash",
      );
      const suggested = repo.suggestedEngines.find((id) =>
        compatible.some((engine) => engine.id === id),
      );
      const fallback = compatible.find((engine) => engine.id === selectedEngineId)?.id;
      const first = suggested ?? fallback ?? compatible[0]?.id ?? "";
      // An installed copy already has a chosen build and destination;
      // preselect both so "检查更新" updates it in place instead of silently
      // switching variants or downloading a second copy.
      const local = localInstalls.find((row) => row.complete) ?? localInstalls[0];
      const localEngine =
        local?.engine && compatible.some((engine) => engine.id === local.engine)
          ? local.engine
          : null;
      setTargetEngine(localEngine ?? suggested ?? fallback ?? compatible[0]?.id ?? "");
      if (localInstalls.some((row) => row.shared)) {
        setSharedMode(true);
        let targets = first ? [first] : [];
        try {
          const shared = (await api.sharedModels()).find(
            (row) => row.repo.toLowerCase() === item.id.toLowerCase(),
          );
          if (seq !== repoSeqRef.current) return;
          const granted = (shared?.engines ?? []).filter((id) =>
            compatible.some((engine) => engine.id === id),
          );
          if (granted.length > 0) targets = granted;
        } catch {
          // The local scan is enough to offer the update; keep the fallback.
        }
        setSharedTargets(targets);
      } else {
        setSharedMode(false);
        setSharedTargets(first ? [first] : []);
      }
      const names = (local?.files ?? [])
        .filter((name) => !/ngram|mmproj|projector/i.test(name))
        .map((name) => name.toUpperCase());
      const detectedVariant =
        repo.variants
          .filter((row) => names.some((name) => name.includes(row.id.toUpperCase())))
          .sort((left, right) => right.id.length - left.id.length)[0]?.id ?? null;
      const installedVariant =
        local?.variant && repo.variants.some((row) => row.id === local.variant)
          ? local.variant
          : null;
      setVariant(installedVariant ?? detectedVariant ?? repo.variants[0]?.id ?? "");
      const group = repo.companions[0];
      const installedCompanion =
        local?.companion &&
        repo.companions.some((row) =>
          row.options.some((option) => option.id === local.companion),
        )
          ? local.companion
          : null;
      setCompanion(
        installedCompanion ?? (group?.required ? (group.options[0]?.id ?? "") : ""),
      );
    } catch (error) {
      if (seq !== repoSeqRef.current) return;
      toast("error", errorMessage(error));
    } finally {
      if (seq === repoSeqRef.current) setRepoLoading(false);
    }
  };

  const installedRepo = installs.length > 0;
  const isDraft = selectedRepo?.kind === "draft";
  const selectedVariant = selectedRepo?.variants.find((row) => row.id === variant);
  const companionBytes =
    selectedRepo?.companions.reduce((total, group) => {
      const option = group.options.find((row) => row.id === companion);
      return total + (option?.bytes ?? 0);
    }, 0) ?? 0;
  const downloadBytes =
    (selectedVariant?.bytes ?? selectedRepo?.size ?? 0) + companionBytes;
  const missingCompanion =
    selectedRepo?.companions.some(
      (group) =>
        group.required && !group.options.some((option) => option.id === companion),
    ) ?? false;

  const download = async () => {
    if (!selectedRepo) return;
    if (isDraft) {
      setStarting(true);
      try {
        await api.downloadDraft(
          selectedRepo.id,
          variant || null,
          source,
          installedRepo,
        );
        toast(
          "info",
          installedRepo
            ? t("models.draftUpdateCheck", { repo: selectedRepo.id })
            : t("models.draftInstall", { repo: selectedRepo.id }),
        );
        setSelectedRepo(null);
        onClose();
      } catch (error) {
        toast("error", errorMessage(error));
      } finally {
        setStarting(false);
      }
      return;
    }
    if (!sharedMode && !targetEngine) {
      toast("warning", t("models.needEngineRuntime"));
      return;
    }
    if (sharedMode && sharedTargets.length === 0) {
      toast("warning", t("models.sharedNeedEngine"));
      return;
    }
    setStarting(true);
    try {
      if (sharedMode) {
        await api.downloadSharedModel(
          sharedTargets,
          selectedRepo.id,
          variant || null,
          companion || null,
          source,
          installedRepo,
        );
        toast(
          "info",
          installedRepo
            ? t("models.updateCheckStart", { repo: selectedRepo.id })
            : t("models.sharedDownloadStart", { repo: selectedRepo.id, count: sharedTargets.length }),
        );
      } else {
        await api.downloadModel(
          targetEngine,
          selectedRepo.id,
          variant || null,
          companion || null,
          source,
          installedRepo,
        );
        toast(
          "info",
          installedRepo
            ? t("models.updateCheckStart", { repo: selectedRepo.id })
            : t("models.downloadStart", { repo: selectedRepo.id }),
        );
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
      title={t("models.modelHub")}
      width={920}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onManual();
            }}
            className="text-[11.5px] font-medium text-ink3 transition-colors hover:text-ink"
          >
            {t("models.manualRepoId")}
          </button>
          <span className="text-[11px] text-ink3">
            {result?.source ? t("models.sourceLabel", { source: result.source }) : ""}
          </span>
        </div>
      }
    >
      {selectedRepo ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setSelectedRepo(null)}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-ink3 transition-colors hover:text-ink"
          >
            <Icon name="chevronLeft" size={13} />
            {t("models.backToResults")}
          </button>

          <div className="rounded-[13px] border border-line bg-well/50 p-4">
            <div className="flex flex-wrap items-start gap-3">
              <FamilyMark id={selectedRepo.id} tags={selectedRepo.tags} size={38} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="selectable break-all text-[14px] font-semibold text-ink">
                    {selectedRepo.id}
                  </span>
                  <Tag>
                    {isDraft ? t("models.dflashDraftHead") : selectedRepo.format.toUpperCase()}
                  </Tag>
                  {selectedRepo.gated ? <Pill tone="warn">{t("models.gatedRepo")}</Pill> : null}
                  {installedRepo ? <Pill tone="good">{t("models.installed")}</Pill> : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-ink3">
                  <span className="font-mono">{bytes(selectedRepo.size)}</span>
                  <span>·</span>
                  <span>{t("models.fileCount", { count: selectedRepo.files.length })}</span>
                  {selectedRepo.library ? (
                    <>
                      <span>·</span>
                      <span>{selectedRepo.library}</span>
                    </>
                  ) : null}
                  {installedRepo ? (
                    <>
                      <span>·</span>
                      <span className="text-accent">
                        {t("models.updateOnlyChanged")}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
            {selectedRepo.error ? (
              <div className="mt-2 text-[11.5px] text-bad">{selectedRepo.error}</div>
            ) : null}
          </div>

          {selectedRepo.requiresVariant ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-ink">{t("models.selectQuant")}</span>
                <span className="text-[9.5px] text-ink3">
                  {t("models.quantCount", { count: selectedRepo.variants.length })}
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
                    {row.parts > 1 || row.missingParts > 0 ? (
                      <span className="shrink-0 rounded-full bg-well px-1.5 py-0.5 text-[9px] text-ink3">
                        {t("models.shardCount", { parts: row.parts, total: row.parts + row.missingParts })}
                      </span>
                    ) : null}
                    <span className="shrink-0 font-mono text-[10px] text-ink3">
                      {bytes(row.bytes)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {selectedRepo.companions.map((group) => (
            <div key={group.kind}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-ink">{group.label}</span>
                <span className="text-[9.5px] text-ink3">
                  {group.required ? t("models.requiredFillMissing") : t("models.optional")}
                </span>
              </div>
              {group.required ? (
                <p className="mb-1.5 text-[10px] leading-4 text-ink3">
                  {t("models.ngramNote")}
                </p>
              ) : null}
              <div className="max-h-[160px] space-y-1 overflow-y-auto pr-1">
                {group.required ? null : (
                  <button
                    type="button"
                    onClick={() => setCompanion("")}
                    className={cx(
                      "flex w-full items-center gap-3 rounded-[9px] border px-3 py-2 text-left",
                      companion === ""
                        ? "border-accent-line bg-accent-soft"
                        : "border-line hover:border-line-strong",
                    )}
                  >
                    <span
                      className={cx(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                        companion === ""
                          ? "border-accent bg-accent text-on-accent"
                          : "border-line-strong",
                      )}
                    >
                      {companion === "" ? (
                        <Icon name="check" size={8} strokeWidth={3} />
                      ) : null}
                    </span>
                    <span className="flex-1 text-[11px] text-ink">{t("models.noCompanion")}</span>
                  </button>
                )}
                {group.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setCompanion(option.id)}
                    className={cx(
                      "flex w-full items-center gap-3 rounded-[9px] border px-3 py-2 text-left",
                      companion === option.id
                        ? "border-accent-line bg-accent-soft"
                        : "border-line hover:border-line-strong",
                    )}
                  >
                    <span
                      className={cx(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                        companion === option.id
                          ? "border-accent bg-accent text-on-accent"
                          : "border-line-strong",
                      )}
                    >
                      {companion === option.id ? (
                        <Icon name="check" size={8} strokeWidth={3} />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">
                      {option.label}
                    </span>
                    {option.recommended ? (
                      <span className="shrink-0 rounded-full border border-accent-line bg-accent-soft px-1.5 py-0.5 text-[9px] text-accent">
                        {t("models.recommended")}
                      </span>
                    ) : null}
                    <span className="shrink-0 font-mono text-[10px] text-ink3">
                      {bytes(option.bytes)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          {!isDraft ? (
            <>
              <div className="rounded-[10px] border border-line bg-well/30 px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11.5px] font-medium text-ink">{t("models.shareWeightsTitle")}</div>
                    <div className="mt-0.5 text-[10px] leading-4 text-ink3">
                      {t("models.shareWeightsDetailSplash")}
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
                    label={t("models.sharedDownload")}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-ink">
                    {sharedMode ? t("models.grantTo") : t("models.downloadTo")}
                  </span>
                  {sharedMode ? (
                    <span className="text-[9.5px] text-ink3">
                      {t("models.selectedEngineCount", { count: sharedTargets.length })}
                    </span>
                  ) : null}
                </div>
                {candidateEngines.length === 0 ? (
                  <div className="rounded-[9px] border border-line px-3 py-3 text-[10.5px] text-ink3">
                    {t("models.noMatchingEngines")}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openSettingsSection("engines");
                      }}
                      className="ml-1 text-accent hover:underline"
                    >
                      {t("models.installInEngines")}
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
            </>
          ) : (
            <div className="rounded-[10px] border border-accent-line bg-accent-soft/40 px-3 py-2.5">
              <div className="text-[11.5px] font-medium text-ink">{t("models.installToSplash")}</div>
              <div className="mt-0.5 text-[10px] leading-4 text-ink3">
                {t("models.draftInstallNote")}
              </div>
            </div>
          )}

          {selectedRepo.format === "gguf" && !isDraft ? (
            <p className="text-[10px] leading-4 text-ink3">
              {t("models.visionDraftNote")}
              {source === "modelScope"
                ? t("models.modelScopeNote")
                : t("models.gatedTokenNote")}
            </p>
          ) : null}

          <div className="flex justify-end gap-1.5 border-t border-line pt-3">
            <Button variant="ghost" onClick={() => setSelectedRepo(null)}>
              {t("models.cancel")}
            </Button>
            <Button
              variant="primary"
              icon="download"
              loading={starting}
              disabled={
                Boolean(selectedRepo.error) ||
                missingCompanion ||
                (!isDraft &&
                  ((!sharedMode && !targetEngine) ||
                    (sharedMode && sharedTargets.length === 0)))
              }
              onClick={() => void download()}
            >
              {installedRepo
                ? t("models.checkUpdates")
                : isDraft
                  ? t("models.installDraftSize", { size: bytes(downloadBytes) })
                  : t("models.downloadSize", { size: bytes(downloadBytes) })}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              autoFocus
              value={query}
              onChange={setQuery}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") void runSearch(0);
              }}
              placeholder={
                source === "modelScope"
                  ? t("models.searchPlaceholderModelScope")
                  : t("models.searchPlaceholderHf")
              }
              containerClassName="min-w-[240px] flex-1"
            />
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
              {t("models.search")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              size="sm"
              value={format}
              onChange={(value) => setFormat(value as typeof format)}
              options={[
                { value: "all", label: t("models.all") },
                { value: "gguf", label: "GGUF" },
                { value: "mlx", label: "MLX" },
                { value: "draft", label: t("models.draftHead") },
              ]}
            />
            <Segmented
              size="sm"
              value={sort}
              onChange={setSort}
              options={sorts.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
            />
            <span className="ml-auto font-mono text-[11px] text-ink3">
              {t("models.resultCount", { count: result?.items.length ?? 0 })}
            </span>
          </div>

          <div className="min-h-[360px] max-h-[52vh] overflow-y-auto rounded-[13px] border border-line bg-surface">
            {loading ? (
              <div className="flex h-[360px] items-center justify-center text-[12px] text-ink3">
                <Spinner size={13} />
                <span className="ml-2">{t("models.searching")}</span>
              </div>
            ) : result?.error ? (
              <div className="flex h-[360px] flex-col items-center justify-center gap-2.5 px-6 text-center">
                <Icon name="warning" size={22} className="text-warn" />
                <div className="text-[12.5px] leading-5 text-ink3">{result.error}</div>
                {source === "huggingFace" ? (
                  <Button size="sm" variant="secondary" onClick={() => setSource("hfMirror")}>
                    {t("models.retryWithMirror")}
                  </Button>
                ) : null}
              </div>
            ) : !result || result.items.length === 0 ? (
              <div className="flex h-[360px] flex-col items-center justify-center text-center">
                <Icon name="search" size={22} className="text-ink3" />
                <div className="mt-2 text-[12.5px] text-ink3">{t("models.noHubResults")}</div>
              </div>
            ) : (
              result.items.map((item) => (
                <div
                  key={item.id}
                  className="group flex items-center gap-3 border-b border-line px-4 py-3 transition-colors duration-150 last:border-b-0 hover:bg-well/55"
                >
                  <FamilyMark id={item.id} tags={item.tags} />
                  <button
                    type="button"
                    onClick={() => void openRepo(item)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="selectable break-all text-[13px] font-medium text-ink">
                        {item.id}
                      </span>
                      <Pill
                        tone={
                          item.kind === "draft"
                            ? "info"
                            : item.format === "gguf"
                              ? "accent"
                              : "info"
                        }
                        className="h-[18px] px-1.5 text-[10px]"
                      >
                        {item.kind === "draft" ? "DFLASH2" : item.format.toUpperCase()}
                      </Pill>
                      {item.gated ? (
                        <Pill tone="warn" className="h-[18px] px-1.5 text-[10px]">
                          {t("models.gated")}
                        </Pill>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink3">
                      <span>{t("models.downloadStat", { count: compactNumber(item.downloads) })}</span>
                      <span>· {t("models.likesStat", { count: compactNumber(item.likes) })}</span>
                      {item.bytes ? <span>· {bytes(item.bytes)}</span> : null}
                      {item.lastModified ? (
                        <span>
                          ·{" "}
                          {relativeTime(new Date(item.lastModified).getTime() / 1000)}
                        </span>
                      ) : null}
                      {item.tags
                        .filter((tag) =>
                          [
                            "mlx",
                            "gguf",
                            "vision",
                            "reasoning",
                            "dflash2",
                            "draft-model",
                          ].includes(tag.toLowerCase()),
                        )
                        .slice(0, 3)
                        .map((tag) => (
                          <Tag key={tag}>{tag}</Tag>
                        ))}
                    </div>
                  </button>
                  <Button
                    size="xs"
                    variant="secondary"
                    pill
                    icon="download"
                    onClick={() => void openRepo(item)}
                  >
                    {t("models.select")}
                  </Button>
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
              {t("models.prevPage")}
            </Button>
            <span className="font-mono text-[11px] text-ink3">{t("models.pageIndicator", { page: pageIndex + 1 })}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={!result?.hasMore || loading}
              onClick={() => void runSearch(pageIndex + 1)}
            >
              {t("models.nextPage")}
              <Icon name="chevronRight" size={11} />
            </Button>
          </div>

          {repoLoading ? (
            <div className="flex items-center justify-center gap-2 py-1 text-[10px] text-ink3">
              <Spinner size={10} />
              {t("models.loadingRepoFiles")}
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
