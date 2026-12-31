# Design System: 食衡 Meal Meter v2（极净苹果白瓷）

- **Stitch Project ID**: `5199451051563284307` (`DESIGN_V2` / Canvas Agent Mode)
- **Visual Direction**: 方案 A · 极净苹果白瓷（Benchmark: 2026 Cal AI × Apple iOS 26 Liquid Glass）
- **Target Platform**: Mobile-First PWA (`390x844` / `390x884` baseline) + thin Android Capacitor wrapper
- **Language & Audience**: Simplified Chinese (`zh-CN`), built for a tight 2–5 person strength-training circle who need accurate macro tracking, effortless AI logging, and zero-guilt daily adherence.

## 1. Visual Theme & Atmosphere

**Airy, borderless modern iOS minimalism.** A soft cool-mist porcelain canvas (`#F3F4F6`) lifts pure-white large squircle cards (`#FFFFFF`, `24px–28px` radius) using whisper-soft ambient elevation and generous breathing room rather than hard `1px` gray outlines.

- **Strict Anti-Dashboard Discipline**: Zero `1px` box-inside-box borders, zero coding monospace fonts, zero stacked double bottom bars, and zero backend/database jargon exposed on primary surfaces.
- **Progressive Disclosure**: First-layer views show human-friendly outcomes, appetizing rounded food photography, and bold remaining figures. Technical provenance (CFCT / TFDA lookup, raw-to-cooked yield factor, oil-absorption math, physiological safety floors) lives gracefully inside collapsible detail disclosures or subtle secondary sheets.
- **Anti-Guilt Emotional Tone**: Over-budget or social-meal states use soft warm apricot (`#FEF3C7` / `#B45309`) with 7-day budget perspective—never frightening bright-red warning walls.
- **Naming Convention**: The 3 floating bottom tabs are **`今日`**, **`助手`**, and **`趋势`** (never use "副驾驶").

## 2. Color Palette & Roles

### Primary Foundation

- **Mist Canvas (`#F3F4F6`)**: Root page background across all mobile views.
- **Pure Ceramic (`#FFFFFF`)**: Borderless elevated cards, meal photo rows, and interactive sheets (`box-shadow: 0 10px 30px rgba(15, 23, 42, 0.04)`).
- **Soft Pill Fill (`#ECEEF2`)**: Subtle neutral chips, ring tracks, inactive segment fills, and input fields.
- **Liquid Glass Bar (`rgba(255, 255, 255, 0.86)`)**: Floating bottom pill nav with `backdrop-filter: blur(20px)` and subtle specular rim `1px solid rgba(255, 255, 255, 0.7)`.

### Accent & Interactive

- **Obsidian Black (`#111214`)**: Primary CTA buttons, main calorie progress ring arc, active floating FAB (`+`), and primary visual anchor.
- **Obsidian Hover (`#27292E`)**: Pressed state for primary dark buttons.

### Typography & Text Hierarchy

- **Obsidian Ink (`#111214`)**: Display figures, titles, and primary meal names.
- **Secondary Slate (`#5C6470`)**: Supporting totals, gram values, and concise 1–2 line AI assistant replies.
- **Muted Silver (`#8E96A3`)**: Timestamps, captions, and secondary disclosure triggers.

### Macro & Functional Accents (Used Sparingly)

- **Protein — Emerald Mint (`#10B981`)**: Protein mini-ring, active strength-day indicator, and AI spark icon tint (`#ECFDF5` soft circle).
- **Carbohydrate — Warm Apricot (`#F59E0B`)**: Carb mini-ring and subtle progress highlight.
- **Fat — Soft Indigo (`#6366F1`)**: Fat mini-ring.
- **Calm Recovery — Soft Amber (`#B45309` on `#FEF3C7`)**: Non-punitive oil tags (`偏油`) and calm social-meal recovery perspective card.
- **Irreversible Action Only — Muted Crimson (`#DC2626`)**: Reserved strictly for destructive delete confirmation.

## 3. Typography Rules

- **Primary UI & Numeral Font**: `"Plus Jakarta Sans", "Inter", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", -apple-system, sans-serif` (NEVER use coding monospace fonts).
- **Tabular Alignment**: Apply `font-variant-numeric: tabular-nums` to all numeric calories, grams, weights, and timestamps.

| Role                       | Size / Line-Height | Weight        | Notes                                                                   |
| -------------------------- | ------------------ | ------------- | ----------------------------------------------------------------------- |
| **Hero Calorie Figure**    | `54px / 58px`      | `700`         | `-0.03em` tracking, Obsidian `#111214`, generous surrounding whitespace |
| **Screen Title**           | `26px / 32px`      | `700`         | `-0.02em`, paired cleanly with muted date subtitle                      |
| **Bento Macro Figure**     | `22px / 26px`      | `700`         | Paired with small muted unit `g`                                        |
| **Card Title / Meal Name** | `16px / 22px`      | `600`         | Crisp, single-line wherever possible                                    |
| **Body & AI Reply**        | `14px / 21px`      | `400` / `500` | AI assistant replies capped at 2 concise lines above action cards       |
| **Subtle Meta / Chip**     | `12px / 16px`      | `500`         | Plain everyday Chinese (`偏油`, `力训日`, `已同步`)                     |

## 4. Component Stylings

- **Primary CTA Button**: Solid Obsidian Black (`#111214`) pill/rounded-2xl (`16px` radius, `50px` height), crisp `#FFFFFF` `15px` `600` text, zero trailing arrow glyphs.
- **Secondary Action Button**: Soft Pill Fill (`#ECEEF2`), Obsidian text, `48px` height, `16px` radius, borderless.
- **Surface Card**: `#FFFFFF`, **borderless**, `24px–28px` radius, `18px–22px` padding, diffuse ambient shadow `0 10px 30px rgba(15, 23, 42, 0.04)`.
- **Floating Bottom Navigation + Detached FAB**:
  - Left/Center floating frosted-white capsule (`rounded-full`, `h-[62px]`, `backdrop-blur-xl`, soft shadow) containing 3 evenly spaced tabs: **`今日`**, **`助手`**, **`趋势`** (active tab sits in a subtle `#F0F1F4` pill).
  - Detached right circular Obsidian Black (`#111214`) `56x56px` `+` quick-log button (triggers camera / voice dictation / quick repeat sheet).
- **Domain Component 1 — Single-Ring Hero & 3-Up Macro Bento**: Hero white squircle (`28px`) shows giant `640` remaining kcal on the left and one crisp Obsidian circular ring (`71% 已用`) on the right; underneath sit 3 borderless white mini-cards (`22px`) each pairing a compact `26px` colored ring with remaining grams (`蛋白质 54g`, `碳水 62g`, `脂肪 11g`).
- **Domain Component 2 — Meal Photo Row**: Borderless white `22px` card with a `64x64px` rounded-2xl (`16px`) appetizing food photo on the left, dish name + kcal/protein + optional calm `偏油` pill in the middle, and quiet timestamp on the right.
- **Domain Component 3 — Assistant Action Card**: Borderless white `26px` card tucked cleanly below a 2-line AI message. Shows clean food item rows with editable gram pills, an interactive 4-option oil selector (`少油 / 常规 / 重油 / 过水`), a single collapsed disclosure row (`查看成分与生熟折算 ▾`), and a full-width Obsidian `确认入账` CTA.

## 5. Layout Principles

- **Mobile-First Baseline**: `390px` design width (`360px`–`430px` fluid mobile; centered `430px` shell on desktop), `16px–20px` outer horizontal margin, `14px` vertical stack gap, generous bottom clearance (`pb-28`) so content glides smoothly beneath the floating glass nav.
- **Single Focal Point per Screen**: At most 4 clean visual layers per viewport; leave open breathing room instead of cramming controls.

## 6. Design System Notes for Stitch Generation

- **Atmosphere keywords**: 2026 Apple iOS 26 Liquid Glass minimalism, Cal AI cleanliness, soft cool-mist `#F3F4F6` background, borderless pure-white `#FFFFFF` squircle cards (`24–28px`) with whisper-soft diffuse shadow, Obsidian `#111214` hero figures and CTAs, crisp single circular rings, appetizing food photography, floating frosted-white 3-tab pill nav (`今日` / `助手` / `趋势`) + detached black circular `+` button, zero hard `1px` gray box borders, zero coding monospace fonts, zero backend jargon, zero emoji icons.
