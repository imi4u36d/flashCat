// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import { Icon } from "../components/Icon";
import { Button, Empty, IconButton, LocalImage, Modal, Segmented, cx } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { shortModel } from "../lib/format";
import { useApp } from "../store";

interface GalleryItem {
  id: string;
  path: string;
  model: string;
  note: string;
  createdAt: number | null;
  kind: "image" | "video";
  imageSeed: number | null;
  imageModel: string | null;
  personaId: string | null;
}

export function GalleryPage() {
  const { t } = useTranslation();
  // 只订阅 threads：日志 / 引擎状态推送不会让整面画廊重渲染。
  const threads = useApp((state) => state.snapshot?.chat.threads);
  const personas = useApp((state) => state.snapshot?.personas ?? []);
  const toast = useApp((state) => state.toast);
  const setPage = useApp((state) => state.setPage);
  const refresh = useApp((state) => state.refresh);
  const supportDir = useApp((state) => state.snapshot?.supportDir);
  const [tab, setTab] = useState<"image" | "video">("image");
  const [active, setActive] = useState<GalleryItem | null>(null);
  const [locking, setLocking] = useState(false);

  const items = useMemo(() => {
    const rows: GalleryItem[] = [];
    for (const thread of threads ?? []) {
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
            imageSeed: message.imageSeed ?? null,
            imageModel: message.imageModel ?? null,
            personaId: thread.personaId ?? null,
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
            imageSeed: null,
            imageModel: null,
            personaId: thread.personaId ?? null,
          });
        }
      }
    }
    return rows.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
  }, [threads]);

  const hasImages = items.some((item) => item.kind === "image");
  const hasVideos = items.some((item) => item.kind === "video");
  useEffect(() => {
    // Without any rendered image, opening on an empty tab hides real work.
    if (tab === "image" && !hasImages && hasVideos) setTab("video");
  }, [tab, hasImages, hasVideos]);
  const visible = useMemo(() => items.filter((item) => item.kind === tab), [items, tab]);
  const activeIndex = active ? visible.findIndex((item) => item.id === active.id) : -1;

  useEffect(() => {
    if (!active || visible.length <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        const prev = (activeIndex - 1 + visible.length) % visible.length;
        setActive(visible[prev]);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        const next = (activeIndex + 1) % visible.length;
        setActive(visible[next]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, activeIndex, visible]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-8 pt-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "image", label: t("gallery.tabImages") },
              { value: "video", label: t("gallery.tabVideos") },
            ]}
          />
          <div className="flex items-center gap-2">
            <span className="num font-mono text-[11.5px] font-medium text-ink3">
              {t(tab === "image" ? "gallery.imageCount" : "gallery.videoCount", { count: visible.length })}
            </span>
            <IconButton
              size="iconSm"
              variant="ghost"
              icon="refresh"
              label={t("gallery.refresh")}
              onClick={() => void refresh()}
            />
            <IconButton
              size="iconSm"
              variant="ghost"
              icon="folder"
              label={t("gallery.openSupportDir")}
              onClick={() => {
                if (supportDir) void api.revealPath(supportDir);
              }}
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="flex min-h-[calc(100vh-230px)] items-center justify-center animate-fade-up">
            <Empty
              icon={tab === "image" ? "image" : "film"}
              title={tab === "image" ? t("gallery.emptyImages") : t("gallery.emptyVideos")}
              detail={
                <>
                  {tab === "image" ? t("gallery.emptyImagesHint") : t("gallery.emptyVideosHint")}
                  <br />
                  {t("gallery.baseImagesNote")}
                </>
              }
              action={
                <Button size="sm" variant="primary" pill onClick={() => setPage("chat")}>
                  {t("gallery.goToChat")}
                </Button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {visible.map((item, index) =>
              item.kind === "image" ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActive(item)}
                  className="stagger-item group relative aspect-square overflow-hidden rounded-[12px] border border-line/70 bg-well transition-colors duration-200 hover:border-line-strong tactile"
                  style={{ "--stagger": Math.min(index, 12) } as CSSProperties}
                >
                  <LocalImage
                    path={item.path}
                    className="h-full w-full object-cover transition-transform duration-300 ease-[var(--ease-spring)] group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-x-0 bottom-0 translate-y-full bg-gradient-to-t from-black/75 via-black/35 to-transparent px-3.5 pb-2.5 pt-8 text-left text-[11px] font-medium text-white backdrop-blur-[2px] transition-transform duration-200 ease-[var(--ease-spring)] group-hover:translate-y-0">
                    {item.model}
                  </div>
                </button>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActive(item)}
                  className="stagger-item group relative aspect-square overflow-hidden rounded-[12px] border border-line/70 bg-black text-ink3 transition-colors duration-200 hover:border-line-strong tactile"
                  style={{ "--stagger": Math.min(index, 12) } as CSSProperties}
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
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform duration-200 ease-[var(--ease-spring-snappy)] group-hover:scale-110">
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
        title={
          active && visible.length > 1
            ? t("gallery.resultTitleIndexed", {
                current: activeIndex + 1,
                total: visible.length,
              })
            : t("gallery.resultTitle")
        }
        width={760}
      >
        {active ? (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-[12px] border border-line bg-black">
              {active.kind === "video" ? (
                <video
                  key={active.id}
                  controls
                  autoPlay
                  preload="metadata"
                  src={convertFileSrc(active.path)}
                  className="max-h-[62vh] w-full"
                />
              ) : (
                <LocalImage
                  key={active.id}
                  path={active.path}
                  className="max-h-[62vh] w-full object-contain animate-fade-in"
                />
              )}
              {visible.length > 1 ? (
                <>
                  <button
                    type="button"
                    aria-label={t("gallery.prevItem")}
                    onClick={() => {
                      const prev = (activeIndex - 1 + visible.length) % visible.length;
                      setActive(visible[prev]);
                    }}
                    className="glass-panel absolute left-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile"
                  >
                    <Icon name="chevronLeft" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={t("gallery.nextItem")}
                    onClick={() => {
                      const next = (activeIndex + 1) % visible.length;
                      setActive(visible[next]);
                    }}
                    className="glass-panel absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink2 transition-colors hover:text-ink tactile"
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink3">
              <span className="font-mono">{active.model}</span>
              {active.note ? <span>· {active.note}</span> : null}
              <div className="ml-auto flex items-center gap-3">
                {active.kind === "image" ? (
                  <button
                    type="button"
                    disabled={locking}
                    onClick={async () => {
                      setLocking(true);
                      try {
                        const res = await api.setIdentityReference({
                          personaId: active.personaId,
                          path: active.path,
                          seed: active.imageSeed,
                          model: active.imageModel,
                          setPrimary: true,
                        });
                        const targetLabel = active.personaId
                          ? personas.find((p) => p.id === active.personaId)?.name ?? t("gallery.currentPersona")
                          : t("gallery.defaultAssistant");
                        const current = useApp.getState().snapshot;
                        if (current) {
                          if (res.personaId) {
                            useApp.setState({
                              snapshot: {
                                ...current,
                                personas: current.personas.map((item) =>
                                  item.id === res.personaId ? { ...item, identity: res.identity } : item,
                                ),
                              },
                            });
                          } else {
                            useApp.setState({
                              snapshot: {
                                ...current,
                                settings: { ...current.settings, assistantIdentity: res.identity },
                              },
                            });
                          }
                        }
                        toast("success", t("gallery.identitySet", { target: targetLabel }));
                      } catch (error) {
                        toast("error", errorMessage(error));
                      } finally {
                        setLocking(false);
                      }
                    }}
                    className={cx("inline-flex items-center gap-1 text-accent hover:underline tactile disabled:opacity-50")}
                  >
                    <Icon name="persona" size={11} />
                    {locking ? t("gallery.saving") : t("gallery.setPortrait")}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void api.revealPath(active.path)}
                  className={cx("inline-flex items-center gap-1 text-accent hover:underline tactile")}
                >
                  <Icon name="folder" size={11} />
                  {t("gallery.showFile")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
