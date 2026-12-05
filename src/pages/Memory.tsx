// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";

import { convertFileSrc } from "@tauri-apps/api/core";

import { Icon } from "../components/Icon";
import {
  emptySelfIdentity,
  IdentityEditorSection,
} from "../components/IdentityEditorSection";
import {
  Button,
  Empty,
  Field,
  IconButton,
  Input,
  LocalImage,
  Modal,
  Pill,
  SearchInput,
  SectionHeader,
  Switch,
  Tag,
  Textarea,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import type { ChatThread, MemoryCategory, MemoryItem, SelfIdentity } from "../lib/types";
import { useApp } from "../store";

type FilterKey = "all" | "pinned" | MemoryCategory;

const CATEGORIES: Array<{
  id: MemoryCategory;
  label: string;
  tone: "accent" | "info" | "good" | "warn" | "neutral";
  hint: string;
}> = [
  { id: "profile", label: "个人画像", tone: "accent", hint: "称呼、城市、职业、背景等基本情况，以及本人形象照" },
  { id: "preference", label: "偏好习惯", tone: "info", hint: "口味、审美、交流风格与生活习惯" },
  { id: "moment", label: "点滴回忆", tone: "good", hint: "分享过的日常片段、旅行与难忘瞬间" },
  { id: "relationship", label: "重要的人与事", tone: "warn", hint: "家人、朋友、伴侣、宠物与纪念日" },
  { id: "work", label: "工作与目标", tone: "neutral", hint: "正在推进的项目、学习计划与长期目标" },
  { id: "other", label: "其他", tone: "neutral", hint: "其他值得保留的信息" },
];

const categoryMeta = new Map(CATEGORIES.map((item) => [item.id, item]));

function sourceLabel(source: string): string {
  switch (source) {
    case "tool":
      return "对话记住";
    case "auto":
      return "自动沉淀";
    default:
      return "手动记录";
  }
}

function formatDate(seconds: number): string {
  const date = new Date(seconds * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function groupByTimeline(items: MemoryItem[]): Array<{ label: string; items: MemoryItem[] }> {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const day = 86_400_000;

  const recentBuckets: Array<{ label: string; from: number; to: number }> = [
    { label: "今天", from: startOfToday, to: Number.POSITIVE_INFINITY },
    { label: "昨天", from: startOfToday - day, to: startOfToday },
    { label: "最近 7 天", from: startOfToday - 7 * day, to: startOfToday - day },
    { label: "最近 30 天", from: startOfToday - 30 * day, to: startOfToday - 7 * day },
  ];

  const sorted = [...items].sort((a, b) => b.createdAt - a.createdAt);
  const groups: Array<{ label: string; items: MemoryItem[] }> = [];
  const used = new Set<string>();

  for (const bucket of recentBuckets) {
    const rows = sorted.filter((item) => {
      const ms = item.createdAt * 1000;
      return ms >= bucket.from && ms < bucket.to;
    });
    if (rows.length) {
      for (const row of rows) used.add(row.id);
      groups.push({ label: bucket.label, items: rows });
    }
  }

  const older = sorted.filter((item) => !used.has(item.id));
  const byMonth = new Map<string, MemoryItem[]>();
  for (const item of older) {
    const date = new Date(item.createdAt * 1000);
    const key = `${date.getFullYear()}年${date.getMonth() + 1}月`;
    const list = byMonth.get(key) ?? [];
    list.push(item);
    byMonth.set(key, list);
  }
  for (const [label, rows] of byMonth.entries()) {
    groups.push({ label, items: rows });
  }
  return groups;
}

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，、\s]+/)
    .map((tag) => tag.trim().replace(/^#/, ""))
    .filter(Boolean)
    .slice(0, 8);
}

export function MemoryPage() {
  const memories = useApp((state) => state.snapshot?.memories) ?? [];
  const threads = useApp((state) => state.snapshot?.chat.threads) ?? [];
  const settings = useApp((state) => state.snapshot?.settings);
  const supportDir = useApp((state) => state.snapshot?.supportDir) ?? "";
  const updateSettings = useApp((state) => state.updateSettings);
  const selectPageForThread = useApp((state) => state.selectPageForThread);
  const toast = useApp((state) => state.toast);

  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<MemoryItem | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [draftCategory, setDraftCategory] = useState<MemoryCategory>("moment");
  const [draftTags, setDraftTags] = useState("");
  const [draftPinned, setDraftPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState<SelfIdentity>(emptySelfIdentity());
  const [savingProfile, setSavingProfile] = useState(false);

  const memoryEnabled = settings?.memoryEnabled ?? true;
  const memoryAutoExtract = settings?.memoryAutoExtract ?? true;

  const threadMap = useMemo(() => {
    const map = new Map<string, ChatThread>();
    for (const thread of threads) {
      map.set(thread.id, thread);
    }
    return map;
  }, [threads]);

  const counts = useMemo(() => {
    const map: Record<FilterKey, number> = {
      all: memories.length,
      pinned: 0,
      profile: 0,
      preference: 0,
      moment: 0,
      relationship: 0,
      work: 0,
      other: 0,
    };
    for (const item of memories) {
      if (item.pinned) map.pinned += 1;
      const cat = categoryMeta.has(item.category as MemoryCategory)
        ? (item.category as MemoryCategory)
        : "other";
      map[cat] += 1;
    }
    return map;
  }, [memories]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return memories.filter((item) => {
      if (filter === "pinned" && !item.pinned) return false;
      if (filter !== "all" && filter !== "pinned" && item.category !== filter) {
        return false;
      }
      if (!needle) return true;
      const hay = [
        item.content,
        item.tags.join(" "),
        item.sourceThreadTitle ?? "",
        categoryMeta.get(item.category as MemoryCategory)?.label ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [memories, filter, query]);

  const pinnedItems = useMemo(
    () => (filter === "pinned" ? filtered : filtered.filter((item) => item.pinned)),
    [filtered, filter],
  );
  const timelineItems = useMemo(
    () => (filter === "pinned" ? [] : filtered.filter((item) => !item.pinned)),
    [filtered, filter],
  );
  const timelineGroups = useMemo(() => groupByTimeline(timelineItems), [timelineItems]);

  const applyMemories = (next: MemoryItem[]) => {
    const current = useApp.getState().snapshot;
    if (current) {
      useApp.setState({ snapshot: { ...current, memories: next } });
    }
  };

  const openCreate = () => {
    setEditing(null);
    setDraftContent("");
    setDraftCategory(
      filter !== "all" && filter !== "pinned" ? filter : "moment",
    );
    setDraftTags("");
    setDraftPinned(filter === "pinned");
    setEditorOpen(true);
  };

  const openEdit = (item: MemoryItem) => {
    setEditing(item);
    setDraftContent(item.content);
    setDraftCategory(
      categoryMeta.has(item.category as MemoryCategory)
        ? (item.category as MemoryCategory)
        : "other",
    );
    setDraftTags(item.tags.join(", "));
    setDraftPinned(item.pinned);
    setEditorOpen(true);
  };

  const saveEditor = async () => {
    const content = draftContent.trim();
    if (!content) {
      toast("warning", "写点什么再保存吧");
      return;
    }
    setSaving(true);
    try {
      const tags = parseTagsInput(draftTags);
      if (editing) {
        const next = await api.updateMemory({
          id: editing.id,
          content,
          category: draftCategory,
          tags,
          pinned: draftPinned,
        });
        applyMemories(next);
        toast("success", "记忆已更新");
      } else {
        const next = await api.addMemory({
          content,
          category: draftCategory,
          tags,
          pinned: draftPinned,
        });
        applyMemories(next);
      }
      setEditorOpen(false);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const toggleItem = async (
    item: MemoryItem,
    patch: { pinned?: boolean; enabled?: boolean },
  ) => {
    setBusyId(item.id);
    try {
      const next = await api.updateMemory({ id: item.id, ...patch });
      applyMemories(next);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const removeItem = async (item: MemoryItem) => {
    setBusyId(item.id);
    try {
      const next = await api.deleteMemory(item.id);
      applyMemories(next);
      toast("info", "已删除这条记忆");
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    try {
      const path = await api.exportMemories();
      if (path) {
        toast("success", `已导出到 ${path.split("/").pop() ?? "JSON 文件"}`);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const handleImport = async () => {
    try {
      const result = await api.importMemories();
      if (!result) return;
      applyMemories(await api.memories());
      toast(
        "success",
        `已导入：新增 ${result.added} 条，合并 ${result.updated} 条`,
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const handleClear = async () => {
    try {
      const next = await api.clearMemories();
      applyMemories(next);
      setClearOpen(false);
      toast("info", "已清空全部记忆");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const revealMemoriesFile = () => {
    if (!supportDir) return;
    void api
      .revealPath(`${supportDir}/memories.json`)
      .catch(() => api.revealPath(supportDir).catch(() => undefined));
  };

  const enabledCount = memories.filter((item) => item.enabled).length;
  const pinnedCount = counts.pinned;

  const userIdentity = useMemo(
    () => settings?.userIdentity ?? emptySelfIdentity(),
    [settings?.userIdentity],
  );
  const profilePhoto = userIdentity.referenceImages[0] ?? null;
  const profileFilled =
    Boolean(
      userIdentity.name.trim() ||
        userIdentity.genderAge.trim() ||
        userIdentity.body.trim() ||
        userIdentity.appearance.trim() ||
        userIdentity.style.trim() ||
        userIdentity.imagePrompt.trim() ||
        userIdentity.imageSeed ||
        userIdentity.imageModel,
    ) || userIdentity.referenceImages.length > 0;
  const profileSummary = [userIdentity.genderAge, userIdentity.body]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" · ");
  const showProfileCard = filter === "all" || filter === "profile";

  const openProfileEditor = () => {
    setProfileDraft({ ...userIdentity });
    setProfileOpen(true);
  };

  const saveProfile = async () => {
    if (!settings) return;
    setSavingProfile(true);
    try {
      const saved = await api.updateSettings({ ...settings, userIdentity: profileDraft });
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, settings: saved } });
      }
      setProfileOpen(false);
      toast("success", "个人画像已保存，下次对话会带上这些信息");
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1120px] px-6 pb-12 pt-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
              记忆
            </h2>
            <p className="mt-0.5 text-[12px] text-ink3">
              {memories.length} 条点滴 · {enabledCount} 条已启用 · {pinnedCount} 条常驻 · 全部保存在本机
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-[12px] text-ink2">
              <span>长期记忆</span>
              <Switch
                checked={memoryEnabled}
                onChange={(checked) =>
                  void updateSettings({ memoryEnabled: checked }).catch((error) =>
                    toast("error", errorMessage(error)),
                  )
                }
                label="长期记忆"
              />
            </label>
            <label className="flex items-center gap-2 text-[12px] text-ink2">
              <span>自动记录</span>
              <Switch
                checked={memoryAutoExtract}
                disabled={!memoryEnabled}
                onChange={(checked) =>
                  void updateSettings({ memoryAutoExtract: checked }).catch((error) =>
                    toast("error", errorMessage(error)),
                  )
                }
                label="对话后自动记录"
              />
            </label>
            <div className="h-4 w-px bg-line" />
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void handleImport()}
              >
                导入
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={memories.length === 0}
                onClick={() => void handleExport()}
              >
                导出
              </Button>
              <IconButton
                size="iconSm"
                icon="folder"
                label="在 Finder 中显示 memories.json"
                onClick={revealMemoriesFile}
              />
              <Button
                size="sm"
                variant="primary"
                icon="plus"
                onClick={openCreate}
              >
                记下一条
              </Button>
            </div>
          </div>
        </div>

        {!memoryEnabled ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-[12px] border border-line bg-well/60 px-4 py-2.5 text-[12px] text-ink2">
            <div className="flex items-center gap-2">
              <Icon name="info" size={14} className="shrink-0 text-ink3" />
              <span>长期记忆已暂停：新对话暂不会携带这些记忆，也不会自动提取新点滴。</span>
            </div>
            <Button
              size="xs"
              variant="soft"
              onClick={() => void updateSettings({ memoryEnabled: true })}
            >
              立即开启
            </Button>
          </div>
        ) : null}

        {showProfileCard ? (
          <div className="mb-4 rounded-[12px] border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3.5">
                <button
                  type="button"
                  title={profilePhoto ? "查看大图" : "填写个人画像"}
                  onClick={() => {
                    if (profilePhoto) {
                      void api
                        .openPath(profilePhoto)
                        .catch((error) => toast("error", errorMessage(error)));
                    } else {
                      openProfileEditor();
                    }
                  }}
                  className="h-[64px] w-[64px] shrink-0 overflow-hidden rounded-[14px] border border-line bg-well text-ink2 transition-colors hover:border-line-strong tactile"
                >
                  {profilePhoto ? (
                    <LocalImage path={profilePhoto} className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center">
                      <Icon name="persona" size={24} />
                    </span>
                  )}
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[14px] font-semibold text-ink">
                      {userIdentity.name.trim() || "我的个人画像"}
                    </span>
                    {userIdentity.imageSeed ? (
                      <span className="font-mono text-[10.5px] text-ink3">
                        seed {userIdentity.imageSeed}
                      </span>
                    ) : null}
                    {userIdentity.referenceImages.length ? (
                      <Tag>{userIdentity.referenceImages.length} 张本人照片</Tag>
                    ) : (
                      <Tag>未添加照片</Tag>
                    )}
                  </div>
                  <div className="mt-0.5 text-[12px] text-ink2">
                    {profileSummary ||
                      (profileFilled
                        ? "已填写个人画像"
                        : "填写名字、外貌与照片，让 AI 记住你，也能在画你时保持同一个人")}
                  </div>
                  {userIdentity.appearance.trim() ? (
                    <div className="mt-1 line-clamp-2 text-[11.5px] leading-4 text-ink3">
                      {userIdentity.appearance.trim()}
                    </div>
                  ) : null}
                  {userIdentity.style.trim() ? (
                    <div className="mt-0.5 line-clamp-1 text-[11.5px] leading-4 text-ink3">
                      {userIdentity.style.trim()}
                    </div>
                  ) : null}
                </div>
              </div>
              <Button
                size="sm"
                variant={profileFilled ? "secondary" : "primary"}
                icon="compose"
                onClick={openProfileEditor}
              >
                {profileFilled ? "编辑画像" : "填写画像"}
              </Button>
            </div>
            <div className="mt-2.5 border-t border-line/70 pt-2 text-[11px] text-ink3">
              对话里 AI 会知道这些信息；画你本人时会自动复用本人照片与固定 seed。所有内容只保存在本机。
            </div>
          </div>
        ) : null}

        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "全部" },
                { id: "pinned", label: "常驻" },
                ...CATEGORIES.map((item) => ({ id: item.id, label: item.label })),
              ] as Array<{ id: FilterKey; label: string }>
            ).map((tab) => {
              const active = filter === tab.id;
              const count = counts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cx(
                    "inline-flex h-[28px] items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors duration-150 tactile",
                    active
                      ? "border-accent-line bg-accent-soft font-medium text-accent"
                      : "border-line bg-canvas text-ink2 hover:border-line-strong hover:text-ink",
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cx(
                      "num text-[10.5px]",
                      active ? "text-accent/85" : "text-ink3",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <SearchInput
            size="sm"
            value={query}
            onChange={setQuery}
            placeholder="搜索记忆内容、标签或来源对话…"
            containerClassName="w-full sm:w-[240px]"
          />
        </div>

        {memories.length === 0 ? (
          <Empty
            icon="heart"
            title="还没有记录下任何点滴"
            detail="平时聊天里提到你的喜好、养的宠物、工作目标或重要经历，AI 会自动静默记下来；你也可以现在手动记下一条。"
            action={
              <Button variant="primary" icon="plus" onClick={openCreate}>
                记下第一条记忆
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          <Empty
            icon="search"
            title="没有匹配的记忆"
            detail="换个关键词，或者切换分类筛选看看。"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                清除搜索与筛选
              </Button>
            }
          />
        ) : (
          <div className="space-y-7">
            {pinnedItems.length > 0 ? (
              <section>
                <SectionHeader
                  title="常驻记忆"
                  detail="每次对话都会优先携带这些核心信息"
                />
                <div className="divide-y divide-line border-y border-line">
                  {pinnedItems.map((item) => (
                    <MemoryRow
                      key={item.id}
                      item={item}
                      busy={busyId === item.id}
                      thread={
                        item.sourceThreadId
                          ? threadMap.get(item.sourceThreadId) ?? null
                          : null
                      }
                      onOpenThread={(threadId) =>
                        void selectPageForThread(threadId).catch((error) =>
                          toast("error", errorMessage(error)),
                        )
                      }
                      onTogglePinned={() =>
                        void toggleItem(item, { pinned: !item.pinned })
                      }
                      onToggleEnabled={(enabled) =>
                        void toggleItem(item, { enabled })
                      }
                      onEdit={() => openEdit(item)}
                      onDelete={() => void removeItem(item)}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {timelineGroups.length > 0 ? (
              <section className="space-y-5">
                {pinnedItems.length > 0 ? (
                  <SectionHeader
                    title="时光点滴"
                    detail="按记录时间排列的日常回忆与偏好"
                  />
                ) : null}
                {timelineGroups.map((group) => (
                  <div key={group.label}>
                    <div className="mb-1.5 flex items-center gap-2 text-[11.5px] font-medium text-ink3">
                      <span>{group.label}</span>
                      <span className="num rounded-[5px] bg-well px-1.5 py-px text-[10px]">
                        {group.items.length}
                      </span>
                    </div>
                    <div className="divide-y divide-line border-y border-line">
                      {group.items.map((item) => (
                        <MemoryRow
                          key={item.id}
                          item={item}
                          busy={busyId === item.id}
                          thread={
                            item.sourceThreadId
                              ? threadMap.get(item.sourceThreadId) ?? null
                              : null
                          }
                          onOpenThread={(threadId) =>
                            void selectPageForThread(threadId).catch((error) =>
                              toast("error", errorMessage(error)),
                            )
                          }
                          onTogglePinned={() =>
                            void toggleItem(item, { pinned: !item.pinned })
                          }
                          onToggleEnabled={(enabled) =>
                            void toggleItem(item, { enabled })
                          }
                          onEdit={() => openEdit(item)}
                          onDelete={() => void removeItem(item)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[11.5px] text-ink3">
              <span className="selectable truncate font-mono text-[10.5px]">
                {supportDir ? `${supportDir}/memories.json` : "memories.json"}
              </span>
              <Button
                size="xs"
                variant="danger"
                icon="trash"
                onClick={() => setClearOpen(true)}
              >
                清空全部记忆…
              </Button>
            </div>
          </div>
        )}
      </div>

      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? "编辑记忆" : "记下一条新点滴"}
        width={520}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditorOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={() => void saveEditor()}
            >
              {editing ? "保存修改" : "保存记忆"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field
            label="记忆内容"
            hint={`${draftContent.trim().length}/500`}
          >
            <Textarea
              autoFocus
              rows={4}
              maxLength={500}
              value={draftContent}
              placeholder="例如：我养了一只叫咪咪的橘猫；或者：写代码时喜欢先给完整思路再给关键改动"
              onChange={(event) => setDraftContent(event.target.value)}
            />
          </Field>

          <div>
            <span className="mb-1.5 block text-[12.5px] font-medium text-ink2">
              分类
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((category) => {
                const active = draftCategory === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => setDraftCategory(category.id)}
                    title={category.hint}
                    className={cx(
                      "inline-flex h-[28px] items-center rounded-full border px-3 text-[12px] transition-colors tactile",
                      active
                        ? "border-accent-line bg-accent-soft font-medium text-accent"
                        : "border-line bg-canvas text-ink2 hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {category.label}
                  </button>
                );
              })}
            </div>
          </div>

          <Field
            label="标签（可选）"
            hint="用逗号或空格分隔，最多 8 个"
          >
            <Input
              value={draftTags}
              placeholder="例如：宠物, 生活习惯, Rust"
              onChange={(event) => setDraftTags(event.target.value)}
            />
          </Field>

          <div className="flex items-center justify-between gap-4 rounded-[10px] border border-line bg-well/45 px-3.5 py-2.5">
            <div>
              <div className="text-[12.5px] font-medium text-ink">设为常驻记忆</div>
              <div className="text-[11px] text-ink3">
                常驻记忆在每次对话中都会优先携带，不会被条数上限挤掉
              </div>
            </div>
            <Switch
              checked={draftPinned}
              onChange={setDraftPinned}
              label="设为常驻记忆"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="编辑个人画像"
        width={620}
        footer={
          <>
            <Button variant="ghost" onClick={() => setProfileOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingProfile}
              onClick={() => void saveProfile()}
            >
              保存画像
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[12px] leading-5 text-ink3">
            这些信息只保存在本机。AI 会在对话里把它当作你本人；需要画你时，会自动参考这里保存的本人照片并复用固定
            seed。它和「人格预设」里助手自己的自我档案是两套独立档案。
          </p>
          <IdentityEditorSection
            value={profileDraft}
            onChange={setProfileDraft}
            target="user"
            compact
          />
        </div>
      </Modal>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空全部记忆"
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void handleClear()}>
              确认清空
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          这会删除本机保存的所有 {memories.length} 条长期记忆，且无法撤销。建议先点击右上角「导出」做一份 JSON 备份。
        </p>
      </Modal>
    </div>
  );
}

function MemoryRow({
  item,
  busy,
  thread,
  onOpenThread,
  onTogglePinned,
  onToggleEnabled,
  onEdit,
  onDelete,
}: {
  item: MemoryItem;
  busy: boolean;
  thread: ChatThread | null;
  onOpenThread: (threadId: string) => void;
  onTogglePinned: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const category = categoryMeta.get(item.category as MemoryCategory) ?? {
    id: "other" as const,
    label: "其他",
    tone: "neutral" as const,
    hint: "",
  };
  return (
    <div
      className={cx(
        "group flex items-start gap-4 py-3.5 transition-opacity",
        !item.enabled && "opacity-55",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <Pill tone={category.tone} className="h-[20px] px-2 text-[10.5px]">
            {category.label}
          </Pill>
          <span className="rounded-[5px] bg-well px-1.5 py-0.5 text-[10.5px] text-ink3">
            {sourceLabel(item.source)}
          </span>
          <span
            className="text-[11px] text-ink3"
            title={`记录于 ${formatDate(item.createdAt)}`}
          >
            {relativeTime(item.createdAt) || formatDate(item.createdAt)}
          </span>
          {item.recallCount > 0 ? (
            <span className="num text-[10.5px] text-ink3">
              · 回忆 {item.recallCount} 次
            </span>
          ) : null}
        </div>

        <p className="selectable whitespace-pre-wrap [overflow-wrap:anywhere] text-[13.5px] leading-[1.6] text-ink">
          {item.content}
        </p>

        {item.media && item.media.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {item.media.map((media) =>
              media.kind === "video" ? (
                <video
                  key={media.id}
                  src={convertFileSrc(media.path)}
                  controls
                  preload="metadata"
                  className="h-[100px] max-w-[220px] rounded-[9px] border border-line bg-black object-cover"
                  title={media.alt || "记忆里的视频"}
                />
              ) : (
                <div
                  key={media.id}
                  className="h-[100px] w-[100px] overflow-hidden rounded-[9px] border border-line bg-well/30"
                  title={media.alt || "记忆里的图片"}
                >
                  <LocalImage
                    path={media.path}
                    className={
                      media.kind === "sticker"
                        ? "h-full w-full object-contain p-1"
                        : "h-full w-full object-cover"
                    }
                  />
                </div>
              ),
            )}
          </div>
        ) : null}

        {item.body ? (
          <details className="mt-2">
            <summary className="cursor-pointer select-none text-[11px] text-ink3 transition-colors hover:text-ink2">
              展开原文
            </summary>
            <p className="mt-1 max-h-[220px] select-text overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[8px] border border-line bg-well/20 px-2.5 py-2 text-[12px] leading-5 text-ink2">
              {item.body}
            </p>
          </details>
        ) : null}

        {item.tags.length > 0 || item.sourceThreadTitle || item.sourceUrl || thread ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {item.tags.map((tag) => (
              <Tag key={tag} className="h-[19px] text-[10.5px]">
                #{tag}
              </Tag>
            ))}
            {thread ? (
              <button
                type="button"
                onClick={() => onOpenThread(thread.id)}
                className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent-soft"
              >
                <Icon name="chat" size={10.5} />
                <span className="max-w-[220px] truncate">
                  来自：{thread.title}
                </span>
              </button>
            ) : item.sourceThreadTitle ? (
              <span className="inline-flex items-center gap-1 px-1 text-[11px] text-ink3">
                <Icon name="chat" size={10.5} />
                <span className="max-w-[220px] truncate">
                  来自：{item.sourceThreadTitle}
                </span>
              </span>
            ) : null}
            {item.sourceUrl ? (
              <button
                type="button"
                onClick={() =>
                  void api.openPath(item.sourceUrl!).catch(() => undefined)
                }
                className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent-soft"
                title={item.sourceUrl}
              >
                <Icon name="globe" size={10.5} />
                <span className="max-w-[220px] truncate">来源网页</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
        <IconButton
          size="iconXs"
          icon="pin"
          variant={item.pinned ? "soft" : "ghost"}
          label={item.pinned ? "取消常驻" : "设为常驻"}
          disabled={busy}
          onClick={onTogglePinned}
        />
        <Switch
          checked={item.enabled}
          disabled={busy}
          onChange={onToggleEnabled}
          label={item.enabled ? "停用这条记忆" : "启用这条记忆"}
        />
        <IconButton
          size="iconXs"
          icon="compose"
          label="编辑"
          disabled={busy}
          onClick={onEdit}
        />
        <IconButton
          size="iconXs"
          icon="trash"
          label="删除"
          disabled={busy}
          className="hover:text-bad"
          onClick={onDelete}
        />
      </div>
    </div>
  );
}
