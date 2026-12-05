// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import { api, errorMessage } from "../lib/api";
import type { VoiceDraft, VoiceGender, VoicePreset } from "../lib/types";
import { useApp } from "../store";
import { Button, Field, Input, Modal, Segmented, Textarea } from "./ui";

const DEFAULT_SAMPLE_TEXT = "晚上好，今天想聊点什么？";

interface EditorState {
  name: string;
  gender: VoiceGender;
  tagline: string;
  style: string;
  sampleText: string;
  seed: string;
  voice: string;
}

function normalizeGender(raw?: string | null): VoiceGender {
  if (raw === "male" || raw === "female" || raw === "other") {
    return raw;
  }
  return "female";
}

function makeInitialState(preset: VoicePreset | null): EditorState {
  if (!preset) {
    return {
      name: "",
      gender: "female",
      tagline: "",
      style: "",
      sampleText: DEFAULT_SAMPLE_TEXT,
      seed: "",
      voice: "",
    };
  }
  return {
    name: preset.name,
    gender: normalizeGender(preset.gender),
    tagline: preset.tagline,
    style: preset.style,
    sampleText: preset.sampleText || DEFAULT_SAMPLE_TEXT,
    seed: preset.seed ? String(preset.seed) : "",
    voice: preset.voice ?? "",
  };
}

function syncVoicesInStore(list: VoicePreset[]) {
  const current = useApp.getState().snapshot;
  if (current) {
    useApp.setState({ snapshot: { ...current, voices: list } });
  }
}

function parseSeed(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function VoiceEditorModal({
  open,
  onClose,
  preset,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  preset: VoicePreset | null;
  onSaved?: (list: VoicePreset[], saved?: VoicePreset) => void;
}) {
  const toast = useApp((state) => state.toast);
  const [form, setForm] = useState<EditorState>(() => makeInitialState(preset));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [auditionBusy, setAuditionBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const signature = `${form.style}\0${form.voice}\0${form.seed}\0${form.sampleText}`;
  const signatureRef = useRef(signature);
  signatureRef.current = signature;

  useEffect(() => {
    if (!open) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlaying(false);
      return;
    }
    setForm(makeInitialState(preset));
    setSaving(false);
    setConfirmDelete(false);
  }, [open, preset]);

  useEffect(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(false);
  }, [signature]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
    },
    [],
  );

  const toggleAudition = async () => {
    const audio = audioRef.current;
    if (audio) {
      if (audio.paused) {
        void audio.play().catch(() => toast("error", "试听播放失败"));
      } else {
        audio.pause();
      }
      return;
    }
    const text = form.sampleText.trim() || DEFAULT_SAMPLE_TEXT;
    const instructions = form.style.trim() || null;
    const voice = form.voice.trim() || null;
    const seed = parseSeed(form.seed);
    if (!instructions && !voice) {
      toast("warning", "请先填写音色描述或内置音色名");
      return;
    }
    setAuditionBusy(true);
    const requested = signature;
    try {
      const path = await api.synthesizeSpeech({
        text,
        instructions,
        voice,
        seed,
      });
      if (signatureRef.current !== requested) return;
      const next = new Audio(convertFileSrc(path));
      next.addEventListener("play", () => setPlaying(true));
      next.addEventListener("pause", () => setPlaying(false));
      next.addEventListener("ended", () => setPlaying(false));
      audioRef.current = next;
      await next.play();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setAuditionBusy(false);
    }
  };

  const submit = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast("warning", "请填写音色名称");
      return;
    }
    const trimmedStyle = form.style.trim();
    const trimmedVoice = form.voice.trim();
    if (!trimmedStyle && !trimmedVoice) {
      toast("warning", "请填写音色描述或内置音色名");
      return;
    }
    const seedTrimmed = form.seed.trim();
    let parsedSeed: number | null = null;
    if (seedTrimmed) {
      parsedSeed = parseSeed(seedTrimmed);
      if (parsedSeed === null) {
        toast("warning", "固定种子需要是正整数");
        return;
      }
    }
    const draft: VoiceDraft = {
      name: trimmedName,
      gender: form.gender,
      tagline: form.tagline.trim(),
      style: trimmedStyle,
      voice: trimmedVoice || null,
      seed: parsedSeed,
      sampleText: form.sampleText.trim() || DEFAULT_SAMPLE_TEXT,
    };

    setSaving(true);
    try {
      if (preset) {
        const list = await api.updateVoice(preset.id, draft);
        syncVoicesInStore(list);
        const saved = list.find((item) => item.id === preset.id);
        toast("success", `已更新「${trimmedName}」`);
        onSaved?.(list, saved);
        onClose();
      } else {
        const prevIds = new Set(
          (useApp.getState().snapshot?.voices ?? []).map((item) => item.id),
        );
        const list = await api.createVoice(draft);
        syncVoicesInStore(list);
        const created = list.find((item) => !prevIds.has(item.id));
        toast("success", `已创建「${trimmedName}」`);
        onSaved?.(list, created);
        onClose();
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!preset || !preset.builtin) return;
    setSaving(true);
    try {
      const list = await api.resetVoice(preset.id);
      syncVoicesInStore(list);
      const restored = list.find((item) => item.id === preset.id);
      toast("success", `已恢复「${preset.name}」的默认设定`);
      onSaved?.(list, restored);
      onClose();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!preset) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      const list = await api.deleteVoice(preset.id);
      syncVoicesInStore(list);
      toast("success", `已删除「${preset.name}」`);
      onSaved?.(list);
      onClose();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={preset ? `编辑音色 · ${preset.name}` : "新建音色预设"}
      width={560}
      footer={
        <>
          {preset ? (
            <>
              <Button
                variant={confirmDelete ? "danger" : "ghost"}
                size="sm"
                icon="trash"
                disabled={saving}
                className="mr-auto"
                onClick={() => void handleDelete()}
              >
                {confirmDelete ? "再次点击确认删除" : "删除"}
              </Button>
              {preset.builtin ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="restore"
                  disabled={saving}
                  onClick={() => void handleReset()}
                >
                  恢复预设默认
                </Button>
              ) : null}
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              icon={playing ? "pause" : "speaker"}
              disabled={auditionBusy || saving}
              className="mr-auto"
              onClick={() => void toggleAudition()}
            >
              {auditionBusy ? "生成中…" : playing ? "暂停试听" : "试听"}
            </Button>
          )}
          {preset ? (
            <Button
              variant="secondary"
              size="sm"
              icon={playing ? "pause" : "speaker"}
              disabled={auditionBusy || saving}
              onClick={() => void toggleAudition()}
            >
              {auditionBusy ? "生成中…" : playing ? "暂停试听" : "试听"}
            </Button>
          ) : null}
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="名称" hint="最多 32 字">
            <Input
              value={form.name}
              maxLength={32}
              placeholder="例如：深夜电台、元气学妹"
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-ink2">分类</span>
            <Segmented
              value={form.gender}
              onChange={(gender) => setForm({ ...form, gender })}
              options={[
                { value: "female", label: "女声" },
                { value: "male", label: "男声" },
                { value: "other", label: "其他" },
              ]}
            />
          </div>
        </div>

        <Field label="特征标签" hint="3 个短词概括，例如：低沉 · 微哑 · 从容">
          <Input
            value={form.tagline}
            maxLength={80}
            placeholder="例如：清亮 · 灵动 · 偏快"
            onChange={(event) => setForm({ ...form, tagline: event.target.value })}
          />
        </Field>

        <Field
          label="音色描述 (VoiceDesign 指令)"
          hint="写明性别年龄、音色质感、语速节奏、情绪底色和负面约束，越具体越稳定"
        >
          <Textarea
            rows={4}
            value={form.style}
            maxLength={1200}
            placeholder="例如：二十五岁左右温柔女声，音色柔和温暖带轻柔气声，语速放慢，像深夜在耳边轻声说话，不要播音腔。"
            onChange={(event) => setForm({ ...form, style: event.target.value })}
          />
        </Field>

        <Field label="试听台词" hint="点击试听按钮时朗读这句">
          <Input
            value={form.sampleText}
            maxLength={240}
            placeholder={DEFAULT_SAMPLE_TEXT}
            onChange={(event) => setForm({ ...form, sampleText: event.target.value })}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="固定种子 (Seed)" hint="可选：正整数，锁定同一说话人声线">
            <Input
              value={form.seed}
              inputMode="numeric"
              placeholder="例如：20260421（留空用默认）"
              onChange={(event) =>
                setForm({ ...form, seed: event.target.value.replace(/\D/g, "") })
              }
            />
          </Field>
          <Field label="内置音色名" hint="可选：仅 CustomVoice / Kokoro 模型使用">
            <Input
              value={form.voice}
              maxLength={64}
              placeholder="例如：Serena、zf_xiaoni"
              onChange={(event) => setForm({ ...form, voice: event.target.value })}
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
