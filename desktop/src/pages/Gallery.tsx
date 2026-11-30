// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

import { Icon } from "../components/Icon";
import { LocalImage, Modal, Segmented } from "../components/ui";
import { api } from "../lib/api";
import { shortModel } from "../lib/format";
import { useApp } from "../store";

interface GalleryItem {
  id: string;
  path: string;
  model: string;
  note: string;
  createdAt: number | null;
  kind: "image" | "video";
}

export function GalleryPage() {
  const snapshot = useApp((state) => state.snapshot);
  const setPage = useApp((state) => state.setPage);
  const [tab, setTab] = useState<"image" | "video">("image");
  const [active, setActive] = useState<GalleryItem | null>(null);

  const items = useMemo(() => {
    const rows: GalleryItem[] = [];
    for (const thread of snapshot?.chat.threads ?? []) {
      for (const message of thread.messages) {
        if (message.role !== "assistant") continue;
        const model = shortModel(message.model);
        const images = message.imagePaths.length
          ? message.imagePaths
          : message.imagePath
            ? [message.imagePath]
            : [];
        for (const path of images) {
          rows.push({
            id: `${message.id}:${path}`,
            path,
            model,
            note: message.imageNote ?? "",
            createdAt: message.createdAt,
            kind: "image",
          });
        }
        if (message.videoPath) {
          rows.push({
            id: `${message.id}:${message.videoPath}`,
            path: message.videoPath,
            model,
            note: message.videoNote ?? "",
            createdAt: message.createdAt,
            kind: "video",
          });
        }
      }
    }
    return rows.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
  }, [snapshot?.chat.threads]);

  const hasImages = items.some((item) => item.kind === "image");
  const hasVideos = items.some((item) => item.kind === "video");
  useEffect(() => {
    // Without any rendered image, opening on an empty tab hides real work.
    if (tab === "image" && !hasImages && hasVideos) setTab("video");
  }, [tab, hasImages, hasVideos]);
  const visible = items.filter((item) => item.kind === tab);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-8 pt-2">
        <div className="mb-3">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "image", label: "图片" },
              { value: "video", label: "视频" },
            ]}
          />
        </div>

        {visible.length === 0 ? (
          <div className="flex min-h-[calc(100vh-230px)] flex-col items-center justify-center px-6 text-center">
            <Icon name={tab === "image" ? "image" : "film"} size={24} className="text-ink3" />
            <div className="mt-3 text-[12.5px] font-semibold text-ink">
              {tab === "image" ? "还没有生成的图片" : "还没有生成的视频"}
            </div>
            <p className="mt-1 max-w-[360px] text-[11px] leading-5 text-ink3">
              在对话里让模型生成{tab === "image" ? "图片" : "视频"}后，作品会自动出现在这里。
              <br />
              你发给模型的底图不会被收录。
            </p>
            <button
              type="button"
              onClick={() => setPage("chat")}
              className="mt-3 inline-flex h-[28px] items-center rounded-full bg-[#1d1d1f] px-3.5 text-[11.5px] font-medium hover:brightness-110 dark:bg-white"
              style={{ color: "#ffffff" }}
            >
              前往对话
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
            {visible.map((item) =>
              item.kind === "image" ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActive(item)}
                  className="group relative aspect-square overflow-hidden rounded-[12px] border border-line bg-well"
                >
                  <LocalImage
                    path={item.path}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  <div className="absolute inset-x-0 bottom-0 translate-y-full bg-gradient-to-t from-black/60 to-transparent px-3 pb-2.5 pt-8 text-left text-[10.5px] text-white transition-transform group-hover:translate-y-0">
                    {item.model}
                  </div>
                </button>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActive(item)}
                  className="group relative aspect-square overflow-hidden rounded-[12px] border border-line bg-black text-ink3 hover:border-line-strong"
                >
                  <video
                    muted
                    preload="metadata"
                    src={convertFileSrc(item.path)}
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget;
                      if (video.duration > 0) {
                        video.currentTime = Math.min(0.1, video.duration / 2);
                      }
                    }}
                    className="h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
                  />
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm">
                      <Icon name="play" size={13} />
                    </span>
                  </span>
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-left font-mono text-[9.5px] text-white">
                    {item.path.split("/").pop()}
                  </span>
                </button>
              ),
            )}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(active)}
        onClose={() => setActive(null)}
        title="生成结果"
        width={760}
      >
        {active ? (
          <div className="space-y-3">
            <div className="overflow-hidden rounded-[12px] border border-line bg-black">
              {active.kind === "video" ? (
                <video
                  controls
                  autoPlay
                  preload="metadata"
                  src={convertFileSrc(active.path)}
                  className="max-h-[62vh] w-full"
                />
              ) : (
                <LocalImage path={active.path} className="max-h-[62vh] w-full object-contain" />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink3">
              <span className="font-mono">{active.model}</span>
              {active.note ? <span>· {active.note}</span> : null}
              <button
                type="button"
                onClick={() => void api.revealPath(active.path)}
                className="ml-auto inline-flex items-center gap-1 text-accent hover:underline"
              >
                <Icon name="folder" size={11} />
                显示文件
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
