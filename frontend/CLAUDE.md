# AtmosphereAI Frontend

@AGENTS.md

## UI quick reference

UI work follows the "Observatory" design system documented in `AGENTS.md`:
ink-and-paper tokens from `app/globals.css`, Instrument Sans + IBM Plex Mono,
hairline panels instead of glass cards, one sky scene as the only color story,
plain-language copy for weather viewers (normalize condition strings, always
show units, no raw coordinates/API errors, labeled controls), and the
accessibility/motion contract (44px targets, focus trap in dialogs, never
disable zoom, respect `prefers-reduced-motion`).

Before changing `app/components/*`, `app/page.tsx`, or `app/globals.css`, read
the Design direction, Design tokens, Typography, and Verification sections in
`AGENTS.md`.
