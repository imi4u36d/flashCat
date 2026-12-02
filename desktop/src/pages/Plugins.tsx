// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";

import { Icon, type IconName } from "../components/Icon";
import {
  Button,
  Card,
  Drawer,
  Empty,
  Field,
  Input,
  Modal,
  Pill,
  SectionHeader,
  Segmented,
  Switch,
  Tag,
  cx,
} from "../components/ui";
import { api, errorMessage, on } from "../lib/api";
import { capabilityLabel } from "../lib/sidebarOrganizer";
import type {
  PluginPermission,
  PluginTool,
  PluginView,
  ToolboxTool,
  ToolboxView,
  ToolParameter,
  Workspace,
} from "../lib/types";
import { useApp } from "../store";
import { SkillsPanel } from "./Skills";

const iconMap: Record<string, IconName> = {
  "wrench.and.screwdriver": "tool",
  "sidebar.left": "sidebar",
  folder: "folder",
  bolt: "bolt",
  sparkles: "spark",
};

export function PluginsPage() {
  const snapshot = useApp((state) => state.snapshot);
  const refresh = useApp((state) => state.refresh);
  const toast = useApp((state) => state.toast);
  const tab = useApp((state) => state.pluginsTab);
  const setTab = useApp((state) => state.setPluginsTab);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<PluginView | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [toolbox, setToolbox] = useState<ToolboxView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const plugins = snapshot?.plugins ?? [];
  const workspaces = snapshot?.workspaces ?? [];
  const target = plugins.find((plugin) => plugin.id === targetId) ?? null;

  useEffect(() => {
    api.removedPlugins().then(setRemoved).catch(() => undefined);
  }, [plugins.length]);

  useEffect(() => {
    if (tab === "skills") {
      setTargetId(null);
      setRemoveTarget(null);
    }
  }, [tab]);

  useEffect(() => {
    void api.toolboxTools().then(setToolbox).catch(() => undefined);
    let disposed = false;
    const unlisten: Array<() => void> = [];
    void on<ToolboxView>("toolbox://changed", (view) => setToolbox(view)).then((fn) => {
      if (disposed) fn();
      else unlisten.push(fn);
    });
    return () => {
      disposed = true;
      for (const fn of unlisten) fn();
    };
  }, []);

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
      setTargetId(null);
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
        <div className="mb-3">
          <Segmented
            value={tab}
            size="sm"
            options={[
              { value: "plugins", label: "插件" },
              { value: "skills", label: "技能" },
            ]}
            onChange={setTab}
          />
        </div>

        {tab === "skills" ? (
          <SkillsPanel />
        ) : (
          <>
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
                onOpen={() => setTargetId(plugin.id)}
                toolCount={
                  plugin.id === "com.flashcat.toolbox"
                    ? toolbox?.tools.length
                    : undefined
                }
                workspaceCount={
                  plugin.capabilities.some((cap) => cap.toLowerCase() === "sidebar")
                    ? workspaces.length
                    : undefined
                }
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
          </>
        )}
      </div>

      <Drawer
        open={Boolean(target)}
        onClose={() => setTargetId(null)}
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
              <Button variant="ghost" onClick={() => setTargetId(null)}>
                关闭
              </Button>
            </>
          ) : null
        }
      >
        {target ? (
          <PluginDetail
            plugin={target}
            busy={busy === target.id}
            onToggle={(enabled) => void toggle(target, enabled)}
            toolbox={toolbox}
            onToolboxChange={setToolbox}
            workspaces={workspaces}
            onWorkspacesRefresh={refresh}
          />
        ) : null}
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
  toolCount,
  workspaceCount,
}: {
  plugin: PluginView;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onOpen: () => void;
  toolCount?: number;
  workspaceCount?: number;
}) {
  return (
    <Card interactive className={cx("flex flex-col p-4", !plugin.enabled && "opacity-65")}>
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
          <Tag key={capability}>{capabilityLabel(capability)}</Tag>
        ))}
        {(toolCount ?? plugin.tools.length) ? (
          <Tag>{toolCount ?? plugin.tools.length} 个工具</Tag>
        ) : null}
        {workspaceCount !== undefined ? <Tag>{workspaceCount} 个工作目录</Tag> : null}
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
          className="group inline-flex items-center gap-1 text-[10.5px] font-medium text-accent hover:underline tactile"
        >
          详情
          <Icon
            name="chevronRight"
            size={10}
            className="transition-transform duration-150 group-hover:translate-x-0.5"
          />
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

function PluginDetail({
  plugin,
  busy,
  onToggle,
  toolbox,
  onToolboxChange,
  workspaces,
  onWorkspacesRefresh,
}: {
  plugin: PluginView;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  toolbox: ToolboxView | null;
  onToolboxChange: (view: ToolboxView) => void;
  workspaces: Workspace[];
  onWorkspacesRefresh: () => Promise<void>;
}) {
  const isToolbox =
    plugin.detail === "toolbox" || plugin.id === "com.flashcat.toolbox";
  const isWorkspaces =
    plugin.detail === "workspaces" ||
    plugin.capabilities.some((capability) => capability.toLowerCase() === "sidebar");

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[13px] bg-accent-soft text-accent">
          <Icon name={iconMap[plugin.icon] ?? "plugins"} size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-ink">{plugin.name}</div>
          <div className="mt-0.5 selectable break-all font-mono text-[9.5px] text-ink3">
            {plugin.id} · {plugin.version}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {plugin.capabilities.map((capability) => (
              <Tag key={capability}>{capabilityLabel(capability)}</Tag>
            ))}
          </div>
        </div>
        <Switch
          checked={plugin.enabled}
          onChange={onToggle}
          disabled={busy}
          label={`${plugin.name} 启用`}
        />
      </div>
      {!plugin.enabled ? (
        <div className="rounded-[9px] border border-line bg-well/50 px-2.5 py-2 text-[10px] leading-4 text-ink3">
          已停用：运行时不会加载这个插件的侧栏接管或工具。
        </div>
      ) : null}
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

      {isToolbox ? (
        <ToolboxPanel view={toolbox} onChange={onToolboxChange} />
      ) : isWorkspaces ? (
        <WorkspacesPanel
          workspaces={workspaces}
          enabled={plugin.enabled}
          onRefresh={onWorkspacesRefresh}
        />
      ) : (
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
      )}

      <div>
        <SectionHeader title="目录" detail="卸载就是删除或移走这个目录" />
        <div className="selectable break-all rounded-[9px] border border-line bg-well/50 px-2.5 py-2 font-mono text-[9.5px] text-ink3">
          {plugin.path}
        </div>
      </div>
    </div>
  );
}

function WorkspacesPanel({
  workspaces,
  enabled,
  onRefresh,
}: {
  workspaces: Workspace[];
  enabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const toast = useApp((state) => state.toast);
  const setActiveWorkspaceId = useApp((state) => state.setActiveWorkspaceId);

  const openWorkspace = async () => {
    try {
      const previous = new Set(workspaces.map((ws) => ws.path));
      const result = await api.chooseWorkspace();
      if (!result) return;
      await onRefresh();
      const added =
        result.find((ws) => !previous.has(ws.path)) ??
        result[result.length - 1] ??
        null;
      if (added) setActiveWorkspaceId(added.path);
      toast("success", "已打开工作目录");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const togglePin = async (workspace: Workspace) => {
    try {
      await api.pinWorkspace(workspace.path, workspace.pinnedAt == null);
      await onRefresh();
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const remove = async (workspace: Workspace) => {
    try {
      await api.removeWorkspace(workspace.path);
      await onRefresh();
      toast("info", "已从侧栏移除；任务保留在普通对话里，重新打开目录即可恢复。");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  return (
    <div>
      <SectionHeader
        title="工作目录"
        detail={`${workspaces.length} 个目录 · 仅作用于侧栏项目与 Agent 工具范围`}
        actions={
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            disabled={!enabled}
            onClick={() => void openWorkspace()}
          >
            打开工作目录
          </Button>
        }
      />
      {workspaces.length === 0 ? (
        <div className="rounded-[9px] border border-dashed border-line px-3 py-4 text-center text-[10.5px] text-ink3">
          在侧栏「项目」中添加工作目录。
        </div>
      ) : (
        <div className="space-y-1.5">
          {workspaces.map((workspace) => (
            <div
              key={workspace.path}
              className="flex items-center gap-2.5 rounded-[9px] border border-line bg-well/40 px-2.5 py-2"
            >
              <Icon name="folder" size={12} className="shrink-0 text-ink3" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[11px] font-medium text-ink2">
                    {workspace.name}
                  </span>
                  {workspace.pinnedAt != null ? (
                    <Icon name="pin" size={10} className="shrink-0 text-ink3" />
                  ) : null}
                </div>
                <div className="selectable truncate font-mono text-[9.5px] text-ink3">
                  {workspace.path}
                </div>
              </div>
              <button
                type="button"
                title={workspace.pinnedAt != null ? "取消置顶" : "置顶"}
                aria-label={workspace.pinnedAt != null ? "取消置顶" : "置顶"}
                onClick={() => void togglePin(workspace)}
                className={cx(
                  "rounded-[5px] p-1 text-ink3 hover:bg-well hover:text-ink",
                  workspace.pinnedAt != null && "text-accent",
                )}
              >
                <Icon name="pin" size={11} />
              </button>
              <button
                type="button"
                title="在 Finder 中打开"
                aria-label="在 Finder 中打开"
                onClick={() => void api.revealPath(workspace.path).catch(() => undefined)}
                className="rounded-[5px] p-1 text-ink3 hover:bg-well hover:text-ink"
              >
                <Icon name="external" size={11} />
              </button>
              <button
                type="button"
                title="从侧栏移除"
                aria-label="从侧栏移除"
                onClick={() => void remove(workspace)}
                className="rounded-[5px] p-1 text-ink3 hover:bg-bad/5 hover:text-bad"
              >
                <Icon name="trash" size={11} />
              </button>
            </div>
          ))}
        </div>
      )}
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
                  <Tag key={index}>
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


function ToolboxPanel({
  view,
  onChange,
}: {
  view: ToolboxView | null;
  onChange: (view: ToolboxView) => void;
}) {
  const toast = useApp((state) => state.toast);
  const [editor, setEditor] = useState<{ tool: ToolboxTool; isNew: boolean } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ToolboxTool | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const apply = (next: ToolboxView) => onChange(next);

  const toggle = async (tool: ToolboxTool, enabled: boolean) => {
    setBusy(tool.id);
    try {
      apply(await api.toggleToolboxTool(tool.id, enabled));
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(deleteTarget.id);
    try {
      apply(await api.deleteToolboxTool(deleteTarget.id));
      toast("success", `${deleteTarget.title} 已从工具箱移除`);
      setDeleteTarget(null);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    try {
      apply(await api.restoreToolboxTools());
      setRestoreOpen(false);
      toast("success", "内置工具已恢复；自定义工具保留");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  if (!view) {
    return (
      <div className="py-6 text-center text-[10.5px] text-ink3">正在读取工具箱…</div>
    );
  }

  return (
    <div>
      <SectionHeader
        title="工具"
        detail={`${view.tools.length} 个定义 · 可编辑并持久化到 plugin-data/toolbox/tools.json`}
        actions={
          <>
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              onClick={() =>
                setEditor({
                  tool: {
                    id: "",
                    title: "",
                    summary: "",
                    parameters: [],
                    steps: [
                      {
                        id: "",
                        operation: "fs.list",
                        arguments: { path: "." },
                        forEach: null,
                        output: "entries",
                      },
                    ],
                    metaAction: null,
                    isBuiltIn: false,
                    enabled: true,
                    revision: 1,
                    updatedAt: Date.now() / 1000,
                  },
                  isNew: true,
                })
              }
            >
              新增
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon="restore"
              onClick={() => setRestoreOpen(true)}
            >
              恢复内置
            </Button>
          </>
        }
      />
      {!view.available ? (
        <div className="mb-2 rounded-[9px] border border-warn/30 bg-warn/5 px-2.5 py-2 text-[10px] leading-4 text-warn">
          工具箱插件不在插件目录里；内置工具暂时隐藏，自定义工具仍保留在磁盘上。
        </div>
      ) : !view.enabled ? (
        <div className="mb-2 rounded-[9px] border border-line bg-well/50 px-2.5 py-2 text-[10px] leading-4 text-ink3">
          工具箱插件已停用。定义与编辑结果会保留，但对话里不会注册这些工具。
        </div>
      ) : null}
      <div className="space-y-1.5">
        {view.tools.length === 0 ? (
          <div className="rounded-[9px] border border-dashed border-line px-3 py-4 text-center text-[10.5px] text-ink3">
            工具箱是空的。可以新增，或让 Agent 用 tool.create 创建。
          </div>
        ) : (
          view.tools.map((tool) => (
            <div
              key={tool.id}
              className={cx(
                "rounded-[9px] border border-line bg-well/40 px-2.5 py-2",
                !tool.enabled && "opacity-60",
              )}
            >
              <div className="flex items-start gap-2">
                <Icon name="tool" size={11} className="mt-0.5 shrink-0 text-ink3" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-ink2">{tool.title}</span>
                    <span className="font-mono text-[9px] text-ink3">{tool.id}</span>
                    {tool.isBuiltIn ? (
                      <Pill tone="neutral" className="h-[16px] px-1.5 text-[8px]">
                        内置
                      </Pill>
                    ) : (
                      <Pill tone="info" className="h-[16px] px-1.5 text-[8px]">
                        自定义
                      </Pill>
                    )}
                    {tool.metaAction ? (
                      <Pill tone="accent" className="h-[16px] px-1.5 text-[8px]">
                        元工具
                      </Pill>
                    ) : null}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-ink3">{tool.summary}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {tool.parameters.map((parameter) => (
                      <Tag key={parameter.name}>
                        {parameter.name}
                        {parameter.required ? " *" : ""}
                      </Tag>
                    ))}
                    <span className="font-mono text-[9px] text-ink3">
                      v{tool.revision} · {tool.steps.length} 步
                    </span>
                  </div>
                </div>
                <Switch
                  checked={tool.enabled}
                  onChange={(enabled) => void toggle(tool, enabled)}
                  disabled={busy === tool.id}
                  label={`${tool.title} 启用`}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-end gap-1 border-t border-line/70 pt-1.5">
                <button
                  type="button"
                  onClick={() => setEditor({ tool, isNew: false })}
                  className="inline-flex h-[24px] items-center gap-1 rounded-full px-2 text-[10px] text-ink2 hover:bg-well"
                >
                  <Icon name="sliders" size={10} />
                  编辑元数据
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(tool)}
                  className="inline-flex h-[24px] items-center gap-1 rounded-full px-2 text-[10px] text-bad hover:bg-bad/5"
                >
                  <Icon name="trash" size={10} />
                  删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editor ? (
        <ToolEditorModal
          tool={editor.tool}
          isNew={editor.isNew}
          onClose={() => setEditor(null)}
          onSaved={(next) => {
            apply(next);
            setEditor(null);
          }}
        />
      ) : null}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除工具"
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="danger" loading={busy === deleteTarget?.id} onClick={() => void remove()}>
              删除
            </Button>
          </>
        }
      >
        <p className="text-[12px] leading-5 text-ink2">
          删除后 Agent 不能再调用这个工具。内置工具可以用「恢复内置」找回；自定义工具删除后不可恢复。
        </p>
        <div className="mt-2 rounded-lg bg-well px-2.5 py-2 font-mono text-[10px] text-ink3">
          {deleteTarget?.id}
        </div>
      </Modal>

      <Modal
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        title="恢复内置工具"
        width={430}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRestoreOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void restore()}>
              恢复
            </Button>
          </>
        }
      >
        <p className="text-[12px] leading-5 text-ink2">
          会用插件清单里的定义重建内置工具，覆盖你对内置工具名称、描述和参数的修改；自定义工具保持不变。
        </p>
      </Modal>
    </div>
  );
}

function ToolEditorModal({
  tool,
  isNew,
  onClose,
  onSaved,
}: {
  tool: ToolboxTool;
  isNew: boolean;
  onClose: () => void;
  onSaved: (view: ToolboxView) => void;
}) {
  const toast = useApp((state) => state.toast);
  const [draft, setDraft] = useState<ToolboxTool>(tool);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(tool), [tool]);
  const valid = draft.title.trim().length > 0 && draft.summary.trim().length > 0;

  const save = async () => {
    setSaving(true);
    try {
      const next = isNew
        ? await api.createToolboxTool(draft)
        : await api.updateToolboxTool(draft);
      toast("success", isNew ? "工具已加入工具箱" : "工具元数据已保存");
      onSaved(next);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const updateParameter = (index: number, patch: Partial<ToolParameter>) => {
    setDraft((current) => ({
      ...current,
      parameters: current.parameters.map((parameter, position) =>
        position === index ? { ...parameter, ...patch } : parameter,
      ),
    }));
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? "新增工具" : "编辑工具"}
      width={760}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            icon="check"
            loading={saving}
            disabled={!valid}
            onClick={() => void save()}
          >
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_1.35fr_86px] gap-2">
          <Field label="名称">
            <Input
              value={draft.title}
              onChange={(event) =>
                setDraft((current) => ({ ...current, title: event.target.value }))
              }
              placeholder="例如 找 TODO"
            />
          </Field>
          <Field label="ID" hint={isNew ? "会自动补 custom." : "不可修改"}>
            <Input
              value={draft.id}
              disabled={!isNew}
              onChange={(event) =>
                setDraft((current) => ({ ...current, id: event.target.value }))
              }
              placeholder="custom.todo"
            />
          </Field>
          <Field label="启用">
            <div className="flex h-[34px] items-center">
              <Switch
                checked={draft.enabled}
                onChange={(enabled) =>
                  setDraft((current) => ({ ...current, enabled }))
                }
                label="启用工具"
              />
            </div>
          </Field>
        </div>

        <Field label="描述" hint="这是模型看到的工具说明">
          <textarea
            value={draft.summary}
            onChange={(event) =>
              setDraft((current) => ({ ...current, summary: event.target.value }))
            }
            rows={3}
            className="w-full resize-y rounded-[8px] border border-line bg-surface px-2.5 py-2 text-[11.5px] leading-5 text-ink outline-none focus:border-accent-line"
          />
        </Field>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-ink">参数</span>
            <button
              type="button"
              onClick={() =>
                setDraft((current) => ({
                  ...current,
                  parameters: [
                    ...current.parameters,
                    {
                      name: "",
                      detail: "",
                      type: "string",
                      required: false,
                      defaultValue: null,
                    },
                  ],
                }))
              }
              className="inline-flex items-center gap-1 text-[10px] text-accent hover:underline"
            >
              <Icon name="plus" size={10} />
              添加参数
            </button>
          </div>
          {draft.parameters.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-line px-2.5 py-3 text-center text-[10px] text-ink3">
              没有参数。
            </div>
          ) : (
            <div className="space-y-1.5">
              {draft.parameters.map((parameter, index) => (
                <div
                  key={index}
                  className="rounded-[8px] border border-line bg-well/40 px-2.5 py-2"
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={parameter.name}
                      onChange={(event) =>
                        updateParameter(index, { name: event.target.value })
                      }
                      placeholder="参数名"
                      className="h-[28px] w-[130px] font-mono text-[10.5px]"
                    />
                    <select
                      value={parameter.type}
                      onChange={(event) =>
                        updateParameter(index, { type: event.target.value })
                      }
                      className="h-[28px] rounded-[7px] border border-line bg-surface px-1.5 text-[10px] text-ink2 outline-none"
                    >
                      <option value="string">文本</option>
                      <option value="boolean">开关</option>
                      <option value="integer">整数</option>
                      <option value="object">对象</option>
                    </select>
                    <label className="inline-flex items-center gap-1 text-[9.5px] text-ink3">
                      <input
                        type="checkbox"
                        checked={parameter.required}
                        onChange={(event) =>
                          updateParameter(index, { required: event.target.checked })
                        }
                      />
                      必填
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          parameters: current.parameters.filter(
                            (_, position) => position !== index,
                          ),
                        }))
                      }
                      className="ml-auto text-ink3 hover:text-bad"
                      aria-label="删除参数"
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  </div>
                  <div className="mt-1.5 flex gap-1.5">
                    <Input
                      value={parameter.detail}
                      onChange={(event) =>
                        updateParameter(index, { detail: event.target.value })
                      }
                      placeholder="参数说明"
                      className="h-[28px] flex-1 text-[10.5px]"
                    />
                    <Input
                      value={parameter.defaultValue ?? ""}
                      onChange={(event) =>
                        updateParameter(index, {
                          defaultValue: event.target.value || null,
                        })
                      }
                      placeholder="默认值（可选）"
                      className="h-[28px] w-[160px] text-[10.5px]"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="mb-1.5 text-[11px] font-semibold text-ink">
            步骤
            <span className="ml-1.5 font-normal text-ink3">
              {draft.metaAction ? "元工具由 Host 执行" : "沿用配方，只读"}
            </span>
          </div>
          {draft.steps.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-line px-2.5 py-3 text-center text-[10px] text-ink3">
              没有步骤。
            </div>
          ) : (
            <pre className="max-h-[150px] selectable overflow-auto rounded-[8px] border border-line bg-well/50 px-2.5 py-2 font-mono text-[9px] leading-4 text-ink3">
              {JSON.stringify(draft.steps, null, 2)}
            </pre>
          )}
          <p className="mt-1 text-[9.5px] leading-4 text-ink3">
            这个页面编辑名称、描述、参数与启停；步骤来自插件清单或 tool.update 的完整定义。
            参数名变化不会自动改写步骤里的 {"{{参数}}"}，重命名时请同步检查步骤。
          </p>
        </div>
      </div>
    </Modal>
  );
}
