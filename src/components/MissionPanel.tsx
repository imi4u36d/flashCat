// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState } from "react";

import { Icon } from "./Icon";
import { Spinner, Switch } from "./ui";
import { api, errorMessage } from "../lib/api";
import { cx } from "../lib/format";
import {
  MISSION_STATUS_LABEL,
  activeMission,
  isMissionLive,
  missionStatusTone,
} from "../lib/missions";
import type { Mission, MissionDraft } from "../lib/types";
import { useApp } from "../store";

interface MissionPanelProps {
  onClose: () => void;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/// The mission center lives on the chat page, not inside the browser dock: the
/// page stays visible while the AI browses it, and closing this panel only
/// hides the controls — the mission keeps running and keeps posting here.
export function MissionPanel({ onClose }: MissionPanelProps) {
  const missions = useApp((state) => state.missions);
  const upsertMission = useApp((state) => state.upsertMission);
  const selectedEngine = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const settings = useApp((state) => state.snapshot?.settings);
  const browser = useApp((state) => state.browser);
  const personaId = useApp((state) => {
    const snapshot = state.snapshot;
    if (!snapshot) return null;
    const active = snapshot.chat.threads.find(
      (thread) => thread.id === snapshot.chat.activeThreadId,
    );
    return active?.personaId ?? snapshot.settings.defaultPersonaId ?? null;
  });
  const toast = useApp((state) => state.toast);

  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  const [goal, setGoal] = useState("");
  const [hosts, setHosts] = useState("");
  const [allowInteraction, setAllowInteraction] = useState(true);
  const [allowSubmit, setAllowSubmit] = useState(true);

  const active = useMemo(
    () => activeMission(missions) ?? missions[0],
    [missions],
  );
  const activeIsLive = isMissionLive(active);
  const exploring = Boolean(settings?.autonomyWanderEnabled);
  const showForm = composing || !active || !activeIsLive;
  const engineReady = Boolean(selectedEngine && selectedModel);
  const pageLabel =
    browser.exists && browser.url && browser.url !== "about:blank"
      ? browser.title.trim() || hostOf(browser.url)
      : null;

  const updateSettings = useApp((state) => state.updateSettings);

  const watchBrowser = () => {
    useApp.getState().setBrowserDockOpen(true);
  };

  const perform = async (
    work: () => Promise<Mission>,
    options?: { watch?: boolean },
  ) => {
    setBusy(true);
    try {
      upsertMission(await work());
      if (options?.watch) watchBrowser();
      setComposing(false);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const toggleExplore = (next: boolean) => {
    if (busy) return;
    void updateSettings({ autonomyWanderEnabled: next }).then(() => {
      toast(
        "info",
        next
          ? "连续自主探索已开启：完成一个话题后会立刻开始下一个"
          : "连续自主探索已关闭",
      );
    });
  };

  const start = () => {
    if (!engineReady) {
      toast("info", "先在对话页选择一个聊天模型");
      return;
    }
    if (!goal.trim()) {
      toast("info", "先写一个目标");
      return;
    }
    const draft: MissionDraft = {
      goal: goal.trim(),
      engine: selectedEngine!,
      model: selectedModel!,
      personaId,
      allowedHosts: hosts
        .split(/[\s,，]+/)
        .map((host) => host.trim())
        .filter(Boolean),
      allowInteraction,
      allowSubmit: allowInteraction && allowSubmit,
      maxSteps: 0,
      maxMinutes: 0,
      maxTokens: 200_000,
      mode: "goal",
    };
    void perform(() => api.missionStart(draft), { watch: true });
  };

  const wander = () => {
    if (!engineReady) {
      toast("info", "先在对话页选择一个聊天模型");
      return;
    }
    void perform(
      () =>
        api.missionWander({
          engine: selectedEngine!,
          model: selectedModel!,
          personaId,
        }),
      { watch: true },
    );
  };

  const togglePause = () => {
    if (!active) return;
    void perform(() =>
      active.status === "running"
        ? api.missionPause(active.id)
        : api.missionResume(active.id),
    );
  };

  const stop = async (turnOffExplore: boolean) => {
    if (!active) return;
    setBusy(true);
    try {
      upsertMission(await api.missionStop(active.id));
      if (turnOffExplore && active.mode === "wander" && exploring) {
        await updateSettings({ autonomyWanderEnabled: false });
      }
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const stopAndCompose = async () => {
    if (!active) return;
    await stop(active.mode === "wander");
    setComposing(true);
  };

  const takeover = async () => {
    if (!active) return;
    if (active.status === "running") {
      try {
        upsertMission(await api.missionPause(active.id));
      } catch (error) {
        toast("error", errorMessage(error));
      }
    }
    watchBrowser();
    onClose();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-canvas">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3.5">
        <span className="flex h-[26px] w-[26px] items-center justify-center rounded-[8px] border border-accent-line/60 bg-accent-soft text-accent">
          <Icon name="spark" size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-ink">自主探索</div>
          <div className="text-[10.5px] text-ink3">
            关闭面板不会停止探索，浏览器会继续显示它在看的页面
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起自主探索面板"
          className="flex h-[26px] w-[26px] items-center justify-center rounded-[7px] text-ink3 transition-colors hover:bg-well hover:text-ink"
        >
          <Icon name="close" size={13} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        <div className="space-y-3">
          <div className="rounded-[12px] border border-line bg-well/30 px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-ink">
                  连续自主探索
                </div>
                <p className="mt-0.5 text-[10.5px] leading-4 text-ink3">
                  完成一个话题后立刻接着下一个。它只在引擎空闲时开始；你想聊天时它会先让路。
                </p>
              </div>
              <Switch
                checked={exploring}
                onChange={toggleExplore}
                label="连续自主探索"
              />
            </div>
            {exploring ? (
              <div className="mt-2 flex items-center gap-2 rounded-[8px] border border-accent-line/40 bg-accent-soft/50 px-2.5 py-1.5">
                <span className="relative flex h-[6px] w-[6px] shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-40" />
                  <span className="relative inline-flex h-[6px] w-[6px] rounded-full bg-accent" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-accent">
                  {activeIsLive
                    ? "正在探索；这个结束后会自动选下一个话题"
                    : "已开启，空闲时会立刻开始下一个话题"}
                </span>
                {!activeIsLive ? (
                  <button
                    type="button"
                    disabled={busy || !engineReady}
                    onClick={wander}
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-accent transition-colors hover:bg-accent-soft disabled:opacity-45"
                  >
                    现在开始
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {activeIsLive && active ? (
            <div className="space-y-3">
              <div className="rounded-[12px] border border-line bg-well/30 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      "text-[11px] font-medium",
                      missionStatusTone(active.status),
                    )}
                  >
                    {MISSION_STATUS_LABEL[active.status]}
                  </span>
                  <span className="text-[10.5px] text-ink3">
                    {active.mode === "wander" ? "自由活动" : "任务"}
                  </span>
                  <span className="ml-auto text-[10.5px] tabular-nums text-ink3">
                    {active.steps} 步
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-5 text-ink">
                  {active.goal}
                </p>
                {active.mode === "wander" && pageLabel ? (
                  <button
                    type="button"
                    onClick={watchBrowser}
                    className="mt-2 flex w-full items-center gap-1.5 rounded-[8px] border border-line/70 bg-canvas px-2 py-1.5 text-left text-[11px] text-ink2 transition-colors hover:border-accent-line/60 hover:text-accent"
                  >
                    <Icon name="globe" size={11} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      正在看：{pageLabel}
                    </span>
                    <Icon name="chevronRight" size={10} className="shrink-0" />
                  </button>
                ) : null}
                {active.waitReason ? (
                  <div className="mt-2 rounded-[8px] border border-warn/30 bg-warn/10 px-2.5 py-2 text-[11.5px] leading-5 text-warn">
                    {active.waitReason}
                  </div>
                ) : null}
                {active.error ? (
                  <div className="mt-2 rounded-[8px] border border-bad/30 bg-bad/10 px-2.5 py-2 text-[11.5px] leading-5 text-bad">
                    {active.error}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={togglePause}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-line-strong/70 px-2.5 text-[11.5px] text-ink2 transition-colors hover:bg-well hover:text-ink disabled:opacity-50"
                >
                  <Icon
                    name={active.status === "running" ? "pause" : "play"}
                    size={12}
                  />
                  {active.status === "running" ? "暂停" : "继续"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void stop(active.mode === "wander")}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-line-strong/70 px-2.5 text-[11.5px] text-ink2 transition-colors hover:border-bad/40 hover:bg-bad/10 hover:text-bad disabled:opacity-50"
                >
                  <Icon name="stop" size={12} />
                  停止
                </button>
                <button
                  type="button"
                  onClick={watchBrowser}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-line-strong/70 px-2.5 text-[11.5px] text-ink2 transition-colors hover:border-accent-line/70 hover:bg-accent-soft hover:text-accent"
                >
                  <Icon name="globe" size={12} />
                  看它浏览
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void takeover()}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-accent-line/70 bg-accent-soft px-2.5 text-[11.5px] font-medium text-accent transition-colors hover:brightness-95 disabled:opacity-50"
                >
                  <Icon name="eye" size={12} />
                  我来接管
                </button>
              </div>

              {active.plan.length > 0 ? (
                <section>
                  <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                    计划
                  </div>
                  <ol className="space-y-1">
                    {active.plan.map((step, index) => (
                      <li
                        key={`${index}-${step.text}`}
                        className="flex items-start gap-2 text-[11.5px] leading-5"
                      >
                        <span
                          className={cx(
                            "mt-[3px] flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[4px] border",
                            step.done
                              ? "border-accent-line bg-accent text-white"
                              : "border-line-strong/70 text-transparent",
                          )}
                        >
                          <Icon name="check" size={9} />
                        </span>
                        <span
                          className={
                            step.done ? "text-ink3 line-through" : "text-ink2"
                          }
                        >
                          {step.text}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}

              {active.notes.trim() ? (
                <section>
                  <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                    笔记
                  </div>
                  <pre className="max-h-[180px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-line bg-well/30 px-2.5 py-2 font-sans text-[11.5px] leading-5 text-ink2">
                    {active.notes}
                  </pre>
                </section>
              ) : null}

              {active.journal.length > 0 ? (
                <section>
                  <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                    动作
                  </div>
                  <div className="space-y-1.5">
                    {active.journal
                      .slice(-8)
                      .reverse()
                      .map((entry, index) => (
                        <div
                          key={`${entry.at}-${index}`}
                          className="rounded-[8px] border border-line bg-well/20 px-2.5 py-1.5"
                        >
                          <div className="flex items-center gap-1.5 text-[10.5px]">
                            <span
                              className={cx(
                                "font-medium",
                                entry.ok ? "text-ink2" : "text-bad",
                              )}
                            >
                              {entry.action}
                            </span>
                            <span className="text-ink3">#{entry.step}</span>
                            {entry.url ? (
                              <span className="ml-auto max-w-[150px] truncate text-ink3">
                                {hostOf(entry.url)}
                              </span>
                            ) : null}
                          </div>
                          {entry.detail ? (
                            <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-ink3">
                              {entry.detail}
                            </div>
                          ) : null}
                        </div>
                      ))}
                  </div>
                </section>
              ) : null}

              <button
                type="button"
                disabled={busy}
                onClick={() => void stopAndCompose()}
                className="w-full rounded-[8px] border border-dashed border-line-strong/70 px-2.5 py-2 text-[11.5px] text-ink3 transition-colors hover:border-accent-line/70 hover:text-accent disabled:opacity-50"
              >
                停止当前任务并开始一个新任务
              </button>
            </div>
          ) : null}

          {showForm ? (
            <div
              className={cx(
                "space-y-3",
                activeIsLive && "mt-3 border-t border-line pt-3",
              )}
            >
              {active && !activeIsLive ? (
                <div className="rounded-[10px] border border-line bg-well/30 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cx(
                        "text-[11px] font-medium",
                        missionStatusTone(active.status),
                      )}
                    >
                      {MISSION_STATUS_LABEL[active.status]}
                    </span>
                    <span className="ml-auto text-[10.5px] text-ink3">
                      上一次任务
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-ink2">
                    {active.goal}
                  </p>
                  {active.summary ? (
                    <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-5 text-ink3">
                      {active.summary}
                    </p>
                  ) : null}
                  {active.error ? (
                    <p className="mt-1.5 text-[11.5px] leading-5 text-bad">
                      {active.error}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <label className="block">
                <span className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                  目标
                </span>
                <textarea
                  value={goal}
                  onChange={(event) => setGoal(event.target.value)}
                  rows={3}
                  placeholder="例如：去 Hacker News 看看今天最热的三条，分别读一下，回来告诉我它们讲了什么。"
                  className="w-full resize-none rounded-[9px] border border-line-strong/70 bg-well/40 px-2.5 py-2 text-[12px] leading-5 text-ink outline-none transition-[border-color,box-shadow,background-color] placeholder:text-ink3 focus:border-accent-fill focus:bg-canvas focus:ring-2 focus:ring-accent/20"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink3">
                  允许的站点（留空 = 任意公开站点）
                </span>
                <input
                  value={hosts}
                  onChange={(event) => setHosts(event.target.value)}
                  spellCheck={false}
                  placeholder="news.ycombinator.com, github.com"
                  className="h-[30px] w-full rounded-[8px] border border-line-strong/70 bg-well/40 px-2.5 text-[12px] text-ink outline-none transition-[border-color,box-shadow,background-color] placeholder:text-ink3 focus:border-accent-fill focus:bg-canvas focus:ring-2 focus:ring-accent/20"
                />
              </label>

              <div className="space-y-1.5 rounded-[10px] border border-line bg-well/20 px-2.5 py-2">
                <label className="flex items-center justify-between gap-3 text-[11.5px] text-ink2">
                  <span>允许点击、输入和按键</span>
                  <input
                    type="checkbox"
                    checked={allowInteraction}
                    onChange={(event) => {
                      setAllowInteraction(event.target.checked);
                      if (!event.target.checked) setAllowSubmit(false);
                    }}
                    className="h-[14px] w-[14px] accent-[var(--accent)]"
                  />
                </label>
                <label
                  className={cx(
                    "flex items-center justify-between gap-3 text-[11.5px]",
                    allowInteraction ? "text-ink2" : "text-ink3 opacity-50",
                  )}
                >
                  <span>允许提交表单（搜索、登录后的表单）</span>
                  <input
                    type="checkbox"
                    checked={allowSubmit}
                    disabled={!allowInteraction}
                    onChange={(event) => setAllowSubmit(event.target.checked)}
                    className="h-[14px] w-[14px] accent-[var(--accent)]"
                  />
                </label>
              </div>

              <p className="text-[10.5px] leading-4 text-ink3">
                浏览器里已经登录过的账号可以直接沿用；需要输入密码、过验证码、付款、发布或删除时，它会暂停请你接管。它不会猜密码，也不会执行网页脚本。
              </p>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy || !engineReady}
                  onClick={start}
                  className="inline-flex h-[30px] flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-accent px-3 text-[12px] font-medium text-white transition-[filter,opacity] hover:brightness-105 disabled:opacity-50"
                >
                  {busy ? <Spinner size={12} /> : <Icon name="spark" size={12} />}
                  开始任务
                </button>
                <button
                  type="button"
                  disabled={busy || !engineReady}
                  onClick={wander}
                  title="它自己选题、自己去逛，只读浏览"
                  className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-[8px] border border-line-strong/70 px-3 text-[12px] text-ink2 transition-colors hover:border-accent-line/70 hover:bg-accent-soft hover:text-accent disabled:opacity-50"
                >
                  自己逛逛
                </button>
              </div>

              {!engineReady ? (
                <p className="text-[11px] leading-4 text-warn">
                  先在对话页选择一个聊天模型，再回来开始任务。
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
