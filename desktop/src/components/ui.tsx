// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

import { api } from "../lib/api";
import { copyText, cx } from "../lib/format";
import { Icon, type IconName } from "./Icon";

function isReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.classList.contains("reduce-motion") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function usePresence(open: boolean, exitMs = 180) {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<"open" | "closing">(open ? "open" : "closing");

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState("open");
      return;
    }
    if (!mounted) return;
    if (isReducedMotion()) {
      setMounted(false);
      return;
    }
    setState("closing");
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return { mounted, state };
}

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
    "bg-accent-fill text-on-accent border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_1px_2px_rgba(0,0,0,0.1)] hover:brightness-[1.04] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.34),0_4px_14px_-4px_var(--accent-glow)] active:brightness-95",
  secondary:
    "bg-surface text-ink border border-line shadow-[var(--rim-light)] hover:border-line-strong hover:bg-well",
  ghost: "bg-transparent text-ink2 border border-transparent hover:bg-well hover:text-ink",
  soft: "bg-accent-soft text-accent border border-transparent hover:brightness-[0.98]",
  danger:
    "bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] text-bad border border-[color-mix(in_oklab,var(--bad)_25%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)]",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[12.5px] rounded-[8px] gap-1.5",
  md: "h-[34px] px-3.5 text-[13px] rounded-[10px] gap-2",
  icon: "h-[34px] w-[34px] rounded-[10px] justify-center",
  iconSm: "h-7 w-7 rounded-[8px] justify-center",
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
        "inline-flex items-center font-medium transition-[background,border-color,color,filter,transform,box-shadow] duration-150 ease-[var(--ease-spring)] outline-none active:scale-[0.97]",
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
  interactive = false,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cx(
        "rounded-[16px] border border-line bg-surface surface-card",
        interactive && "interactive-card",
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
        <h2 className="text-[13.5px] font-semibold text-ink">{title}</h2>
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
        "group relative h-[21px] w-[36px] shrink-0 rounded-full border transition-[background-color,border-color,box-shadow] duration-200 ease-[var(--ease-spring)] outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-40",
        checked
          ? "border-transparent bg-accent-fill shadow-[0_0_0_2px_var(--accent-soft)]"
          : "border-line-strong bg-[color-mix(in_oklab,var(--ink3)_18%,transparent)]",
      )}
    >
      <span
        className={cx(
          "absolute left-[2px] top-[2px] h-[15px] w-[15px] rounded-full bg-white shadow-sm transition-transform duration-[240ms] ease-[var(--ease-spring-snappy)] group-active:scale-x-110",
          checked ? "translate-x-[15px] origin-right" : "translate-x-0 origin-left",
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
  variant = "surface",
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; icon?: IconName }>;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
  variant?: "surface" | "accent";
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const update = () => {
      const activeEl = itemRefs.current[value];
      if (!activeEl) return;
      setIndicator((prev) => ({
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
        ready: prev.ready || prev.width > 0,
      }));
    };
    update();
    // Enable spring transition after the first non-zero paint so it doesn't slide from 0px on mount.
    const raf = requestAnimationFrame(() => {
      const activeEl = itemRefs.current[value];
      if (activeEl) {
        setIndicator({
          left: activeEl.offsetLeft,
          width: activeEl.offsetWidth,
          ready: true,
        });
      }
    });
    const node = containerRef.current;
    if (!node) return () => cancelAnimationFrame(raf);
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [value, options.length, size]);

  return (
    <div
      ref={containerRef}
      className={cx(
        "relative inline-flex items-center gap-0.5 rounded-[9px] border border-line bg-well p-0.5",
        className,
      )}
    >
      {indicator.width > 0 ? (
        <span
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-[7px]",
            indicator.ready &&
              "transition-[transform,width,opacity] duration-[250ms] ease-[var(--ease-spring)]",
            variant === "accent"
              ? "bg-accent-fill shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_2px_8px_-2px_var(--accent-glow)]"
              : "bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.08)]",
          )}
          style={{
            width: indicator.width,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      ) : null}
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              itemRefs.current[option.value] = el;
            }}
            type="button"
            onClick={() => onChange(option.value)}
            className={cx(
              "relative z-10 inline-flex items-center gap-1.5 rounded-[7px] font-medium transition-colors duration-150 tactile",
              size === "sm" ? "h-[24px] px-2 text-[11.5px]" : "h-[28px] px-2.5 text-[12px]",
              active
                ? variant === "accent"
                  ? "text-on-accent"
                  : "text-ink"
                : "text-ink3 hover:text-ink2",
            )}
          >
            {option.icon ? <Icon name={option.icon} size={12} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Collapsible({
  open,
  children,
  className,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "grid transition-[grid-template-rows,opacity] duration-[240ms] ease-[var(--ease-spring)]",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        className,
      )}
      aria-hidden={!open || undefined}
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export const Popover = forwardRef<
  HTMLDivElement,
  {
    open: boolean;
    direction?: "down" | "up";
    className?: string;
    children: ReactNode;
  }
>(function Popover({ open, direction = "down", className, children }, ref) {
  const { mounted, state } = usePresence(open, 140);
  if (!mounted) return null;
  const enterAnim = direction === "up" ? "animate-popover-up-in" : "animate-popover-in";
  return (
    <div
      ref={ref}
      className={cx(
        "glass-panel overflow-hidden rounded-[11px]",
        state === "closing" ? "animate-popover-out pointer-events-none" : enterAnim,
        className,
      )}
    >
      {children}
    </div>
  );
});

export function PulseDot({
  color = "var(--good)",
  size = 6,
  active = true,
  className,
}: {
  color?: string;
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      {active ? (
        <span
          className="animate-pulse-ring absolute inset-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span
        className="relative rounded-full"
        style={{ width: size, height: size, backgroundColor: color }}
      />
    </span>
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
        "h-[34px] w-full rounded-[9px] border border-line bg-canvas px-3 text-[13px] text-ink transition-[border-color,box-shadow,background-color] duration-150",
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
        "w-full resize-none rounded-[10px] border border-line bg-canvas px-3 py-2.5 text-[13px] leading-5 text-ink transition-[border-color,box-shadow,background-color] duration-150",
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
  const { mounted, state } = usePresence(open, 190);
  if (!mounted) return null;
  const closing = state === "closing";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        className={cx(
          "absolute inset-0 bg-black/28 backdrop-blur-[6px] dark:bg-black/52",
          closing ? "animate-backdrop-out" : "animate-backdrop-in",
        )}
        onClick={closing ? undefined : onClose}
      />
      <div
        className={cx(
          "relative flex max-h-[82vh] w-full flex-col overflow-hidden rounded-[18px] border border-line bg-surface shadow-[var(--rim-light),var(--shadow-float)]",
          closing ? "animate-modal-out pointer-events-none" : "animate-modal-in",
        )}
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
  const { mounted, state } = usePresence(open, 210);
  if (!mounted) return null;
  const closing = state === "closing";
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className={cx(
          "absolute inset-0 bg-black/22 backdrop-blur-[4px] dark:bg-black/45",
          closing ? "animate-backdrop-out" : "animate-backdrop-in",
        )}
        onClick={closing ? undefined : onClose}
      />
      <div
        className={cx(
          "relative flex h-full flex-col border-l border-line bg-surface shadow-[var(--rim-light),var(--shadow-float)]",
          closing ? "animate-drawer-out pointer-events-none" : "animate-drawer-in",
        )}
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
      {copied ? (
        <span key="check" className="inline-flex animate-pop-in">
          <Icon name="check" size={size === "sm" || size === "iconSm" ? 13 : 15} />
        </span>
      ) : (
        <Icon name="copy" size={size === "sm" || size === "iconSm" ? 13 : 15} />
      )}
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
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  className?: string;
}) {
  const dim = value === "—" || value === null || value === undefined;
  return (
    <div className={cx("flex h-full min-w-0 flex-col items-start", className)}>
      <div className="w-full truncate text-[12px] font-medium text-ink3">{label}</div>
      <div className="mt-auto flex max-w-full items-baseline gap-1">
        <span
          className={cx(
            "num truncate text-[28px] leading-none font-bold tracking-[-0.5px]",
            dim ? "text-ink3/60" : "text-ink",
          )}
        >
          {value}
        </span>
        {unit ? (
          <span className="shrink-0 text-[11.5px] font-medium text-ink3">{unit}</span>
        ) : null}
      </div>
    </div>
  );
}

import appIcon from "../assets/app-icon.png";
import splashLogo from "../assets/engine-splash.png";
import omlxLogo from "../assets/engine-omlx.png";
import mtplxLogo from "../assets/engine-mtplx.png";
import mlxserveLogo from "../assets/engine-mlxserve.png";

export function AppMark({
  size = 44,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx("inline-flex shrink-0 select-none items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <img
        src={appIcon}
        alt="flashCat"
        draggable={false}
        className="h-full w-full scale-[1.2] object-contain"
      />
    </span>
  );
}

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

export function Progress({
  value,
  tone = "accent",
  animated,
  className,
}: {
  value: number;
  tone?: "accent" | "good";
  animated?: boolean;
  className?: string;
}) {
  const pct = Math.min(100, Math.max(0, value * 100));
  const sheen = animated ?? (value > 0 && value < 1);
  return (
    <div className={cx("h-1.5 w-full overflow-hidden rounded-full bg-well", className)}>
      <div
        className={cx(
          "relative h-full overflow-hidden rounded-full transition-[width] duration-300 ease-[var(--ease-spring)]",
          tone === "good" ? "bg-good" : "bg-accent-fill",
        )}
        style={{ width: `${pct}%` }}
      >
        {sheen ? (
          <span
            aria-hidden="true"
            className="animate-progress-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
          />
        ) : null}
      </div>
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

// 只有 asset 协议范围外的附件才需要 data URL；缓存这份兜底，别缓存正常加载的图。
const imageCache = new Map<string, string>();

// 图片优先走 asset 协议：WebKit 直接读盘、自己解码和缓存，不经过 IPC。
// 之前每张图都在主线程读文件 + base64（画廊 55 张 ≈ 130 MB 字符串），
// 切页时整段同步 IPC 把主线程堵死。协议拒绝（用户从支持目录外选的附件）
// 或文件读取失败时才回落到异步的 data URL 命令。
export function LocalImage({
  path,
  alt,
  className,
}: {
  path: string;
  alt?: string;
  className?: string;
}) {
  const [fallback, setFallback] = useState<{ path: string; url: string } | null>(() => {
    const cached = imageCache.get(path);
    return cached ? { path, url: cached } : null;
  });
  const [assetFailed, setAssetFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const cached = fallback?.path === path ? fallback.url : null;

  useEffect(() => {
    setFallback((current) => {
      if (current?.path === path) return current;
      const data = imageCache.get(path);
      return data ? { path, url: data } : null;
    });
    setAssetFailed(false);
    setFailed(false);
  }, [path]);

  // asset 协议拒绝（scope 外的用户附件）时才发一次 IPC，别在 onError 里重复发。
  useEffect(() => {
    if (!assetFailed) return;
    let cancelled = false;
    api
      .imageDataUrl(path)
      .then((data) => {
        if (cancelled) return;
        imageCache.set(path, data);
        setFallback({ path, url: data });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [assetFailed, path]);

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
  if (assetFailed && !cached) {
    return (
      <div
        className={cx(
          "animate-pulse bg-well",
          className ?? "h-24 w-24 rounded-lg",
        )}
      />
    );
  }
  return (
    <img
      src={cached ?? convertFileSrc(path)}
      alt={alt ?? "附件"}
      className={className}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        if (cached) setFailed(true);
        else setAssetFailed(true);
      }}
    />
  );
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
          "flex h-[16px] w-[16px] items-center justify-center rounded-[4px] border transition-[background-color,border-color,transform] duration-150 tactile",
          checked
            ? "border-transparent bg-accent-fill text-on-accent"
            : "border-line-strong bg-canvas text-transparent",
        )}
      >
        {checked ? (
          <span key="check" className="inline-flex animate-pop-in">
            <Icon name="check" size={11} strokeWidth={2.4} />
          </span>
        ) : null}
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
