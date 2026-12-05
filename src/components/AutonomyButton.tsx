// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { IconButton } from "./ui";
import { activeMission, isMissionLive } from "../lib/missions";
import { useApp } from "../store";

/// Chat-page entry for the autonomous explorer. It sits next to the browser
/// button in the title bar: the panel it opens lives over the chat column, so
/// the browser dock keeps showing the page the AI is actually reading.
export function AutonomyButton() {
  const open = useApp((state) => state.missionPanelOpen);
  const setOpen = useApp((state) => state.setMissionPanelOpen);
  const missions = useApp((state) => state.missions);
  const wanderEnabled = useApp((state) =>
    Boolean(state.snapshot?.settings.autonomyWanderEnabled),
  );
  const active = activeMission(missions);
  const live = isMissionLive(active);

  const label = live
    ? active?.status === "waiting"
      ? "自主探索需要你接管"
      : active?.status === "paused"
        ? "自主探索已暂停"
        : "自主探索正在浏览"
    : wanderEnabled
      ? "自主探索已开启"
      : "自主探索：让它自己选题、连续浏览";

  return (
    <div className="relative">
      <IconButton
        icon="spark"
        label={label}
        variant={open || live || wanderEnabled ? "soft" : "ghost"}
        onClick={() => setOpen(!open)}
      />
      {live || wanderEnabled ? (
        <span
          aria-hidden="true"
          className={
            live
              ? "pointer-events-none absolute right-[5px] top-[5px] h-[5px] w-[5px] animate-pulse rounded-full bg-accent"
              : "pointer-events-none absolute right-[5px] top-[5px] h-[5px] w-[5px] rounded-full bg-accent/60"
          }
        />
      ) : null}
    </div>
  );
}
