---
schema: google-labs/design.md/v1
product: Inversion
theme: institutional-editorial-calm
tokens:
  fonts:
    sans: '"Space Grotesk", "SF Pro Display", "Segoe UI", sans-serif'
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace'
  colors:
    light:
      background: "#f4f8fd"
      surface: "rgba(255, 255, 255, 0.84)"
      surface_subtle: "rgba(248, 250, 252, 0.72)"
      header: "rgba(255, 255, 255, 0.74)"
      border: "rgba(148, 163, 184, 0.25)"
      text_primary: "#0f172a"
      text_muted: "#475569"
      accent_primary: "#06b6d4"
    dark:
      background: "#020617"
      surface: "rgba(15, 23, 42, 0.72)"
      surface_subtle: "rgba(15, 23, 42, 0.40)"
      header: "rgba(2, 6, 23, 0.68)"
      border: "rgba(148, 163, 184, 0.20)"
      text_primary: "#e2e8f0"
      text_muted: "#94a3b8"
      accent_primary: "#22d3ee"
    semantic:
      positive: "#10b981"
      warning: "#f59e0b"
      negative: "#f43f5e"
  spacing:
    unit: 4px
    xs: 4px
    sm: 8px
    md: 16px
    lg: 24px
    xl: 32px
  layout:
    reading_max_width: 1024px
    dashboard_max_width: 1152px
    page_padding_x: 32px
    page_padding_y: 28px
    section_gap: 24px
  radii:
    surface: 16px
    control: 12px
    pill: 9999px
---

# Inversion DESIGN.md

## 1. Overview & Aesthetic Philosophy

Inversion uses an **Institutional Editorial Calm** aesthetic designed for sustained financial research and high-signal decision review:

- **Signal over chrome**: Surfaces exist to organize data and decisions, never to draw attention to themselves. Prefer generous whitespace, crisp 1px hairlines, and quiet typography over stacked borders or decorative badges.
- **One primary focus per view**: When a workflow spans multiple distinct phases (e.g., manual execution, draft approval, automation configuration), separate them cleanly into top-level tabs rather than stacking every control onto a single scrolling wall.
- **Progressive disclosure**: Keep routine controls visible and inline; tuck infrequently adjusted parameters (CLI engine, model IDs, reasoning effort, red-team routing) behind an explicit disclosure toggle (`高级`) so the default canvas stays scannable.

## 2. Color & Surface Architecture

- **Light & Dark tokens**: Inherit `--shell-text`, `--shell-muted`, `--shell-border`, `--shell-card`, and `--shell-header` from `frontend/app/tailwind.css`.
- **Restrained primary accent (`Cyan`)**: Reserve cyan strictly for active navigation, primary CTA buttons, selected mode pills, and active focus rings.
- **Semantic-only status colors**: Use Emerald (`success`), Amber (`warning`), and Rose (`danger`) exclusively for real state (run status, stale/draft pending, validation errors, destructive confirmations). Never use multi-color badges for neutral metadata.

## 3. Typography & Scale

- **Primary UI font**: `Space Grotesk` for structural titles, labels, and prose.
- **Quantitative & identifier font**: `JetBrains Mono` with `tabular-nums` for tickers, fiscal periods, timestamps, percentages, counts, and numeric inputs.
- **Clear 4-level hierarchy**:
  1. Page title (`text-base font-semibold tracking-tight`)
  2. Section / surface title (`text-sm font-semibold`)
  3. Body & row label (`text-xs` / `text-sm font-medium`)
  4. Quiet caption & metadata (`text-[11px]` / `text-xs text-slate-500 dark:text-slate-400`), using `·` separators instead of pill clusters.

## 4. Layout, Spacing & Density

- **8px rhythm (`4px` micro-step)**: Align vertical section gaps (`space-y-6` / `24px`), surface padding (`px-6 py-4` or `px-6 py-5`), and control gaps (`gap-2` / `8px`, `gap-3` / `12px`) to the 4px/8px grid.
- **Constrained reading canvas**: Operational, settings, and review pages MUST constrain content inside `mx-auto w-full max-w-5xl` (`1024px`) with `px-8 py-7` breathing room; wide data tables and graph canvases may expand to `max-w-6xl` or full width when horizontal space carries data.

## 5. Elevation, Borders & Containment ("No Box-in-Box" Rule)

- **Flat single-layer containment**: Group related controls inside one translucent card surface (`rounded-2xl border bg-white/75 dark:bg-slate-900/55`) separated internally by 1px horizontal hairlines (`divide-y divide-slate-200/70 dark:divide-slate-800/70`).
- **No box-in-box clutter**: NEVER wrap individual form rows, labels, switches, checkboxes, or list entries in nested rounded bordered cards inside an outer card. Use flat rows (`px-5 py-3.5` or `px-6 py-4`) with hairline dividers instead.

## 6. Component Patterns & Progressive Disclosure

- **Workflow separation (`Tabs`)**: Use a clean sub-header tab bar (`Tabs` / `TabsList` / `TabsTrigger`) when a route serves 3+ distinct user intents.
- **Segmented mode bars**: Use a compact `p-1 rounded-xl` segmented control for mutually exclusive modes (e.g., `星标` | `全部` | `分组` | `单标的`), with conditional inputs (`Select` or `Input`) placed inline beside it.
- **Inline toggle pills**: For compact multi-select tracks (up to 4–5 items), use inline toggle pills on a single row rather than boxed checkbox grids.
- **Row badge cap**: Limit list rows to **at most 2 subtle badges**; render secondary metadata (timestamps, diff deltas, lineage details) as quiet dot-separated text (`·`).
- **Zero decorative emojis in UI chrome**: Keep structural headers, section titles, tab labels, and buttons free of decorative emojis (`⚡`, `⏰`, `📋`, `🕒`, `🔍`, `🌊`) so typography and status dots carry hierarchy cleanly.
- **Explicit form control affordances**: Dropdown `<Select>` controls must always display a visible chevron indicator and a subtly elevated interactive surface distinct from recessed text `<Input>` controls; root `.dark` theme must declare `color-scheme: dark` so native pickers (e.g., `<input type="time">` icons and native menus) preserve crisp contrast.
- **Explicit inline confirmation**: Destructive or state-promoting actions (discarding or publishing drafts) must open a calm inline confirmation strip detailing scope, reversibility, and resulting state before mutating disk.

## 7. Do's and Don'ts

| Do | Don't |
| --- | --- |
| Constrain settings/workflow pages to `max-w-5xl` with `px-8 py-7` | Stretch form controls full-bleed across wide desktop windows |
| Use one outer surface with `divide-y` hairline rows | Nest bordered boxes around every label, switch, or list item |
| Tuck CLI/model/effort tuning behind an `高级` toggle | Expose 20+ advanced inputs and dropdowns by default |
| Separate Execution, Review Queue, and Policy into Tabs | Stack 4 unrelated panels into one endless vertical scroll |
| Express metadata with quiet `·`-separated muted text | Turn every timestamp, ticker, and attribute into a pill badge |
