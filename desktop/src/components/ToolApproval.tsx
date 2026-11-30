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
      <div className="space-y-3">
        <div className="flex items-start gap-2.5">
          <span
            className={
              pending.danger
                ? "mt-0.5 text-bad"
                : "mt-0.5 text-warn"
            }
          >
            <Icon name="warning" size={16} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13px] font-semibold text-ink">{pending.title}</span>
              <Pill tone={pending.danger ? "bad" : "warn"}>{pending.tool}</Pill>
            </div>
            <div className="mt-0.5 selectable break-all text-[11.5px] text-ink2">
              {pending.detail}
            </div>
          </div>
        </div>
        <div className="rounded-[10px] border border-line bg-well px-3 py-2">
          <div className="mb-1 flex items-center justify-between text-[9.5px] text-ink3">
            <span>执行影响</span>
            <span>关闭弹窗等同拒绝</span>
          </div>
          <pre className="selectable max-h-[300px] overflow-auto whitespace-pre-wrap font-mono text-[10.5px] leading-[1.65] text-ink2">
            {pending.preview}
          </pre>
        </div>
        <p className="text-[10.5px] leading-4 text-ink3">
          只对这一次调用生效。拒绝后工具不会改动任何文件，模型会收到拒绝结果并继续回答。
        </p>
      </div>
    </Modal>
  );
}
