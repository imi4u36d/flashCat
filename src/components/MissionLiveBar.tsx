// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useState } from "react";

import { Icon } from "./Icon";
import { Spinner } from "./ui";
import { api, errorMessage } from "../lib/api";
import { cx } from "../lib/format";
import {
  MISSION_STATUS_LABEL,
  activeMission,
  missionStatusTone,
} from "../lib/missions";
import { useApp } from "../store";

function pageLabel(url: string, title: string): string {
  if (!url || url === "about:blank") return "";
  if (title.trim()) return title.trim();
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/// The mission keeps running when its panel is closed. This strip above the
/// composer is the promise that closing the panel is not "stopping": it shows
/// what the AI is reading and keeps pause / stop one click away.
export function MissionLiveBar() {
  const missions = useApp((state) => state.missions);
  const wanderEnabled = useApp((state) =>
    Boolean(state.snapshot?.settings.autonomyWanderEnabled),
  );
  const browser = useApp((state) => state.browser);
  const toast = useApp((state) => state.toast);
  const upsertMission = useApp((state) => state.upsertMission);
  const [busy, setBusy] = useState(false);

  const active = activeMission(missions);
  const openPanel = () => useApp.getState().setMissionPanelOpen(true);
  const watchBrowser = () => useApp.getState().setBrowserDockOpen(true);

  if (!active) {
    if (!wanderEnabled) return null;
    return (
      <div className="mb-2 flex h-[34px] items-center gap-2 rounded-[10px] border border-line/80 bg-well/30 px-3">
        <span className="relative flex h-[6px] w-[6px] shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-35" />
          <span className="relative inline-flex h-[6px] w-[6px] rounded-full bg-accent" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink2">
          自主探索已开启，正在准备下一个话题
        </span>
        <button
          type="button"
          onClick={openPanel}
          className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
        >
          查看
        </button>
      </div>
    );
  }

  const reading =
    active.status === "waiting" && active.waitReason
      ? active.waitReason
      : pageLabel(browser.url, browser.title) ||
        (active.mode === "wander" ? "正在挑选下一个页面" : active.goal);

  const togglePause = async () => {
    setBusy(true);
    try {
      upsertMission(
        await (active.status === "running"
          ? api.missionPause(active.id)
          : api.missionResume(active.id)),
      );
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      // Stopping free roaming means the continuous switch goes off too;
      // otherwise the scheduler would mint the next topic in a minute.
      if (active.mode === "wander" && wanderEnabled) {
        await useApp.getState().updateSettings({ autonomyWanderEnabled: false });
      }
      upsertMission(await api.missionStop(active.id));
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-2 flex h-[36px] items-center gap-1.5 rounded-[10px] border border-line bg-well/40 pl-2.5 pr-1.5">
      <button
        type="button"
        onClick={openPanel}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        title="打开自主探索面板"
      >
        <Icon
          name="spark"
          size={12}
          className={cx("shrink-0", missionStatusTone(active.status))}
        />
        <span
          className={cx(
            "shrink-0 text-[11px] font-medium",
            missionStatusTone(active.status),
          )}
        >
          {MISSION_STATUS_LABEL[active.status]}
        </span>
        <span className="min-w-0 truncate text-[10.5px] text-ink3">
          {reading}
        </span>
        <span className="ml-auto shrink-0 text-[10px] tabular-nums text-ink3">
          {active.steps} 步
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void togglePause()}
          title={active.status === "running" ? "暂停" : "继续"}
          aria-label={active.status === "running" ? "暂停自主探索" : "继续自主探索"}
          className="flex h-[24px] w-[24px] items-center justify-center rounded-[7px] text-ink3 transition-colors hover:bg-well hover:text-ink disabled:opacity-45"
        >
          {busy ? (
            <Spinner size={11} />
          ) : (
            <Icon
              name={active.status === "running" ? "pause" : "play"}
              size={11.5}
            />
          )}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void stop()}
          title="停止自主探索"
          aria-label="停止自主探索"
          className="flex h-[24px] w-[24px] items-center justify-center rounded-[7px] text-ink3 transition-colors hover:bg-bad/10 hover:text-bad disabled:opacity-45"
        >
          <Icon name="stop" size={11.5} />
        </button>
        <button
          type="button"
          onClick={watchBrowser}
          title="在右侧浏览器里看它正在读的页面"
          aria-label="看它浏览"
          className="flex h-[24px] w-[24px] items-center justify-center rounded-[7px] text-ink3 transition-colors hover:bg-well hover:text-ink"
        >
          <Icon name="globe" size={11.5} />
        </button>
      </div>
    </div>
  );
}
