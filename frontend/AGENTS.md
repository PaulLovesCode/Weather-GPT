<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# AtmosphereAI Frontend — Agent Guide

## Commands

```bash
npm run dev     # local dev server (port 3000)
npm run lint    # eslint
npm run build   # production build + typecheck
```

## Design direction: "Observatory"

AtmosphereAI is a calm weather observatory for everyday viewers, not a generic
AI dashboard. The live sky scene is the only color story; everything else is an
ink-and-paper readout with one restrained accent. The signature moment is the
oversized temperature reading over the sky band.

Write for someone who wants to know if they need a coat or an umbrella:

- Plain words, sentence case, no unexplained jargon or weather-service terms.
  Normalize raw API strings with `describeCondition` (e.g. "Slight rain" →
  "Light rain", "Depositing rime fog" → "Icy fog").
- Every number shows its unit (`°C`/`°F`, `km/h`/`mph`, `mm`/`in`, `%`) and
  says what it means (descriptor captions under readings).
- No raw API data on screen: no coordinates in tooltips, no status codes, no
  backend error strings. Map technical failures through
  `getFriendlyWeatherError`, log details to the console only.
- Controls carry visible text labels, not just icons. Icon-only targets need
  `aria-label`.
- Prefer descriptive section titles ("7-day forecast", "Hour by hour", "Rain
  today", "Chance of rain") over terse nouns like "Daily" or "Precipitation".

Do not reintroduce the patterns this design replaced:

- No glassmorphism / backdrop blur on content cards, no neon glows or gradient text/buttons.
- No nested card soup. Panels use hairline borders and flat surfaces; radius is
  8px for controls and 12px for panels (never `rounded-3xl` everywhere).
- No decorative loops: no bouncing/pulsing icons, floating illustrations, hover
  lifts/scales on cards, or per-card entrance animations.
- No emoji as icons (use `lucide-react`), no ALL-CAPS tracked eyebrow labels, no
  marketing filler copy. Sentence case, plain language, text at least 12px.
- No raw Tailwind palette colors (`slate-*`, `sky-*`, `rose-*`, etc.) or raw hex
  values in components. Use the tokens below.

## Design tokens (source of truth: `app/globals.css`)

| Token | Hex | Use |
| --- | --- | --- |
| `ink` | `#0B1013` | page background, data surfaces |
| `shell` | `#121A1E` | panels, inputs, drawers |
| `line` | `#263238` | all hairline borders and dividers |
| `paper` | `#F2F5F4` | primary text, primary buttons |
| `mist` | `#93A4AB` | secondary text, labels, muted icons |
| `beacon` | `#F2B24C` | active tab underline, focus ring, live/status dot, selected highlight |
| `rain` | `#6FB7D6` | precipitation data encoding |
| `alert` | `#E06C5A` | errors only |
| `good` | `#6FBF9A` | positive status only |

Use them through Tailwind utilities: `bg-ink`, `bg-shell`, `border-line`,
`text-paper`, `text-mist`, `text-beacon`, `text-rain`, `text-alert`, etc.
Semantic colors encode data or state only; they are never decoration.
Primary buttons are `bg-paper text-ink`, not colored gradients.
Temperature range bars may use the functional `from-rain to-beacon` gradient.

## Typography

- **Instrument Sans** (`font-sans`, `--font-instrument`) for UI, headings, and body.
- **IBM Plex Mono** (`font-mono`, `--font-plex-mono`) for numeric readings, units,
  timestamps, coordinates, and compact data labels.
- Use `tabular-nums` for all changing numeric values.
- Hero temperature: `font-mono font-medium tracking-[-0.05em]` with
  `clamp(4.5rem, 11vw, 8rem)`.
- Body 14px, helper/descriptor text 13px, meta labels at least 12px, no text
  below 12px in app UI. Essential helper copy (conditions, captions, map
  instructions) stays readable at 13–14px. Touch inputs use `text-base sm:text-sm`
  so iOS does not zoom on focus.
- Write labels in sentence case. Use `°C` / `°F` and units from the conversion
  helpers (`convertTemp`, `convertWindSpeed`, `convertPrecipitation`), never
  hardcoded unit strings.

## Layout

- Page shell: `max-w-5xl mx-auto px-5`. Header and main share the same width.
- Sky band: `WeatherBackground` renders `SkyScene` + particles inside a fixed top
  band (~56vh) with `.sky-fade` and `.sky-scrim`. Never put animated particles or
  a second illustration behind content again. The cartoon `SamsungWeatherIllustration`
  was removed intentionally.
- Hero: location heading/date, oversized temperature with explicit unit,
  normalized condition, feels-like, high/low with units. No card wrapper; the
  sky is the background. Do not duplicate humidity/wind here.
- Conditions strip: one hairline grid (`gap-px bg-line`, cells `bg-ink`) of four
  plain facts: Rain today (today's forecast amount + descriptor), Chance of rain
  (today's probability), Wind (speed + Beaufort phrase + direction in words),
  Humidity (percent + descriptor). No gauges/meters, no duplicate feels-like.
- Forecast: underline tabs (`7-day forecast` / `Hour by hour`) with keyboard
  arrow support, one bordered panel, rows divided by hairlines, real `button`
  rows with `aria-expanded` for daily details. Condition and rain chance stay
  visible on mobile. Expanded details show Chance of rain, Rainfall, Max wind
  without repeating the condition. Range bars use the forecast min/max with
  padding and clamp positions; never hardcode 0–35° bounds.
- Drawers and modals use `bg-shell` / `bg-ink` tokens, full-height/full-screen on
  mobile, and match the same hairline styling. The chat drawer is titled "Ask
  about the weather" with a small "WeatherGPT" label; map controls show visible
  group labels ("Map", "Show") and a legend for colored layers.

## Accessibility & motion contract

- Never disable zoom in `viewport`; keep `initialScale: 1` and no `maximumScale`/`userScalable`.
- Maintain at least 4.5:1 contrast for text. `mist` on `ink`/`shell` passes.
- Global `:focus-visible` is a 2px `beacon` outline. Do not remove focus styling
  without providing an equally visible alternative.
- Prefer labeled controls over icon-only buttons; icon-only controls need
  `aria-label` and every interactive target is at least 44px (`h-11`/`min-h-11`).
- Dialogs (`WeatherGPTDrawer`, `WeatherMapModal`) must keep: `role="dialog"`,
  `aria-modal="true"`, labelled title, body scroll lock, Escape to close, a Tab
  focus trap, and focus restoration to the trigger.
- Tabs use `role="tablist"` / `role="tab"` with `aria-selected` and arrow-key nav.
- Respect `prefers-reduced-motion`: `MotionConfig reducedMotion="user"` in
  `page.tsx`, the global CSS media query, and explicit checks in `SkyScene` and
  `WeatherBackground` canvases. No new infinite decorative animation.
- State is explicit: skeleton on first load, "Updating weather…" status when
  refreshing cached data, `role="alert"` error banner with a working "Try
  again" button and a friendly message, and real empty states for hourly data.
- Location: "My location" tries browser geolocation first, then falls back to
  approximate network/IP location via `/api/location/ip` and shows a clear
  notice ("Showing weather near … based on your network location") rather than
  silently substituting a placeholder city. Never hide geolocation failures.
- Icons from `getWeatherIconComponent` are colorless; pass a `text-*` class at
  the call site.

## Component & data conventions

- `app/globals.css` is the token + base-style source of truth. Leaflet skin and
  `.wm-popup` styles also live there; `WeatherMapModal` injects only markup using
  those classes and escapes API text with `escapeHtml`.
- Convert units via `app/utils/weather.tsx` (`convertTemp`, `convertWindSpeed`,
  `convertPrecipitation`, `getBeaufortScale`). Map tooltips/popups must follow
  the selected unit too.
- Plain-language helpers live in `app/utils/weather.tsx`: `describeCondition`
  (normalize API condition strings), `compassWord` (full direction names for
  prose; omit "from the …" when `wind_direction` is missing), `formatHourLabel`
  ("14:00" → "2 PM"), `describeRainAmount` / `describeRainChance` /
  `describeHumidity`, `getFriendlyWeatherError` for on-screen errors, and
  `convertPrecipitation` (mm ↔ inches with °F).
- Keep `WeatherMapModal` dynamically imported with `ssr: false` (Leaflet needs `window`).
- Interactive components stay `"use client"`; avoid new effects that call
  `setState` synchronously (use `suppressHydrationWarning` for mount-dependent
  display values instead).
- Preserve the Next.js-generated blocks at the top of this file. Do not rewrite them.

## Verification before claiming UI work is done

1. `npm run lint` passes with no errors.
2. `npm run build` succeeds (typecheck + production build).
3. Check the live page at desktop (~1440px) and mobile (~390px): hero, observation
   strip, daily expand, hourly tab, chat drawer, map modal.
4. Keyboard pass: tab order, visible focus, arrow keys on tabs, Escape closes
   dialogs, focus returns to the trigger.
5. Check reduced-motion mode and color contrast; confirm no stale "Live" badge or
   hardcoded units remain.
