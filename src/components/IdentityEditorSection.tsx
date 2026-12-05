// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";

import { api, errorMessage } from "../lib/api";
import { isImageModel } from "../lib/capabilities";
import { shortModel } from "../lib/format";
import type { SelfIdentity } from "../lib/types";
import { useApp } from "../store";
import { Icon } from "./Icon";
import { Button, Field, Input, LocalImage, Tag, Textarea, cx } from "./ui";

const MAX_REFERENCE_IMAGES = 4;

export function emptySelfIdentity(): SelfIdentity {
  return {
    name: "",
    genderAge: "",
    body: "",
    appearance: "",
    style: "",
    imagePrompt: "",
    imageSeed: null,
    imageModel: null,
    referenceImages: [],
  };
}

function generateRandomSeed(): number {
  return Math.floor(100000 + Math.random() * 899999999);
}

export function IdentityEditorSection({
  value,
  onChange,
  personaId,
  target = "assistant",
  compact = false,
}: {
  value: SelfIdentity;
  onChange: (next: SelfIdentity) => void;
  personaId?: string | null;
  target?: "assistant" | "user";
  compact?: boolean;
}) {
  const isUser = target === "user";
  const photoWord = isUser ? "本人照片" : "形象照";
  const toast = useApp((state) => state.toast);
  const engines = useApp((state) => state.snapshot?.engines ?? []);
  const [generating, setGenerating] = useState(false);
  const [picking, setPicking] = useState(false);

  const imageModels = useMemo(
    () => engines.flatMap((engine) => engine.models).filter(isImageModel),
    [engines],
  );
  const hasImageModel = imageModels.length > 0;

  const updateField = <K extends keyof SelfIdentity>(key: K, nextVal: SelfIdentity[K]) => {
    onChange({ ...value, [key]: nextVal });
  };

  const handlePickImages = async () => {
    const remaining = MAX_REFERENCE_IMAGES - value.referenceImages.length;
    if (remaining <= 0) {
      toast("warning", `最多可保存 ${MAX_REFERENCE_IMAGES} 张${photoWord}`);
      return;
    }
    setPicking(true);
    try {
      const picked = await api.pickImages();
      if (!picked.length) return;
      const saved: string[] = [];
      for (const path of picked.slice(0, remaining)) {
        const persisted = await api.saveIdentityImage(path);
        saved.push(persisted);
      }
      if (saved.length) {
        const merged = Array.from(new Set([...value.referenceImages, ...saved])).slice(
          0,
          MAX_REFERENCE_IMAGES,
        );
        onChange({ ...value, referenceImages: merged });
        toast("success", `已存档 ${saved.length} 张${photoWord}`);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setPicking(false);
    }
  };

  const handleGeneratePortrait = async () => {
    if (!hasImageModel || generating) return;
    const hasCustomText = Boolean(
      value.imagePrompt.trim() ||
        value.appearance.trim() ||
        value.body.trim() ||
        value.name.trim(),
    );
    if (!hasCustomText) {
      toast("warning", `请先填写名字、外貌特征或生图锚点再生成${photoWord}`);
      return;
    }
    setGenerating(true);
    try {
      const promptParts = [
        value.imagePrompt.trim() ||
          [value.name, value.genderAge, value.body, value.appearance, value.style]
            .map((part) => part.trim())
            .filter(Boolean)
            .join(", "),
      ].filter(Boolean);
      const chosenSeed = value.imageSeed ?? generateRandomSeed();
      const res = await api.generateIdentityPortrait({
        personaId: isUser ? null : personaId ?? null,
        prompt: promptParts[0] || null,
        seed: chosenSeed,
        model: value.imageModel ?? null,
        useExistingReference: value.referenceImages.length > 0,
        referenceImages: value.referenceImages,
        target: isUser ? "user" : "assistant",
      });
      const nextRefs = Array.from(
        new Set([res.path, ...value.referenceImages]),
      ).slice(0, MAX_REFERENCE_IMAGES);
      onChange({
        ...value,
        imageSeed: value.imageSeed ?? res.seed,
        imageModel: value.imageModel ?? res.model,
        referenceImages: nextRefs,
      });
      toast(
        "success",
        `${isUser ? "本人照片" : "定妆照"}已生成并锁定 seed ${value.imageSeed ?? res.seed}`,
      );
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setGenerating(false);
    }
  };

  const setPrimary = (targetPath: string) => {
    const rest = value.referenceImages.filter((item) => item !== targetPath);
    updateField("referenceImages", [targetPath, ...rest]);
  };

  const removeImage = (targetPath: string) => {
    updateField(
      "referenceImages",
      value.referenceImages.filter((item) => item !== targetPath),
    );
  };

  return (
    <div className={cx("rounded-[12px] border border-line bg-well/35 p-3.5 space-y-3", compact && "p-3")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-ink">
            {isUser ? "个人画像与形象一致性" : "自我档案与形象一致性"}
          </div>
          <div className="text-[11px] text-ink3">
            {isUser
              ? "让 AI 记住你的名字、身材与长相，并用本人照片和固定 seed 在每次画你时保持同一个人"
              : "让 AI 知道自己的名字、身材与长相，并用形象照和固定 seed 保持每次拍出来的样子一致"}
          </div>
        </div>
        {value.referenceImages.length ? (
          <Tag>
            {value.referenceImages.length} 张{isUser ? "照片" : "证据"}
          </Tag>
        ) : null}
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label="名字 / 称呼" hint="最多 32 字">
          <Input
            value={value.name}
            maxLength={32}
            placeholder={isUser ? "例如：我的名字、朋友怎么叫你" : "例如：小闪、林夏"}
            onChange={(event) => updateField("name", event.target.value)}
          />
        </Field>
        <Field label="性别与年龄" hint="例如：22岁女生">
          <Input
            value={value.genderAge}
            maxLength={48}
            placeholder="例如：22岁女生"
            onChange={(event) => updateField("genderAge", event.target.value)}
          />
        </Field>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label="身高与身材">
          <Input
            value={value.body}
            maxLength={240}
            placeholder="例如：身高165cm，身材纤细匀称"
            onChange={(event) => updateField("body", event.target.value)}
          />
        </Field>
        <Field label="穿搭与风格">
          <Input
            value={value.style}
            maxLength={300}
            placeholder="例如：米白针织开衫、浅蓝牛仔、日常自然光"
            onChange={(event) => updateField("style", event.target.value)}
          />
        </Field>
      </div>

      <Field label="长相特征" hint="五官、脸型、肤色、发型、瞳色">
        <Textarea
          rows={2}
          value={value.appearance}
          maxLength={500}
          placeholder="例如：鹅蛋脸，皮肤清透，琥珀棕杏眼，深栗色齐肩微卷发配轻薄空气刘海"
          onChange={(event) => updateField("appearance", event.target.value)}
        />
      </Field>

      <Field
        label="生图外貌锚点 (Image Prompt)"
        hint={
          isUser
            ? "每次画你时自动复用的固定特征描述，建议用英文写清年龄/身材/五官/发型"
            : "每次画自己时自动复用的固定特征描述，建议用英文写清年龄/身材/五官/发型"
        }
      >
        <Textarea
          rows={2}
          value={value.imagePrompt}
          maxLength={1200}
          placeholder="e.g. a 22-year-old East Asian woman, 165cm slim build, oval face, amber-brown eyes, shoulder-length dark chestnut wavy hair..."
          onChange={(event) => updateField("imagePrompt", event.target.value)}
        />
      </Field>

      <div className="grid gap-2.5 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="固定生图种子 (Seed)" hint="留空则首次生成时自动锁定">
          <div className="flex items-center gap-1.5">
            <Input
              type="number"
              min={1}
              value={value.imageSeed ?? ""}
              placeholder="例如 20260421"
              onChange={(event) => {
                const raw = event.target.value.trim();
                if (!raw) {
                  updateField("imageSeed", null);
                  return;
                }
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  updateField("imageSeed", parsed);
                }
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              icon="refresh"
              onClick={() => updateField("imageSeed", generateRandomSeed())}
            >
              随机
            </Button>
          </div>
        </Field>
        {value.imageModel ? (
          <div className="flex h-[34px] items-center gap-1.5 rounded-[9px] border border-line bg-surface px-2.5 text-[11px] text-ink2">
            <Icon name="image" size={12} className="shrink-0 text-accent" />
            <span className="max-w-[160px] truncate font-mono" title={value.imageModel}>
              {shortModel(value.imageModel)}
            </span>
            <button
              type="button"
              title="清除锁定图像模型"
              onClick={() => updateField("imageModel", null)}
              className="text-ink3 hover:text-ink"
            >
              <Icon name="close" size={11} />
            </button>
          </div>
        ) : null}
      </div>

      <div className="border-t border-line/70 pt-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-medium text-ink">
              {isUser ? "本人照片 / 参考图" : "形象照 / 图片证据"}（最多 {MAX_REFERENCE_IMAGES} 张）
            </div>
            <div className="text-[11px] text-ink3">
              {isUser
                ? "画你本人（自拍、头像、日常照、换装）时会自动带上主图做参考，保持同一个人"
                : "画自己的自拍或日常照时会自动带上主图做参考，保持同一个人"}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              icon="image"
              loading={picking}
              disabled={value.referenceImages.length >= MAX_REFERENCE_IMAGES || generating}
              onClick={() => void handlePickImages()}
            >
              选择图片
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon="spark"
              loading={generating}
              disabled={!hasImageModel || picking}
              title={
                hasImageModel
                  ? isUser
                    ? "按当前外貌锚点与 seed 生成你的形象照并锁定存档"
                    : "按当前外貌锚点与 seed 生成定妆照并锁定存档"
                  : "请先在模型页安装一个图像模型"
              }
              onClick={() => void handleGeneratePortrait()}
            >
              {generating ? "生成中…" : isUser ? "生成形象照" : "生成定妆照"}
            </Button>
          </div>
        </div>

        {value.referenceImages.length ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {value.referenceImages.map((path, index) => (
              <div
                key={path}
                className={cx(
                  "group relative overflow-hidden rounded-[10px] border bg-surface",
                  index === 0 ? "border-accent-line" : "border-line",
                )}
              >
                <button
                  type="button"
                  onClick={() => void api.openPath(path).catch((error) => toast("error", errorMessage(error)))}
                  className="block aspect-square w-full overflow-hidden bg-well"
                  title="点击查看大图"
                >
                  <LocalImage path={path} className="h-full w-full object-cover" />
                </button>
                {index === 0 ? (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-1.5 py-[1px] text-[9.5px] font-medium text-white shadow-sm">
                    主图
                  </span>
                ) : null}
                <div className="flex items-center justify-between gap-1 border-t border-line bg-surface/95 px-1.5 py-1 text-[10.5px]">
                  {index === 0 ? (
                    <span className="text-ink3">当前主形象</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPrimary(path)}
                      className="text-accent hover:underline"
                    >
                      设为主图
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeImage(path)}
                    aria-label="移除形象照"
                    className="text-ink3 hover:text-bad"
                  >
                    移除
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-[9px] border border-dashed border-line px-3 py-2.5 text-[11px] text-ink3">
            {hasImageModel
              ? isUser
                ? "还没有存档本人照片。可以点击「生成形象照」或「选择图片」，上传一张你最满意的本人照片效果最好。"
                : "还没有存档形象照。可以点击「生成定妆照」或「选择图片」，也可以在对话画图后点击「设为形象照」。"
              : "还没有存档本人照片。可点击「选择图片」上传参考照，或安装图像模型后生成定妆照。"}
          </div>
        )}
      </div>
    </div>
  );
}
