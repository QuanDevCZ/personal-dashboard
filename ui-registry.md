# UI registry: Mission Control

Read this before building or changing any component. Run `/imprint` after each new component.
All values live as CSS custom properties in `site/styles.css` `:root`. Use the token, never a raw hex.

## Baseline (established 2026-11-27)

Imprinted from 4 references: Helios (mauve glass finance), Hestia (smart home, orange), the
Workspace dashboard, and Ember (finance KPI cards). The look is a premium dark dashboard with
mission framing.

| Property | Token | Value |
|---|---|---|
| Page background | `--bg` | `#0c0c0e` + one radial accent glow |
| Card background | `--card` | `#151517` |
| Raised card / tile | `--card-2` | `#1c1c1f` |
| Track (progress, empty) | `--track` | `#232326` |
| Border (hairline) | `--line` | `rgba(255,255,255,.07)` |
| Grid lines | `--grid` | `rgba(255,255,255,.06)`, dashed `3 4` |
| Text, primary | `--tx` | `#f4f4f5` |
| Text, secondary | `--tx-2` | `#a1a1aa` |
| Text, muted | `--tx-3` | `#6b6b72` |
| Accent | `--accent` | `#ff8a00` (launch orange, the only accent) |
| Accent tint | `--accent-tint` | `rgba(255,138,0,.14)` |
| Good / complete | `--good` | `#4ade80` |
| Bad / overdue | `--bad` | `#f87171` |
| Radius: frame / card / tile / pill | `--r-frame` `--r-card` `--r-tile` `--r-pill` | 28 / 18 / 12 / 999px |
| Card padding | `--pad` | 22px (18px under 640px) |
| Grid gap | `--gap` | 16px (12px under 640px) |
| Font | `--font` | Manrope 300–700, `tabular-nums` everywhere |

### Type scale
| Role | Size / weight | Color |
|---|---|---|
| Hero number | `clamp(56px, 9vw, 88px)` / 300, letter-spacing −0.04em | `--tx` |
| KPI number | 30px / 600, −0.02em | `--tx` |
| Page heading | 28px / 500, with the name in `--accent` | `--tx` |
| Card label | 14px / 500 | `--tx-2` |
| Body / row | 14px / 400 | `--tx` |
| Caption, axis tick | 12px / 400 | `--tx-3` |
| Eyebrow (mission no.) | 12px / 600, mono-ish via tabular-nums, tracking .08em | `--tx-3` |

## Rules
- There is **one glow per screen**, on the hero card only.
- The accent marks only live or active things: the name, the active pill, chart line, progress
  fill and running countdown.
- A completed mission turns `--good`, and an overdue one `--bad`. Status always comes with a text
  label, never color alone.
- **Card anatomy:** small icon + label, then the big number, then the delta or caption line.
- Shadows: none. Depth comes from `--card-2` on `--card`, plus the single glow.

## Components

### Card
File: `site/styles.css` `.card`
| Property | Value |
|---|---|
| Background | `--card` |
| Border | `1px solid var(--line)` |
| Radius | `--r-card` |
| Padding | `--pad` |
| Hover | none (cards are not clickable) |
Pattern notes: the hero variant `.card.hero` adds the glow (`::before`, radial `--accent` at about
25%, blur 70px). Only one per page.

### Pill / chip
File: `site/styles.css` `.pill`
| Property | Value |
|---|---|
| Background | transparent; active state `--accent-tint` |
| Border | `1px solid var(--line)`; active state `rgba(255,138,0,.35)` |
| Radius | `--r-pill` |
| Text | 13px / 500 `--tx-2`; active state `--accent` |
| Padding | 6px 14px |
| Hover | border `rgba(255,255,255,.18)`, text `--tx` |
| Focus | `outline: 2px solid var(--accent); outline-offset: 2px` |
Pattern notes: status pills (`.st-done`, `.st-live`, `.st-late`) use the same shape, with tinted
backgrounds in `--good`, `--accent` and `--bad`.

### Progress bar
File: `site/styles.css` `.bar`
| Property | Value |
|---|---|
| Track | `--track`, height 10px, radius `--r-pill` |
| Fill | `--accent` + 45° hatch (`repeating-linear-gradient`, rgba(0,0,0,.18) 0 2px, transparent 2px 6px) |
| Done fill | `--good`, same hatch |
| Label | 12px / 600 `--tx` in a small `--card-2` pill above the fill end (Hestia) |

### Area chart (money)
File: `site/main.js` `renderChart`
| Property | Value |
|---|---|
| Line | `--accent` 2px, round joins, smooth (monotone cubic) |
| Area | linear gradient `--accent` 35% → 0 |
| Grid | horizontal only, `--grid` dashed |
| Ticks | 12px `--tx-3` |
| Hover | dashed vertical cursor `--tx-3`; 10px dot with a 2px `--card` ring and a soft glow; tooltip card `--card-2` + `--line`, radius `--r-tile` |
| Ranges | pill segmented control: 30D / 90D / ALL |

## JARVIS mode (private, local only) — added 2026-11-29

Turned on by `html.jarvis`, which `site/jarvis.js` sets only when `private/activity.json` loads.
Only the tokens change; every component above keeps its shape.

| Property | Token | Value |
|---|---|---|
| Accent | `--accent` | `#22d3ee` (cyan) |
| Accent tint | `--accent-tint` | `rgba(34,211,238,.13)` |
| Accent edge | `--accent-edge` | `rgba(34,211,238,.38)` |
| Accent glow | `--accent-glow` | `rgba(34,211,238,.7)` |

Never hardcode the accent color: the chart gradient uses `style="stop-color:var(--accent)"`.

### Logo (`.jlogo`)
- The downloaded artwork (866×650, black on white) is cropped to its glyphs with a 103×26px window.
- It's inverted to white with `filter: invert(1); mix-blend-mode: screen`.
- It's served from `private/logo.webp` and never committed.

### Hero scan-line
- `.card.hero::after`: a 1px line, `linear-gradient(90deg, transparent, --accent-edge, transparent)`.
- It sweeps down the card every 7s, and is turned off under reduced motion.

### Split bar (focus: main vs side)
- 10px tall, `--r-pill`, with a 2px surface gap between segments.
- Main uses `--accent` with the 45° hatch, like `.bar`; side uses `--track`.
- A legend with 10px swatches sits below it, and the text always says the % (identity is never color alone).

### Heatmap
- Cells are 20px tall, columns are `1fr`, gap 6px, radius 4px.
- Levels use one hue (sequential): 0 `--track` · 1 cyan 22% · 2 45% · 3 70% · 4 `--accent` with a soft glow.
- Future days are transparent with a dashed `--line` outline.
- The tooltip reuses `.tip` and shows the top 3 projects for the day.

### Check-in form
- Textareas: `--card-2`, hairline border, `--r-tile`, 12px 14px padding. On focus, the border is `--accent-edge` with a 3px `--accent-tint` ring.
- Energy picker: `.pill` radios, with the active one in the accent tint.
- Primary button `.btn`: white fill, dark text, `--r-pill`, 600 weight, scale .97 when pressed.

### Verdict hero (JARVIS) — added 2026-11-29
- `.card.hero.verdict` (the only glow). State classes: `v-on` / `v-ready` show the headline in
  `--accent`, `v-off` in `--bad` with a red glow, and `v-none` in `--tx-2`.
- Headline `clamp(44px, 6vw, 64px)` / 300, tracking −0.03em. Reasons: 14px with dash bullets,
  and warnings in amber `#fbbf24`.
- A stats row (3 columns, 26px/600 with a muted `/target`) is pinned to the bottom. The footer
  shows the week-end countdown in the state color.

### Step row (JARVIS) — added 2026-11-29
- `.step`: `--card-2`, hairline, `--r-tile`, 12px 14px padding; hover border `--line-hi`.
- Custom 20px checkbox, radius 6px: `--tx-3` border, checked fill `--accent` with a dark tick.
- Done: text `--tx-3` with a line-through, plus "· done Tue" as a caption.
- Steps are grouped under an `.eyebrow` with the goal label ("02 · 3 TESTIMONIALS").
