// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";

import { bytes, cx, shortModel } from "../lib/format";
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
  title = "选择模型",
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
        if (!needle) return true;
        return (
          model.id.toLowerCase().includes(needle) ||
          engine.name.toLowerCase().includes(needle)
        );
      });
  }, [engines, engineId, query]);

  return (
    <Modal open={open} onClose={onClose} title={title} width={660}>
      <div className="space-y-3">
        <SearchInput
          autoFocus
          value={query}
          onChange={setQuery}
          placeholder="搜索本机权重…"
        />
        <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-0.5">
          {rows.length === 0 ? (
            <Empty
              icon="models"
              title={query ? "没有匹配的模型" : "本机还没有权重"}
              detail={
                query
                  ? "换一个关键词，或者先在「模型」页下载。"
                  : "先在模型页下载一个权重；下载完成后这里会直接列出来。"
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
                    去下载模型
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
                    "flex w-full items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 tactile",
                    selected
                      ? "tactile-keycap border-accent-line/65"
                      : "border border-transparent hover:border-line hover:bg-well/65",
                  )}
                  style={
                    selected
                      ? {
                          backgroundImage:
                            "radial-gradient(220px circle at 0% 50%, var(--accent-soft), transparent 72%), linear-gradient(180deg, var(--raised) 0%, var(--surface) 100%)",
                        }
                      : undefined
                  }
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
                          常驻
                        </Pill>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 truncate text-[11.5px] text-ink3">
                      <span className="inline-flex items-center gap-1">
                        <EngineMark engine={engine.id} accent={engine.accent} size={13} />
                        <span>{engine.name}</span>
                      </span>
                      <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                      <span>{model.family ?? "本地权重"}</span>
                      <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                      <span className="font-mono">{bytes(model.bytes)}</span>
                    </div>
                  </div>
                  {selected ? (
                    <Icon name="check" size={14} className="shrink-0 text-accent" />
                  ) : (
                    <span className="shrink-0 text-[11px] text-ink3">选择</span>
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
  if (!engine) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 text-[11.5px] text-ink3 hover:text-ink"
      >
        <Icon name="models" size={13} />
        选择模型
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[11.5px] text-ink2 transition-colors hover:border-line-strong"
      title={model ?? "选择模型"}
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
