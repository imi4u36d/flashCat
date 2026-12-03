// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { Children, isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { api, errorMessage } from "../lib/api";
import { copyText } from "../lib/format";
import { useApp } from "../store";
import { CopyButton } from "./ui";

function CodeBlock({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  if (!isValidElement(child)) {
    return <pre>{children}</pre>;
  }
  const props = child.props as { className?: string; children?: ReactNode };
  const text = String(props.children ?? "").replace(/\n$/, "");
  const language = /language-([\w+#-]+)/.exec(props.className ?? "")?.[1];
  return (
    <div className="my-2.5 overflow-hidden rounded-[12px] border border-line bg-well/65 shadow-[var(--shadow-inset)]">
      <div className="flex h-9 items-center justify-between border-b border-line bg-surface/80 px-3">
        <span className="font-mono text-[11px] font-medium text-ink3">{language ?? "text"}</span>
        <CopyButton text={text} label="复制代码" size="iconXs" />
      </div>
      <pre className="max-h-[520px] overflow-auto bg-transparent p-3.5 text-[12.5px]">
        <code>{text}</code>
      </pre>
    </div>
  );
}

// 会话来回切换时同一段正文会被重新解析。React 元素是不可变描述，
// 按正文缓存渲染结果可以把切回旧会话的 Markdown 解析成本降到零。
const markdownCache = new Map<string, ReactNode>();
const MARKDOWN_CACHE_LIMIT = 80;

function renderMarkdown(text: string): ReactNode {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        a: ({ href, children }) => (
          <a
            href={href}
            onClick={(event) => {
              event.preventDefault();
              if (!href) return;
              if (href.startsWith("http://") || href.startsWith("https://")) {
                api
                  .openPath(href)
                  .catch((error) =>
                    useApp.getState().toast("error", errorMessage(error)),
                  );
              } else {
                void copyText(href).then((ok) => {
                  if (ok) useApp.getState().toast("success", "链接已复制");
                });
              }
            }}
          >
            {children}
          </a>
        ),
        table: ({ children }) => (
          <div className="my-2 overflow-x-auto rounded-[10px] border border-line">
            <table className="!my-0">{children}</table>
          </div>
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export const MarkdownView = memo(function MarkdownView({ text }: { text: string }) {
  let body = markdownCache.get(text);
  if (body === undefined) {
    body = renderMarkdown(text);
    markdownCache.set(text, body);
    if (markdownCache.size > MARKDOWN_CACHE_LIMIT) {
      const oldest = markdownCache.keys().next().value;
      if (oldest !== undefined) markdownCache.delete(oldest);
    }
  }
  return <div className="md">{body}</div>;
});
