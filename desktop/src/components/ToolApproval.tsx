// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useApp } from "../store";
import { Button, Modal, Pill } from "./ui";
import { Icon } from "./Icon";

export function ToolApprovalModal() {
  const pending = useApp((state) => state.pendingApproval);
  const resolve = useApp((state) => state.resolveApproval);
  if (!pending) return null;
  return (
    <Modal
      open
      onClose={() => void resolve(false)}
      title={pending.danger ? "确认高风险操作" : "确认工具操作"}
      width={620}
      footer={
        pending.danger ? (
          <>
            <Button variant="primary" onClick={() => void resolve(false)}>
              拒绝
            </Button>
            <Button variant="danger" onClick={() => void resolve(true)}>
              允许删除
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => void resolve(false)}>
              拒绝
            </Button>
            <Button variant="primary" onClick={() => void resolve(true)}>
              允许一次
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-start gap-3">
          <span
            className={
              pending.danger
                ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] text-bad"
                : "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_oklab,var(--warn)_14%,transparent)] text-warn"
            }
          >
            <Icon name="warning" size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-ink">{pending.title}</span>
              <Pill tone={pending.danger ? "bad" : "warn"}>{pending.tool}</Pill>
            </div>
            <div className="mt-1 selectable break-all text-[12px] leading-5 text-ink2">
              {pending.detail}
            </div>
          </div>
        </div>
        <div className="overflow-hidden rounded-[12px] border border-line bg-well/65">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2 text-[11px] text-ink3">
            <span className="font-medium text-ink2">执行影响</span>
            <span>关闭弹窗等同拒绝</span>
          </div>
          <pre className="selectable max-h-[300px] overflow-auto whitespace-pre-wrap px-3.5 py-2.5 font-mono text-[11.5px] leading-[1.65] text-ink2">
            {pending.preview}
          </pre>
        </div>
        <p className="text-[11.5px] leading-5 text-ink3">
          只对这一次调用生效。拒绝后操作不会生效，模型会收到拒绝结果并继续回答。
        </p>
      </div>
    </Modal>
  );
}
