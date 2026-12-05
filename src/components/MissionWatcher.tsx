// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect } from "react";

import { on } from "../lib/api";
import type { Mission } from "../lib/types";
import { useApp } from "../store";

/// Global mission notifier. The dock can be closed while a mission keeps
/// browsing; this surfaces the two moments that need a human: it is stuck
/// waiting for a takeover, or it has a result worth reading.
export function MissionWatcher() {
  useEffect(() => {
    const unlisten = on<Mission>("mission://state", (mission) => {
      const state = useApp.getState();
      if (mission.status === "waiting") {
        state.toast(
          "info",
          `AI 需要你接管：${mission.waitReason ?? mission.goal}`,
        );
      } else if (mission.status === "done") {
        state.toast(
          "success",
          `AI 完成了任务：${mission.summary ?? mission.goal}`.slice(0, 120),
        );
      } else if (mission.status === "failed") {
        state.toast(
          "error",
          `AI 任务失败：${mission.error ?? mission.goal}`.slice(0, 120),
        );
      }
    });
    return () => {
      void unlisten.then((stop) => stop()).catch(() => undefined);
    };
  }, []);
  return null;
}
