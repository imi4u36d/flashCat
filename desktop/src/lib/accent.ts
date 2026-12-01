// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

/// The native app's accent presets and the derivation it uses for non-orange
/// seeds. Keeping the same seed set and contrast targets is what makes the
/// rewrite read as the same application instead of a lookalike.

interface RGB {
  r: number;
  g: number;
  b: number;
}

const seeds: Record<string, number> = {
  peach: 0xfdba74,
  rose: 0xe11d48,
  teal: 0x0d9488,
  indigo: 0x4f46e5,
  violet: 0x7c3aed,
};

const orange = {
  light: {
    accent: "#c23608",
    fill: "#ff862f",
    soft: "rgba(255, 134, 47, 0.12)",
    line: "rgba(194, 54, 8, 0.28)",
    glow: "rgba(255, 134, 47, 0.26)",
    on: "#2a1a12",
  },
  dark: {
    accent: "#ffb067",
    fill: "#ff8a3d",
    soft: "rgba(255, 176, 103, 0.20)",
    line: "rgba(255, 176, 103, 0.34)",
    glow: "rgba(255, 138, 61, 0.32)",
    on: "#1b130e",
  },
};

function hexToRgb(hex: number): RGB {
  return {
    r: ((hex >> 16) & 0xff) / 255,
    g: ((hex >> 8) & 0xff) / 255,
    b: (hex & 0xff) / 255,
  };
}

function rgbToHex(rgb: RGB): number {
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255);
  return (channel(rgb.r) << 16) | (channel(rgb.g) << 8) | channel(rgb.b);
}

function linear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb: RGB): number {
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
}

function contrast(left: RGB, right: RGB): number {
  const a = luminance(left);
  const b = luminance(right);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsb(rgb: RGB): { h: number; s: number; b: number } {
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === rgb.r) hue = ((rgb.g - rgb.b) / delta) % 6;
    else if (max === rgb.g) hue = (rgb.b - rgb.r) / delta + 2;
    else hue = (rgb.r - rgb.g) / delta + 4;
    hue /= 6;
    if (hue < 0) hue += 1;
  }
  return { h: hue, s: max === 0 ? 0 : delta / max, b: max };
}

function hsbToRgb({ h, s, b }: { h: number; s: number; b: number }): RGB {
  const hue = ((h % 1) + 1) % 1;
  const sector = Math.floor(hue * 6);
  const fraction = hue * 6 - sector;
  const p = b * (1 - s);
  const q = b * (1 - s * fraction);
  const t = b * (1 - s * (1 - fraction));
  switch (sector % 6) {
    case 0:
      return { r: b, g: t, b: p };
    case 1:
      return { r: q, g: b, b: p };
    case 2:
      return { r: p, g: b, b: t };
    case 3:
      return { r: p, g: q, b: b };
    case 4:
      return { r: t, g: p, b: b };
    default:
      return { r: b, g: p, b: q };
  }
}

function fit(
  seed: RGB,
  target: number,
  backgrounds: RGB[],
  direction: "darken" | "lighten",
): RGB {
  const threshold = target + 0.06;
  const passes = (color: RGB) =>
    backgrounds.every((background) => contrast(color, background) >= threshold);
  if (passes(seed)) return seed;
  const components = rgbToHsb(seed);
  if (direction === "darken") {
    for (let brightness = components.b; brightness > 0; brightness -= 0.005) {
      const candidate = hsbToRgb({
        h: components.h,
        s: components.s,
        b: Math.max(0, brightness),
      });
      if (passes(candidate)) return candidate;
    }
    return { r: 0, g: 0, b: 0 };
  }
  for (let brightness = components.b; brightness < 1; brightness += 0.005) {
    const candidate = hsbToRgb({
      h: components.h,
      s: components.s,
      b: Math.min(1, brightness),
    });
    if (passes(candidate)) return candidate;
  }
  return { r: 1, g: 1, b: 1 };
}

function rgba(hex: number, alpha: number): string {
  const rgb = hexToRgb(hex);
  return `rgba(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)}, ${alpha})`;
}

function derive(seedHex: number, dark: boolean) {
  const seed = hexToRgb(seedHex);
  const surface = hexToRgb(dark ? 0x272727 : 0xffffff);
  const fill = dark
    ? fit(seed, 2.5, [surface], "lighten")
    : fit(seed, 1.8, [surface], "darken");
  const soft = dark
    ? { ...fill }
    : { ...fill };
  const softBackground = hexToRgb(rgbToHex(soft));
  const accent = dark
    ? fit(seed, 4.5, [surface, softBackground], "lighten")
    : fit(seed, 4.5, [surface, softBackground], "darken");
  const fillHex = rgbToHex(fill);
  const accentHex = rgbToHex(accent);
  const cocoa = hexToRgb(dark ? 0x1b130e : 0x2a1a12);
  const on =
    contrast(cocoa, fill) >= 4.5
      ? cocoa
      : contrast({ r: 0, g: 0, b: 0 }, fill) >= 4.5
        ? { r: 0, g: 0, b: 0 }
        : { r: 1, g: 1, b: 1 };
  return {
    accent: `#${accentHex.toString(16).padStart(6, "0")}`,
    fill: `#${fillHex.toString(16).padStart(6, "0")}`,
    soft: rgba(fillHex, dark ? 0.2 : 0.12),
    line: rgba(accentHex, dark ? 0.34 : 0.28),
    glow: rgba(fillHex, dark ? 0.32 : 0.24),
    on: `#${rgbToHex(on).toString(16).padStart(6, "0")}`,
  };
}

export function accentPalette(
  preset: string,
  seed: number | null,
  dark: boolean,
) {
  if (preset === "iconOrange") {
    return dark ? orange.dark : orange.light;
  }
  const seedHex =
    preset === "custom" && seed ? seed : seeds[preset] ?? seeds.violet;
  return derive(seedHex, dark);
}

export function applyAccent(
  preset: string,
  seed: number | null,
  dark: boolean,
) {
  const palette = accentPalette(preset, seed, dark);
  const style = document.documentElement.style;
  style.setProperty("--accent", palette.accent);
  style.setProperty("--accent-fill", palette.fill);
  style.setProperty("--accent-soft", palette.soft);
  style.setProperty("--accent-line", palette.line);
  style.setProperty("--accent-glow", palette.glow);
  style.setProperty("--on-accent", palette.on);
}

export const accentPresets = [
  { id: "iconOrange", label: "图标橙", color: "#ff862f" },
  { id: "peach", label: "杏桃", color: "#fdba74" },
  { id: "rose", label: "玫瑰", color: "#e11d48" },
  { id: "teal", label: "青瓷", color: "#0d9488" },
  { id: "indigo", label: "靛蓝", color: "#4f46e5" },
  { id: "violet", label: "紫罗兰", color: "#7c3aed" },
];
