// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";

import { Icon, type IconName } from "../components/Icon";
import {
  Button,
  Card,
  Drawer,
  Empty,
  Modal,
  Pill,
  SectionHeader,
  Switch,
  Tag,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import type { PluginPermission, PluginTool, PluginView } from "../lib/types";
import { useApp } from "../store";

const iconMap: Record<string, IconName> = {
  "wrench.and.screwdriver": "tool",
  "sidebar.left": "sidebar",
  folder: "folder",
  bolt: "bolt",
  sparkles: "spark",
};

export function PluginsPage() {
  const snapshot = useApp((state) => state.snapshot);
  const toast = useApp((state) => state.toast);
  const [target, setTarget] = useState<PluginView | null>(null);
  const [removeTarget, setRemoveTarget] = useState<PluginView | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const plugins = snapshot?.plugins ?? [];

  useEffect(() => {
    api.removedPlugins().then(setRemoved).catch(() => undefined);
  }, [plugins.length]);

  const toggle = async (plugin: PluginView, enabled: boolean) => {
    setBusy(plugin.id);
    try {
      const next = await api.togglePlugin(plugin.id, enabled);
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, plugins: next } });
      }
      toast("success", `${plugin.name} 已${enabled ? "启用" : "停用"}`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const rescan = async () => {
    try {
      const next = await api.rescanPlugins();
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, plugins: next } });
      }
      setRemoved(await api.removedPlugins());
      toast("success", `已发现 ${next.length} 个插件`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    try {
      const next = await api.removePlugin(removeTarget.id);
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, plugins: next } });
      }
      setRemoved(await api.removedPlugins());
      setRemoveTarget(null);
      setTarget(null);
      toast("success", "插件目录已移到可恢复区");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const restore = async (id: string) => {
    try {
      const next = await api.restorePlugin(id);
      const current = useApp.getState().snapshot;
      if (current) {
        useApp.setState({ snapshot: { ...current, plugins: next } });
      }
      setRemoved(await api.removedPlugins());
      toast("success", `已恢复 ${id}`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const enabled = plugins.filter((plugin) => plugin.enabled).length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-5 pb-8 pt-4">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">插件</h2>
            <p className="mt-0.5 text-[11.5px] text-ink3">
              {plugins.length} 个声明式包 · {enabled} 个启用 · 扫描不执行任何插件代码
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              icon="folder"
              onClick={() => {
                const path = snapshot?.supportDir
                  ? `${snapshot.supportDir}/plugins`
                  : snapshot?.supportDir ?? "";
                if (path) void api.revealPath(path).catch(() => api.openPath(snapshot?.supportDir ?? ""));
              }}
            >
              打开插件目录
            </Button>
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => void rescan()}>
              重新扫描
            </Button>
          </div>
        </div>

        {plugins.length === 0 ? (
          <Card>
            <Empty
              icon="plugins"
              title="没有发现插件"
              detail="把包含 plugin.json 的目录放进支持目录的 plugins 下，或在设置里启用随应用分发的那一份。"
              action={
                <Button variant="secondary" icon="refresh" onClick={() => void rescan()}>
                  重新扫描
                </Button>
              }
            />
          </Card>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {plugins.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                busy={busy === plugin.id}
                onToggle={(enabled) => void toggle(plugin, enabled)}
                onOpen={() => setTarget(plugin)}
              />
            ))}
          </div>
        )}

        {removed.length ? (
          <div className="mt-5">
            <SectionHeader
              title="可恢复"
              detail="用户安装的插件被移除后目录仍在 plugin-data/removed-plugins 下"
            />
            <div className="space-y-1.5">
              {removed.map((id) => (
                <Card key={id} className="flex items-center gap-3 px-3.5 py-2">
                  <Icon name="plugins" size={13} className="text-ink3" />
                  <span className="flex-1 truncate font-mono text-[11px] text-ink2">{id}</span>
                  <Button size="sm" variant="secondary" icon="restore" onClick={() => void restore(id)}>
                    恢复
                  </Button>
                </Card>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-5 rounded-[12px] border border-line bg-well/40 px-3.5 py-3 text-[10.5px] leading-5 text-ink3">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-ink2">
            <Icon name="shield" size={12} />
            安全边界
          </div>
          插件是目录里的声明式包：manifest 只描述侧栏展示、权限与工具配方，扫描器不执行插件代码。
          删除插件目录只是卸载，不会改动会话历史或工作目录。工具写盘前展示路径与计划，删除默认拒绝。
        </div>
      </div>

      <Drawer
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={target?.name ?? "插件"}
        width={480}
        footer={
          target ? (
            <>
              {!target.bundled ? (
                <Button variant="danger" onClick={() => setRemoveTarget(target)}>
                  移除插件
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setTarget(null)}>
                关闭
              </Button>
            </>
          ) : null
        }
      >
        {target ? <PluginDetail plugin={target} /> : null}
      </Drawer>

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="移除插件"
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              移除
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          目录会移动到可恢复区，插件从列表中消失；会话与工作目录不受影响。可以稍后在插件页恢复。
        </p>
        <div className="mt-2 selectable break-all rounded-lg bg-well px-2.5 py-2 font-mono text-[10px] text-ink3">
          {removeTarget?.path}
        </div>
      </Modal>
    </div>
  );
}

function PluginCard({
  plugin,
  busy,
  onToggle,
  onOpen,
}: {
  plugin: PluginView;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onOpen: () => void;
}) {
  return (
    <Card className={cx("flex flex-col p-4", !plugin.enabled && "opacity-65")}>
      <div className="flex items-start gap-3">
        <span
          className={cx(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px]",
            plugin.enabled ? "bg-accent-soft text-accent" : "bg-well text-ink3",
          )}
        >
          <Icon name={iconMap[plugin.icon] ?? "plugins"} size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[13.5px] font-semibold text-ink">{plugin.name}</h3>
            <span className="font-mono text-[9.5px] text-ink3">{plugin.version}</span>
            {plugin.bundled ? <Pill tone="neutral">随应用分发</Pill> : <Pill tone="info">用户安装</Pill>}
          </div>
          <p className="mt-1 text-[11px] leading-4 text-ink3">{plugin.summary}</p>
        </div>
        <Switch
          checked={plugin.enabled}
          onChange={onToggle}
          disabled={busy}
          label={`${plugin.name} 启用`}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {plugin.capabilities.map((capability) => (
          <Tag key={capability}>{capability}</Tag>
        ))}
        {plugin.tools.length ? <Tag>{plugin.tools.length} 个工具</Tag> : null}
        {plugin.sidebar ? <Tag>侧栏</Tag> : null}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {plugin.permissions.slice(0, 4).map((permission) => (
          <PermissionBadge key={permission.id} permission={permission} />
        ))}
      </div>

      <div className="mt-auto flex items-center justify-between border-t border-line pt-2.5">
        <span className="truncate font-mono text-[9.5px] text-ink3">{plugin.id}</span>
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex items-center gap-1 text-[10.5px] font-medium text-accent hover:underline"
        >
          详情
          <Icon name="chevronRight" size={10} />
        </button>
      </div>
    </Card>
  );
}

function PermissionBadge({ permission }: { permission: PluginPermission }) {
  const tone =
    permission.mode === "automatic"
      ? "good"
      : permission.mode === "ask"
        ? "warn"
        : "bad";
  const label =
    permission.mode === "automatic"
      ? "自动"
      : permission.mode === "ask"
        ? "询问"
        : "拒绝";
  return (
    <span className="inline-flex items-center gap-1 rounded-[5px] border border-line bg-well/60 px-1.5 py-0.5 text-[9.5px] text-ink2">
      {permission.title}
      <span
        className={cx(
          "font-medium",
          tone === "good" ? "text-good" : tone === "warn" ? "text-warn" : "text-bad",
        )}
      >
        {label}
      </span>
    </span>
  );
}

function PluginDetail({ plugin }: { plugin: PluginView }) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-[13px] bg-accent-soft text-accent">
          <Icon name={iconMap[plugin.icon] ?? "plugins"} size={22} />
        </span>
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-ink">{plugin.name}</div>
          <div className="mt-0.5 selectable break-all font-mono text-[9.5px] text-ink3">
            {plugin.id} · {plugin.version}
          </div>
        </div>
      </div>
      <p className="text-[11.5px] leading-5 text-ink2">{plugin.summary}</p>

      <div>
        <SectionHeader title="权限" detail="写盘与删除默认需要确认或直接拒绝" />
        <div className="space-y-1.5">
          {plugin.permissions.map((permission) => (
            <div
              key={permission.id}
              className="flex items-start justify-between gap-3 rounded-[9px] border border-line bg-well/40 px-2.5 py-2"
            >
              <div>
                <div className="text-[11px] font-medium text-ink2">{permission.title}</div>
                <div className="mt-0.5 text-[10px] leading-4 text-ink3">{permission.detail}</div>
              </div>
              <PermissionBadge permission={permission} />
            </div>
          ))}
        </div>
      </div>

      <div>
        <SectionHeader
          title="工具"
          detail={`${plugin.tools.length} 个配方，参数与步骤都来自 plugin.json`}
        />
        {plugin.tools.length === 0 ? (
          <div className="rounded-[9px] border border-dashed border-line px-3 py-4 text-center text-[10.5px] text-ink3">
            这个插件只提供侧栏或上下文能力。
          </div>
        ) : (
          <div className="space-y-1.5">
            {plugin.tools.map((tool) => (
              <ToolRow key={tool.id} tool={tool} />
            ))}
          </div>
        )}
      </div>

      <div>
        <SectionHeader title="目录" detail="卸载就是删除或移走这个目录" />
        <div className="selectable break-all rounded-[9px] border border-line bg-well/50 px-2.5 py-2 font-mono text-[9.5px] text-ink3">
          {plugin.path}
        </div>
      </div>
    </div>
  );
}

function ToolRow({ tool }: { tool: PluginTool }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-[9px] border border-line bg-well/40">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left"
      >
        <Icon name="tool" size={11} className="shrink-0 text-ink3" />
        <span className="text-[11px] font-medium text-ink2">{tool.title}</span>
        <span className="ml-auto font-mono text-[9px] text-ink3">{tool.id}</span>
        <Icon
          name="chevronDown"
          size={10}
          className={cx("text-ink3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div className="border-t border-line px-2.5 py-2">
          <p className="text-[10px] leading-4 text-ink3">{tool.summary}</p>
          {tool.parameters?.length ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(tool.parameters as Array<{ name?: string; detail?: string }>).map(
                (parameter, index) => (
                  <Tag key={`${parameter.name}-${index}`}>
                    {parameter.name ?? "arg"}
                    {parameter.detail ? ` · ${parameter.detail}` : ""}
                  </Tag>
                ),
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
