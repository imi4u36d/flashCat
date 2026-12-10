// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { bytes, cx, shortModel } from "../lib/format";
import { isImageModel, isSpeechModel } from "../lib/capabilities";
import type { EngineView, ModelRow } from "../lib/types";
import { FamilyMark } from "./FamilyMark";
import { Icon } from "./Icon";
import { Button, EngineMark, Empty, Modal, Pill, SearchInput } from "./ui";

export function ModelPicker({
  open,
  onClose,
  engines,
  engineId,
  value,
  onPick,
  title,
  footerHint,
  onGoModels,
}: {
  open: boolean;
  onClose: () => void;
  engines: EngineView[];
  engineId?: string | null;
  value?: string | null;
  onPick: (engine: EngineView, model: ModelRow) => void;
  title?: string;
  footerHint?: string;
  onGoModels?: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const scoped = engineId
      ? engines.filter((engine) => engine.id === engineId)
      : engines;
    const needle = query.trim().toLowerCase();
    return scoped
      .flatMap((engine) =>
        engine.models.map((model) => ({
          engine,
          model,
          loaded:
            engine.runtime.model === model.id ||
            engine.runtime.loadedModels.includes(model.id),
        })),
      )
      .filter(({ model, engine }) => {
        // Drawing is a capability, not a chat model. Image weights stay out of
        // the conversation picker; the generate_images tool picks them itself.
        if (isImageModel(model)) return false;
        // Same for voice weights: the generate_speech tool owns them.
        if (isSpeechModel(model)) return false;
        if (!needle) return true;
        return (
          model.id.toLowerCase().includes(needle) ||
          engine.name.toLowerCase().includes(needle)
        );
      });
  }, [engines, engineId, query]);

  return (
    <Modal open={open} onClose={onClose} title={title ?? t("models.selectModel")} width={660}>
      <div className="space-y-3">
        <SearchInput
          autoFocus
          value={query}
          onChange={setQuery}
          placeholder={t("models.searchLocalWeights")}
        />
        <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-0.5">
          {rows.length === 0 ? (
            <Empty
              icon="models"
              title={query ? t("models.pickerNoMatches") : t("models.pickerNoWeights")}
              detail={
                query
                  ? t("models.pickerNoMatchesHint")
                  : t("models.pickerNoWeightsHint")
              }
              action={
                onGoModels ? (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="download"
                    onClick={() => {
                      onClose();
                      onGoModels();
                    }}
                  >
                    {t("models.goDownloadModels")}
                  </Button>
                ) : null
              }
            />
          ) : (
            rows.map(({ engine, model, loaded }) => {
              const selected = value === model.id;
              return (
                <button
                  key={`${engine.id}:${model.id}`}
                  type="button"
                  onClick={() => {
                    onPick(engine, model);
                    onClose();
                  }}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-[10px] px-3.5 py-2.5 text-left transition-colors duration-150 tactile",
                    selected
                      ? "border border-accent-line/50 bg-accent-soft/60"
                      : "border border-transparent hover:bg-well/70",
                  )}
                >
                  <FamilyMark id={model.id} hint={model.family} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-ink">
                        {shortModel(model.id)}
                      </span>
                      {model.quantization ? (
                        <Pill tone="neutral" className="h-[19px] px-1.5 font-mono text-[10.5px]">
                          {model.quantization}
                        </Pill>
                      ) : null}
                      {loaded ? (
                        <Pill tone="good" dot className="h-[19px] px-1.5 text-[10.5px]">
                          {t("models.resident")}
                        </Pill>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 truncate text-[11.5px] text-ink3">
                      <span className="inline-flex items-center gap-1">
                        <EngineMark engine={engine.id} accent={engine.accent} size={13} />
                        <span>{engine.name}</span>
                      </span>
                      <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                      <span>{model.family ?? t("models.localWeights")}</span>
                      <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                      <span className="font-mono">{bytes(model.bytes)}</span>
                    </div>
                  </div>
                  {selected ? (
                    <Icon name="check" size={14} className="shrink-0 text-accent" />
                  ) : (
                    <span className="shrink-0 text-[11px] text-ink3">{t("models.select")}</span>
                  )}
                </button>
              );
            })
          )}
        </div>
        {footerHint ? (
          <p className="text-[11px] leading-4 text-ink3">{footerHint}</p>
        ) : null}
      </div>
    </Modal>
  );
}

export function ModelButton({
  engine,
  model,
  quant,
  onClick,
}: {
  engine: EngineView | undefined;
  model: string | null;
  quant?: string | null;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  if (!engine) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 text-[11.5px] text-ink3 hover:text-ink"
      >
        <Icon name="models" size={13} />
        {t("models.selectModel")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[11.5px] text-ink2 transition-colors hover:border-line-strong"
      title={model ?? t("models.selectModel")}
    >
      <EngineMark engine={engine.id} accent={engine.accent} size={18} />
      <span className="max-w-[190px] truncate font-medium text-ink">
        {shortModel(model)}
      </span>
      {quant ? (
        <span className="shrink-0 font-mono text-[9.5px] text-ink3">{quant}</span>
      ) : null}
      <Icon name="chevronDown" size={11} className="shrink-0 text-ink3" />
    </button>
  );
}
