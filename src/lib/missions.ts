// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { Mission } from "./types";

export const LIVE_MISSION_STATUSES: Mission["status"][] = [
  "running",
  "paused",
  "waiting",
];

export const MISSION_STATUS_LABEL: Record<Mission["status"], string> = {
  running: "正在自主浏览",
  paused: "已暂停",
  waiting: "需要你接管",
  done: "已完成",
  failed: "失败",
  stopped: "已停止",
};

export function isMissionLive(mission: Mission | null | undefined): boolean {
  return Boolean(mission && LIVE_MISSION_STATUSES.includes(mission.status));
}

export function sortMissions(rows: Mission[]): Mission[] {
  return [...rows].sort((left, right) => right.updatedAt - left.updatedAt);
}

export function activeMission(missions: Mission[]): Mission | null {
  return missions.find((mission) => isMissionLive(mission)) ?? null;
}

export function missionStatusTone(status: Mission["status"]): string {
  switch (status) {
    case "running":
      return "text-accent";
    case "waiting":
      return "text-warn";
    case "done":
      return "text-good";
    case "failed":
      return "text-bad";
    default:
      return "text-ink2";
  }
}
