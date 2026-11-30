// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import { api } from "../lib/api";
import { copyText, cx } from "../lib/format";
import { Icon, type IconName } from "./Icon";

type ButtonVariant = "primary" | "secondary" | "ghost" | "soft" | "danger";
type ButtonSize = "sm" | "md" | "icon" | "iconSm";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  loading?: boolean;
}

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "bg-accent-fill text-on-accent border border-transparent hover:brightness-[1.04] active:brightness-95 shadow-sm",
  secondary:
    "bg-surface text-ink border border-line hover:border-line-strong hover:bg-well",
  ghost: "bg-transparent text-ink2 border border-transparent hover:bg-well hover:text-ink",
  soft: "bg-accent-soft text-accent border border-transparent hover:brightness-[0.98]",
  danger:
    "bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] text-bad border border-[color-mix(in_oklab,var(--bad)_25%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)]",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[12px] rounded-[7px] gap-1.5",
  md: "h-[34px] px-3.5 text-[13px] rounded-[9px] gap-2",
  icon: "h-[34px] w-[34px] rounded-[9px] justify-center",
  iconSm: "h-7 w-7 rounded-[7px] justify-center",
};

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={cx(
        "inline-flex items-center font-medium transition-[background,border-color,color,filter] duration-150 outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent/25 disabled:opacity-45 disabled:pointer-events-none",
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <Spinner size={13} />
      ) : icon ? (
        <Icon name={icon} size={size === "sm" || size === "iconSm" ? 13 : 15} />
      ) : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  ...rest
}: Omit<ButtonProps, "children" | "icon"> & { icon: IconName; label: string }) {
  return (
    <Button size="iconSm" variant="ghost" icon={icon} title={label} aria-label={label} {...rest} />
  );
}

export function Card({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx(
        "rounded-[16px] border border-line bg-surface shadow-[var(--shadow-card)]",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function SectionHeader({
  title,
  detail,
  actions,
  className,
}: {
  title: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("mb-3 flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold tracking-[0.01em] text-ink">{title}</h2>
        {detail ? (
          <p className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}

type Tone = "neutral" | "accent" | "good" | "bad" | "warn" | "info";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-well text-ink2 border-line",
  accent: "bg-accent-soft text-accent border-accent-line",
  good:
    "bg-[color-mix(in_oklab,var(--good)_12%,transparent)] text-good border-[color-mix(in_oklab,var(--good)_24%,transparent)]",
  bad:
    "bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] text-bad border-[color-mix(in_oklab,var(--bad)_24%,transparent)]",
  warn:
    "bg-[color-mix(in_oklab,var(--warn)_12%,transparent)] text-warn border-[color-mix(in_oklab,var(--warn)_24%,transparent)]",
  info:
    "bg-[color-mix(in_oklab,var(--info)_10%,transparent)] text-info border-[color-mix(in_oklab,var(--info)_24%,transparent)]",
};

export function Pill({
  children,
  tone = "neutral",
  dot,
  className,
}: {
  children: ReactNode;
  tone?: Tone;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative h-[21px] w-[36px] shrink-0 rounded-full border transition-colors duration-150 outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-40",
        checked
          ? "border-transparent bg-accent-fill"
          : "border-line-strong bg-[color-mix(in_oklab,var(--ink3)_18%,transparent)]",
      )}
    >
      <span
        className={cx(
          "absolute top-[2px] h-[15px] w-[15px] rounded-full bg-white shadow-sm transition-[left] duration-150",
          checked ? "left-[18px]" : "left-[2px]",
        )}
      />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = "md",
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; icon?: IconName }>;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div
      className={cx(
        "inline-flex items-center gap-0.5 rounded-[9px] border border-line bg-well p-0.5",
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-[7px] font-medium transition-colors",
            size === "sm" ? "h-[24px] px-2 text-[11.5px]" : "h-[28px] px-2.5 text-[12px]",
            value === option.value
              ? "bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
              : "text-ink3 hover:text-ink2",
          )}
        >
          {option.icon ? <Icon name={option.icon} size={12} /> : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cx(
        "h-[34px] w-full rounded-[9px] border border-line bg-canvas px-3 text-[13px] text-ink",
        "placeholder:text-ink3 focus:border-accent-line focus:outline-none focus:ring-2 focus:ring-accent/15",
        className,
      )}
      {...rest}
    />
  );
});

export { cx } from "../lib/format";

export function Textarea({
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cx(
        "w-full resize-none rounded-[10px] border border-line bg-canvas px-3 py-2.5 text-[13px] leading-5 text-ink",
        "placeholder:text-ink3 focus:border-accent-line focus:outline-none focus:ring-2 focus:ring-accent/15",
        className,
      )}
      {...rest}
    />
  );
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-[12px] font-medium text-ink2">{label}</span>
        {hint ? <span className="text-[10.5px] text-ink3">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function Row({
  title,
  detail,
  children,
  className,
}: {
  title: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex items-center justify-between gap-6 border-b border-line py-3 last:border-b-0",
        className,
      )}
    >
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-ink">{title}</div>
        {detail ? (
          <div className="mt-0.5 text-[11.5px] leading-4 text-ink3">{detail}</div>
        ) : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        className="absolute inset-0 bg-black/25 backdrop-blur-[2px] animate-fade-in dark:bg-black/45"
        onClick={onClose}
      />
      <div
        className="relative flex max-h-[82vh] w-full flex-col overflow-hidden rounded-[18px] border border-line bg-surface shadow-2xl animate-fade-up"
        style={{ maxWidth: width }}
        role="dialog"
        aria-modal="true"
      >
        {title ? (
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
            <div className="text-[13.5px] font-semibold text-ink">{title}</div>
            <IconButton icon="close" label="关闭" onClick={onClose} />
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  width = 460,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/20 backdrop-blur-[1px] animate-fade-in dark:bg-black/40"
        onClick={onClose}
      />
      <div
        className="relative flex h-full flex-col border-l border-line bg-surface shadow-2xl animate-fade-in"
        style={{ width }}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <div className="text-[13.5px] font-semibold text-ink">{title}</div>
          <IconButton icon="close" label="关闭" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      className="working-orbit inline-block shrink-0 rounded-full border-[1.6px] border-current border-r-transparent"
      style={{ width: size, height: size }}
    />
  );
}

export function CopyButton({
  text,
  label = "复制",
  size = "iconSm",
  className,
}: {
  text: string;
  label?: string;
  size?: "sm" | "iconSm" | "md" | "icon";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size={size}
      icon={copied ? "check" : "copy"}
      title={label}
      aria-label={label}
      className={classNamesCopied(copied, className)}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        }
      }}
    >
      {size === "sm" || size === "md" ? (copied ? "已复制" : label) : null}
    </Button>
  );
}

function classNamesCopied(copied: boolean, className?: string) {
  return cx(copied && "text-good hover:text-good", className);
}

export function Metric({
  label,
  value,
  unit,
  detail,
  accent,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  detail?: ReactNode;
  accent?: string;
}) {
  return (
    <div className="min-w-0 px-4 py-3.5">
      <div className="flex items-center gap-1.5 text-[10.5px] font-medium tracking-[0.06em] text-ink3 uppercase">
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span
          className="font-mono text-[23px] leading-none font-medium tracking-[-0.03em] text-ink"
          style={accent ? { color: accent } : undefined}
        >
          {value}
        </span>
        {unit ? <span className="text-[11px] text-ink3">{unit}</span> : null}
      </div>
      {detail ? <div className="mt-1.5 text-[11px] text-ink3">{detail}</div> : null}
    </div>
  );
}

import splashLogo from "../assets/engine-splash.png";
import omlxLogo from "../assets/engine-omlx.png";
import mtplxLogo from "../assets/engine-mtplx.png";
import mlxserveLogo from "../assets/engine-mlxserve.png";

const engineLogos: Record<string, string> = {
  splash: splashLogo,
  omlx: omlxLogo,
  mtplx: mtplxLogo,
  "mlx-serve": mlxserveLogo,
};

const engineAccents: Record<string, string> = {
  splash: "#D26A20",
  omlx: "#177F86",
  mtplx: "#5B57C9",
  "mlx-serve": "#0A84FF",
};

export function engineColor(id: string, provided?: string | null): string {
  return provided || engineAccents[id] || "#8E8E93";
}

export function EngineMark({
  engine,
  accent,
  size = 32,
  className,
}: {
  engine: string;
  accent?: string | null;
  size?: number;
  className?: string;
}) {
  const color = engineColor(engine, accent);
  if (engineLogos[engine]) {
    return (
      <img
        src={engineLogos[engine]}
        alt={engine}
        title={engine}
        draggable={false}
        className={cx("shrink-0 select-none object-contain", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const letter = engine === "mlx-serve" ? "M" : engine.slice(0, 1).toUpperCase();
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-[9px] font-semibold text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: `linear-gradient(145deg, ${color}, color-mix(in oklab, ${color} 72%, black))`,
      }}
      title={engine}
    >
      {letter}
    </span>
  );
}

export function ModelMark({ size = 30 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-[8px] bg-[color-mix(in_oklab,#3B82F6_12%,var(--surface))] text-[#3B82F6]"
      style={{ width: size, height: size }}
    >
      <Icon name="models" size={size * 0.52} />
    </span>
  );
}

export function Progress({
  value,
  tone = "accent",
  className,
}: {
  value: number;
  tone?: "accent" | "good";
  className?: string;
}) {
  return (
    <div className={cx("h-1.5 w-full overflow-hidden rounded-full bg-well", className)}>
      <div
        className={cx(
          "h-full rounded-full transition-[width] duration-200",
          tone === "good" ? "bg-good" : "bg-accent-fill",
        )}
        style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }}
      />
    </div>
  );
}

export function Empty({
  icon = "spark",
  title,
  detail,
  action,
  className,
}: {
  icon?: IconName;
  title: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col items-center justify-center px-6 py-16 text-center", className)}>
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[13px] border border-line bg-well text-ink3">
        <Icon name={icon} size={19} />
      </div>
      <div className="text-[13.5px] font-semibold text-ink">{title}</div>
      {detail ? <div className="mt-1 max-w-[360px] text-[12px] leading-5 text-ink3">{detail}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-[19px] items-center rounded-[5px] bg-well px-1.5 font-mono text-[10.5px] text-ink2",
        className,
      )}
    >
      {children}
    </span>
  );
}

const imageCache = new Map<string, string>();

export function LocalImage({
  path,
  alt,
  className,
}: {
  path: string;
  alt?: string;
  className?: string;
}) {
  const [source, setSource] = useState<string | null>(() => imageCache.get(path) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (source) return;
    let cancelled = false;
    api
      .imageDataUrl(path)
      .then((data) => {
        imageCache.set(path, data);
        if (!cancelled) setSource(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [path, source]);
  if (failed) {
    return (
      <div
        className={cx(
          "flex items-center justify-center bg-well text-ink3",
          className ?? "h-24 w-24 rounded-lg",
        )}
      >
        <Icon name="image" size={18} />
      </div>
    );
  }
  if (!source) {
    return (
      <div
        className={cx(
          "animate-pulse bg-well",
          className ?? "h-24 w-24 rounded-lg",
        )}
      />
    );
  }
  return <img src={source} alt={alt ?? "附件"} className={className} draggable={false} />;
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center gap-2 text-[12px] text-ink2">
      <span
        className={cx(
          "flex h-[16px] w-[16px] items-center justify-center rounded-[4px] border transition-colors",
          checked
            ? "border-transparent bg-accent-fill text-on-accent"
            : "border-line-strong bg-canvas text-transparent",
        )}
      >
        {checked ? <Icon name="check" size={11} strokeWidth={2.4} /> : null}
      </span>
      <input
        id={id}
        type="checkbox"
        className="hidden"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

export function useClickOutside<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);
  return ref;
}
