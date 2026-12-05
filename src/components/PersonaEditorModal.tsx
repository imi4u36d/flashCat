// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";

import { api, errorMessage } from "../lib/api";
import type {
  Persona,
  PersonaDraft,
  PersonaIconName,
  SelfIdentity,
  Settings,
} from "../lib/types";
import { useApp } from "../store";
import { Icon, type IconName } from "./Icon";
import { emptySelfIdentity, IdentityEditorSection } from "./IdentityEditorSection";
import {
  Button,
  Field,
  Input,
  Modal,
  Segmented,
  Slider,
  Switch,
  Textarea,
  cx,
} from "./ui";

export const PERSONA_ICONS: Array<{ id: PersonaIconName; label: string }> = [
  { id: "chat", label: "聊天" },
  { id: "heart", label: "陪伴" },
  { id: "bolt", label: "损友" },
  { id: "terminal", label: "开发" },
  { id: "book", label: "写作" },
  { id: "spark", label: "灵感" },
  { id: "persona", label: "人物" },
];

const VALID_ICON_SET = new Set<string>(PERSONA_ICONS.map((item) => item.id));

export function resolvePersonaIcon(icon?: string | null): IconName {
  if (icon && VALID_ICON_SET.has(icon)) {
    return icon as IconName;
  }
  return "persona";
}

interface EditorState {
  name: string;
  tagline: string;
  icon: PersonaIconName;
  systemPrompt: string;
  thinkingChoice: "inherit" | "off" | "on";
  reasoningEffort: "low" | "medium" | "high" | "xhigh";
  overrideSampling: boolean;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  presencePenalty: number;
  repetitionPenalty: number;
  identity: SelfIdentity;
}

function hasSamplingOverride(persona: Persona | null): boolean {
  if (!persona) return false;
  return (
    persona.temperature !== null ||
    persona.topP !== null ||
    persona.topK !== null ||
    persona.minP !== null ||
    persona.presencePenalty !== null ||
    persona.repetitionPenalty !== null
  );
}

function makeInitialState(persona: Persona | null, settings: Settings): EditorState {
  if (!persona) {
    return {
      name: "",
      tagline: "",
      icon: "chat",
      systemPrompt: "",
      thinkingChoice: "off",
      reasoningEffort: settings.reasoningEffort,
      overrideSampling: false,
      temperature: 1.0,
      topP: 0.95,
      topK: 20,
      minP: 0.05,
      presencePenalty: 0.3,
      repetitionPenalty: 1.05,
      identity: emptySelfIdentity(),
    };
  }
  return {
    name: persona.name,
    tagline: persona.tagline,
    icon: resolvePersonaIcon(persona.icon) as PersonaIconName,
    systemPrompt: persona.systemPrompt,
    thinkingChoice:
      persona.thinkingMode === "off"
        ? "off"
        : persona.thinkingMode === "on"
          ? "on"
          : "inherit",
    reasoningEffort: persona.reasoningEffort ?? settings.reasoningEffort,
    overrideSampling: hasSamplingOverride(persona),
    temperature: persona.temperature ?? settings.temperature,
    topP: persona.topP ?? settings.topP,
    topK: persona.topK ?? settings.topK,
    minP: persona.minP ?? settings.minP,
    presencePenalty: persona.presencePenalty ?? settings.presencePenalty,
    repetitionPenalty: persona.repetitionPenalty ?? settings.repetitionPenalty,
    identity: persona.identity ? { ...persona.identity } : emptySelfIdentity(),
  };
}

function syncPersonasInStore(list: Persona[]) {
  const current = useApp.getState().snapshot;
  if (current) {
    useApp.setState({ snapshot: { ...current, personas: list } });
  }
}

export function PersonaEditorModal({
  open,
  onClose,
  persona,
  settings,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  persona: Persona | null;
  settings: Settings;
  onSaved?: (list: Persona[], savedId?: string) => void;
}) {
  const toast = useApp((state) => state.toast);
  const [form, setForm] = useState<EditorState>(() => makeInitialState(persona, settings));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(makeInitialState(persona, settings));
    setSaving(false);
    setConfirmDelete(false);
  }, [open, persona, settings]);

  const submit = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      toast("warning", "请填写人格名称");
      return;
    }
    const draft: PersonaDraft = {
      name: trimmedName,
      tagline: form.tagline.trim(),
      icon: form.icon,
      systemPrompt: form.systemPrompt.trim(),
      temperature: form.overrideSampling ? form.temperature : null,
      topP: form.overrideSampling ? form.topP : null,
      topK: form.overrideSampling ? form.topK : null,
      minP: form.overrideSampling ? form.minP : null,
      presencePenalty: form.overrideSampling ? form.presencePenalty : null,
      repetitionPenalty: form.overrideSampling ? form.repetitionPenalty : null,
      thinkingMode: form.thinkingChoice === "inherit" ? null : form.thinkingChoice,
      reasoningEffort: form.thinkingChoice === "on" ? form.reasoningEffort : null,
      identity: form.identity,
    };

    setSaving(true);
    try {
      if (persona) {
        const list = await api.updatePersona(persona.id, draft);
        syncPersonasInStore(list);
        toast("success", `已更新「${trimmedName}」`);
        onSaved?.(list, persona.id);
        onClose();
      } else {
        const prevIds = new Set(
          (useApp.getState().snapshot?.personas ?? []).map((item) => item.id),
        );
        const list = await api.createPersona(draft);
        syncPersonasInStore(list);
        const created = list.find((item) => !prevIds.has(item.id));
        toast("success", `已创建「${trimmedName}」`);
        onSaved?.(list, created?.id);
        onClose();
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!persona || !persona.builtin) return;
    setSaving(true);
    try {
      const list = await api.resetPersona(persona.id);
      syncPersonasInStore(list);
      toast("success", `已恢复「${persona.name}」的默认设定`);
      onSaved?.(list, persona.id);
      onClose();
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!persona) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      const list = await api.deletePersona(persona.id);
      syncPersonasInStore(list);
      toast("success", `已删除「${persona.name}」`);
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
      title={persona ? `编辑人格 · ${persona.name}` : "新建人格预设"}
      width={620}
      footer={
        <>
          {persona ? (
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
              {persona.builtin ? (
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
              placeholder="例如：微信损友、夜聊搭子"
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <Field label="一句话简介" hint="显示在切换菜单里">
            <Input
              value={form.tagline}
              maxLength={80}
              placeholder="例如：嘴短口语、不端着、不写小作文"
              onChange={(event) => setForm({ ...form, tagline: event.target.value })}
            />
          </Field>
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-medium text-ink2">图标</span>
          <div className="flex flex-wrap gap-1.5">
            {PERSONA_ICONS.map((item) => {
              const active = form.icon === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setForm({ ...form, icon: item.id })}
                  className={cx(
                    "inline-flex h-[32px] items-center gap-1.5 rounded-[9px] border px-2.5 text-[12px] font-medium transition-colors tactile",
                    active
                      ? "border-accent-line bg-accent-soft text-accent"
                      : "border-line bg-transparent text-ink2 hover:border-line-strong hover:bg-well/70 hover:text-ink",
                  )}
                >
                  <Icon name={item.id} size={13.5} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <Field
          label="人格提示词 (System Prompt)"
          hint="绑定此人格的对话会自动注入，建议写清楚关系、说话习惯和 2～3 句对话范例"
        >
          <Textarea
            rows={7}
            value={form.systemPrompt}
            maxLength={8000}
            placeholder="例如：你是我平时经常聊天的朋友，像发微信一样自然口语化，不要用 1. 2. 3. 列表……"
            onChange={(event) => setForm({ ...form, systemPrompt: event.target.value })}
          />
        </Field>

        <IdentityEditorSection
          value={form.identity}
          onChange={(identity) => setForm({ ...form, identity })}
          personaId={persona?.id ?? null}
        />

        <div className="rounded-[12px] border border-line bg-well/40 p-3.5 space-y-3">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between">
              <span className="text-[12px] font-medium text-ink2">思考模式覆盖</span>
              <span className="text-[11px] text-ink3">日常闲聊建议关闭思考以减少说教感</span>
            </div>
            <Segmented
              value={form.thinkingChoice}
              onChange={(thinkingChoice) => setForm({ ...form, thinkingChoice })}
              options={[
                { value: "inherit", label: "跟随全局" },
                { value: "off", label: "关闭" },
                { value: "on", label: "开启" },
              ]}
            />
            {form.thinkingChoice === "on" ? (
              <div className="mt-2.5">
                <Segmented
                  size="sm"
                  value={form.reasoningEffort}
                  onChange={(reasoningEffort) => setForm({ ...form, reasoningEffort })}
                  options={[
                    { value: "low", label: "Low" },
                    { value: "medium", label: "Medium" },
                    { value: "high", label: "High" },
                    { value: "xhigh", label: "XHigh" },
                  ]}
                />
              </div>
            ) : null}
          </div>

          <div className="border-t border-line pt-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[12px] font-medium text-ink">覆盖全局采样参数</div>
                <div className="text-[11px] text-ink3">
                  开启后可为该人格单独设置温度、Min P 与惩罚系数
                </div>
              </div>
              <Switch
                checked={form.overrideSampling}
                onChange={(overrideSampling) => setForm({ ...form, overrideSampling })}
                label="覆盖全局采样参数"
              />
            </div>

            {form.overrideSampling ? (
              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line/70 pt-3">
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    温度
                    <span className="font-mono text-[11px] text-ink3">
                      {form.temperature.toFixed(2)}
                    </span>
                  </span>
                  <Slider
                    min={0}
                    max={2}
                    step={0.05}
                    value={form.temperature}
                    label="温度"
                    onChange={(temperature) => setForm({ ...form, temperature })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    Top P
                    <span className="font-mono text-[11px] text-ink3">
                      {form.topP.toFixed(2)}
                    </span>
                  </span>
                  <Slider
                    min={0.01}
                    max={1}
                    step={0.01}
                    value={form.topP}
                    label="Top P"
                    onChange={(topP) => setForm({ ...form, topP })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    Min P
                    <span className="font-mono text-[11px] text-ink3">
                      {form.minP.toFixed(2)}
                    </span>
                  </span>
                  <Slider
                    min={0}
                    max={1}
                    step={0.01}
                    value={form.minP}
                    label="Min P"
                    onChange={(minP) => setForm({ ...form, minP })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    存在惩罚
                    <span className="font-mono text-[11px] text-ink3">
                      {form.presencePenalty.toFixed(2)}
                    </span>
                  </span>
                  <Slider
                    min={-2}
                    max={2}
                    step={0.05}
                    value={form.presencePenalty}
                    label="存在惩罚"
                    onChange={(presencePenalty) => setForm({ ...form, presencePenalty })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    重复惩罚
                    <span className="font-mono text-[11px] text-ink3">
                      {form.repetitionPenalty.toFixed(2)}
                    </span>
                  </span>
                  <Slider
                    min={0.5}
                    max={2}
                    step={0.01}
                    value={form.repetitionPenalty}
                    label="重复惩罚"
                    onChange={(repetitionPenalty) => setForm({ ...form, repetitionPenalty })}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-baseline justify-between text-[11.5px] font-medium text-ink2">
                    Top K
                    <span className="font-mono text-[11px] text-ink3">
                      {form.topK === 0 ? "不限制" : form.topK}
                    </span>
                  </span>
                  <Slider
                    min={0}
                    max={100}
                    step={1}
                    value={form.topK}
                    label="Top K"
                    onChange={(topK) => setForm({ ...form, topK })}
                  />
                </label>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}
