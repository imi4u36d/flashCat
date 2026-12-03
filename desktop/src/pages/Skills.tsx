// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";

import { Icon } from "../components/Icon";
import { MarkdownView } from "../components/Markdown";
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
  Switch,
  Tag,
  Textarea,
  cx,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { bytes } from "../lib/format";
import type { SkillDetail, SkillView } from "../lib/types";
import { useApp } from "../store";

const scopeLabels: Record<string, string> = {
  user: "用户技能",
  project: "项目技能",
  claude: "Claude 兼容",
};

export function SkillsPanel() {
  const skills = useApp((state) => state.snapshot?.skills) ?? [];
  const workspaces = useApp((state) => state.snapshot?.workspaces) ?? [];
  const supportDir = useApp((state) => state.snapshot?.supportDir);
  const setPage = useApp((state) => state.setPage);
  const setDraft = useApp((state) => state.setComposerDraft);
  const toast = useApp((state) => state.toast);

  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [removeTarget, setRemoveTarget] = useState<SkillView | null>(null);

  useEffect(() => {
    api.removedSkills().then(setRemoved).catch(() => undefined);
  }, [skills.length]);

  const apply = (rows: SkillView[]) => {
    const current = useApp.getState().snapshot;
    if (current) useApp.setState({ snapshot: { ...current, skills: rows } });
  };

  const workspaceName = (id: string | null) =>
    id
      ? workspaces.find((workspace) => workspace.path === id)?.name ??
        id.split("/").filter(Boolean).pop() ??
        id
      : null;

  const openDetail = async (skill: SkillView) => {
    setBusy(`${skill.scope}:${skill.id}:${skill.workspaceId ?? ""}`);
    try {
      setDetail(await api.skillDetail(skill.scope, skill.id, skill.workspaceId));
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (skill: SkillView, enabled: boolean) => {
    setBusy(`${skill.scope}:${skill.id}:${skill.workspaceId ?? ""}`);
    try {
      apply(await api.toggleSkill({
        scope: skill.scope,
        id: skill.id,
        workspaceId: skill.workspaceId,
        enabled,
      }));
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const rescan = async () => {
    try {
      apply(await api.rescanSkills());
      setRemoved(await api.removedSkills());
      toast("success", "技能已重新扫描");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const create = async () => {
    try {
      await api.createSkill(name, description);
      apply(await api.skills());
      setCreateOpen(false);
      setName("");
      setDescription("");
      toast("success", "技能已创建，可以直接编辑 SKILL.md");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const importSkill = async () => {
    try {
      const created = await api.importSkill();
      if (!created) return;
      apply(await api.skills());
      toast("success", `已导入 ${created.name}`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    try {
      apply(
        await api.removeSkill(
          removeTarget.scope,
          removeTarget.id,
          removeTarget.workspaceId,
        ),
      );
      setRemoved(await api.removedSkills());
      setRemoveTarget(null);
      setDetail(null);
      toast("success", "技能目录已移到可恢复区");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const restore = async (id: string) => {
    try {
      apply(await api.restoreSkill(id));
      setRemoved(await api.removedSkills());
      toast("success", `已恢复 ${id}`);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const useSkill = (skill: SkillView) => {
    const app = useApp.getState();
    const active = app.snapshot?.chat.threads.find(
      (thread) => thread.id === app.snapshot?.chat.activeThreadId,
    );
    // A project skill only resolves inside its own workspace; open a fresh
    // draft there instead of sending into a thread that cannot see it.
    if (skill.workspaceId && active?.workspaceId !== skill.workspaceId) {
      app.setActiveWorkspaceId(skill.workspaceId);
      void app.startNewChat(skill.workspaceId);
    }
    setDraft(`/${skill.id} `);
    setDetail(null);
    setPage("chat");
    window.setTimeout(
      () => window.dispatchEvent(new Event("flashcat:focus-composer")),
      90,
    );
  };

  const global = skills.filter((skill) => !skill.workspaceId);
  const project = skills.filter((skill) => Boolean(skill.workspaceId));
  const enabled = skills.filter((skill) => skill.enabled).length;

  return (
    <div>
      <Card
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[18px] p-5"
        style={{
          backgroundImage:
            "radial-gradient(360px circle at 0% 0%, var(--accent-soft), transparent 70%), var(--surface-grad)",
        }}
      >
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">技能</h2>
          <p className="mt-0.5 text-[12px] text-ink2">
            {skills.length} 个技能 · {enabled} 个启用 · 扫描只读 SKILL.md，不执行技能里的代码
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            icon="folder"
            onClick={() => {
              const path = supportDir ? `${supportDir}/skills` : "";
              if (path) void api.revealPath(path).catch(() => api.openPath(supportDir ?? ""));
            }}
          >
            打开技能目录
          </Button>
          <Button size="sm" variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
            新建技能
          </Button>
          <Button size="sm" variant="secondary" icon="download" onClick={() => void importSkill()}>
            从文件夹安装
          </Button>
          <Button size="sm" variant="secondary" icon="refresh" onClick={() => void rescan()}>
            重新扫描
          </Button>
        </div>
      </Card>

      {skills.length === 0 ? (
        <Card>
          <Empty
            icon="book"
            title="还没有技能"
            detail="把包含 SKILL.md 的目录放进支持目录的 skills 下，或点「新建技能」。项目技能还可以放在工作目录的 .flashcat/skills 或 .claude/skills 里。"
            action={
              <div className="flex items-center gap-2">
                <Button variant="secondary" icon="plus" onClick={() => setCreateOpen(true)}>
                  新建技能
                </Button>
                <Button variant="ghost" icon="download" onClick={() => void importSkill()}>
                  从文件夹安装
                </Button>
              </div>
            }
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {global.length ? (
            <section>
              <SectionHeader
                title="全局技能"
                detail="对所有对话生效；~/.claude/skills 里的技能也会列在这里"
              />
              <SkillGrid
                skills={global}
                busy={busy}
                workspaceName={workspaceName}
                onOpen={(skill) => void openDetail(skill)}
                onToggle={(skill, enabled) => void toggle(skill, enabled)}
              />
            </section>
          ) : null}
          {project.length ? (
            <section>
              <SectionHeader
                title="项目技能"
                detail="只在这个工作目录的对话里生效，优先于同名全局技能"
              />
              <SkillGrid
                skills={project}
                busy={busy}
                workspaceName={workspaceName}
                onOpen={(skill) => void openDetail(skill)}
                onToggle={(skill, enabled) => void toggle(skill, enabled)}
              />
            </section>
          ) : null}
        </div>
      )}

      {removed.length ? (
        <div className="mt-5">
          <SectionHeader
            title="可恢复"
            detail="被移除的用户技能目录仍在 plugin-data/removed-skills 下"
          />
          <div className="space-y-1.5">
            {removed.map((id) => (
              <Card key={id} className="flex items-center gap-3 px-3.5 py-2">
                <Icon name="book" size={13} className="text-ink3" />
                <span className="flex-1 truncate font-mono text-[11px] text-ink2">{id}</span>
                <Button size="sm" variant="secondary" icon="restore" onClick={() => void restore(id)}>
                  恢复
                </Button>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      <div className="tactile-trough mt-5 rounded-[14px] px-4 py-3.5 text-[11.5px] leading-5 text-ink2">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink">
          <Icon name="book" size={13} className="text-accent" />
          技能格式
        </div>
        <p>
          一个技能是一个目录，入口是 <span className="font-mono text-ink2">SKILL.md</span>。
          顶部的 YAML 只读取 name 与 description；正文在需要时才加载，不会预先塞进提示。
          用户消息以 <span className="font-mono text-ink2">/技能 id</span> 开头时，正文直接注入这一轮；
          模型也可以在对话里调用 <span className="font-mono text-ink2">skill.read</span> 按需读取，
          并用 path 参数读取技能目录里的参考文件（包括 `.skills/` 下的子技能）。扫描不会执行技能里的脚本。
        </p>
        <pre className="mt-2 overflow-x-auto rounded-[7px] bg-canvas px-2.5 py-2 font-mono text-[10px] leading-[1.6] text-ink2">{`---
name: code-review
description: 审查 diff，列出问题与修改建议
---

# Code Review
判断标准与步骤写在这里。`}</pre>
      </div>

      <Drawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.skill.name ?? "技能"}
        width={560}
        footer={
          detail ? (
            <>
              {detail.skill.removable ? (
                <Button
                  variant="danger"
                  onClick={() => setRemoveTarget(detail.skill)}
                >
                  移除技能
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setDetail(null)}>
                关闭
              </Button>
              <Button icon="spark" onClick={() => useSkill(detail.skill)}>
                在对话中使用
              </Button>
            </>
          ) : null
        }
      >
        {detail ? <SkillDetailBody detail={detail} workspaceName={workspaceName} /> : null}
      </Drawer>

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="移除技能"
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
          目录会移动到可恢复区，技能从列表和对话里消失；会话历史不受影响。可以稍后在技能页恢复。
        </p>
        <div className="mt-2 selectable break-all rounded-lg bg-well px-2.5 py-2 font-mono text-[10px] text-ink3">
          {removeTarget?.path}
        </div>
      </Modal>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建技能"
        width={460}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button icon="plus" disabled={!name.trim()} onClick={() => void create()}>
              创建
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="技能名" hint="会用作 /命令">
            <Input
              value={name}
              autoFocus
              placeholder="例如 code-review"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && name.trim()) {
                  event.preventDefault();
                  void create();
                }
              }}
            />
          </Field>
          <Field label="一句话描述" hint="模型据此判断何时加载">
            <Textarea
              value={description}
              rows={3}
              placeholder="例如：审查 diff，列出问题与修改建议。"
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <p className="text-[10.5px] leading-5 text-ink3">
            创建后会在 <span className="font-mono">skills/</span> 下生成目录与
            SKILL.md 模板，再按需要补充步骤和参考文件。
          </p>
        </div>
      </Modal>
    </div>
  );
}

function SkillGrid({
  skills,
  busy,
  workspaceName,
  onOpen,
  onToggle,
}: {
  skills: SkillView[];
  busy: string | null;
  workspaceName: (id: string | null) => string | null;
  onOpen: (skill: SkillView) => void;
  onToggle: (skill: SkillView, enabled: boolean) => void;
}) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {skills.map((skill) => {
        const key = `${skill.scope}:${skill.id}:${skill.workspaceId ?? ""}`;
        return (
          <Card
            key={key}
            interactive
            className={cx("flex flex-col rounded-[16px] p-4.5", !skill.enabled && "opacity-70")}
            style={
              skill.enabled
                ? {
                    backgroundImage:
                      "radial-gradient(220px circle at 0% 0%, color-mix(in oklab, var(--accent-fill) 8%, transparent), transparent 72%), var(--surface-grad)",
                  }
                : undefined
            }
          >
            <div className="flex items-start gap-3">
              <span
                className={cx(
                  "icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px]",
                  skill.enabled ? "text-accent" : "text-ink3",
                )}
              >
                <Icon name="book" size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="truncate text-[14px] font-semibold text-ink">{skill.name}</h3>
                  <span className="font-mono text-[10.5px] text-ink3">/{skill.id}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-ink3">
                  {skill.description}
                </p>
              </div>
              <Switch
                checked={skill.enabled}
                onChange={(enabled) => onToggle(skill, enabled)}
                disabled={busy === key}
                label={`${skill.name} 启用`}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Tag>{scopeLabels[skill.scope] ?? skill.scope}</Tag>
              {skill.workspaceId ? <Tag>{workspaceName(skill.workspaceId)}</Tag> : null}
              <Tag>{bytes(skill.bytes)}</Tag>
              {!skill.removable ? <Tag>只读</Tag> : null}
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
              <span className="truncate font-mono text-[10.5px] text-ink3">{skill.path}</span>
              <button
                type="button"
                onClick={() => onOpen(skill)}
                className="group inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-accent hover:underline tactile"
              >
                详情
                <Icon
                  name="chevronRight"
                  size={11}
                  className="transition-transform duration-150 group-hover:translate-x-0.5"
                />
              </button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function SkillDetailBody({
  detail,
  workspaceName,
}: {
  detail: SkillDetail;
  workspaceName: (id: string | null) => string | null;
}) {
  const { skill, body, resources } = detail;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[13px] bg-accent-soft text-accent">
          <Icon name="book" size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-ink">{skill.name}</div>
          <div className="mt-0.5 selectable break-all font-mono text-[9.5px] text-ink3">
            /{skill.id} · {scopeLabels[skill.scope] ?? skill.scope}
          </div>
          <p className="mt-1.5 text-[12px] leading-5 text-ink2">{skill.description}</p>
        </div>
        <Pill tone={skill.enabled ? "info" : "neutral"}>
          {skill.enabled ? "已启用" : "已停用"}
        </Pill>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {skill.workspaceId ? <Tag>{workspaceName(skill.workspaceId)}</Tag> : null}
        <Tag>{bytes(skill.bytes)}</Tag>
        {!skill.removable ? <Tag>只读</Tag> : null}
      </div>

      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1 selectable truncate rounded-[7px] bg-well px-2.5 py-1.5 font-mono text-[10px] text-ink3">
          {skill.path}
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon="external"
          onClick={() => void api.revealPath(skill.path).catch(() => undefined)}
        >
          在 Finder 中显示
        </Button>
      </div>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[12px] font-medium text-ink2">SKILL.md</span>
          <span className="text-[10px] text-ink3">完整正文按需加载</span>
        </div>
        <div className="rounded-[10px] border border-line bg-well/35 px-3.5 py-2.5">
          <MarkdownView text={body || "（空文件）"} />
        </div>
      </div>

      {resources.length ? (
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-ink2">技能文件</div>
          <div className="space-y-1">
            {resources.map((resource) => (
              <div
                key={resource.path}
                className="flex items-center gap-2 rounded-[7px] bg-well/45 px-2.5 py-1.5"
              >
                <Icon
                  name={resource.isDirectory ? "folder" : "book"}
                  size={12}
                  className="text-ink3"
                />
                <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-ink2">
                  {resource.name}
                  {resource.isDirectory ? "/" : ""}
                </span>
                {!resource.isDirectory ? (
                  <span className="text-[9.5px] text-ink3">{bytes(resource.size)}</span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
