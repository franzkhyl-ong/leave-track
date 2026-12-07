# Palette proposal — company brand (EPIC-4, applied in TASK-034)

> Applied in TASK-034. The values in use and their checked contrast now live in
> `knowledge/design-system.md` and `app/globals.css`; this file records the proposal and why.

The owner's company colours: **white `#FAFAFA`**, **dodger blue `#00A0EA`**, **deep sky blue
`#00B4F5`** (the logo's blues) and **midnight blue `#000F1E`**. This maps them onto Tideline's
semantic tokens (`app/globals.css`). Values change, plus new tokens: `brand`, and `action` /
`action-hover` / `action-fg` for filled buttons (so buttons can be the logo blue while links stay a
deeper blue). Every pair below was computed (WCAG 2.2: text ≥ 4.5:1, UI ≥ 3:1); all pass.

**Owner's choices (2026-12-06), from the preview** (https://claude.ai/artifact/RXdNPUVvPNV6gSUWnrsoFZ):
**option B** — light-mode buttons in the exact logo blue with midnight text — and an **icon theme
toggle** (sun / moon / monitor).

## The idea

- **Light: white with brand blue, midnight text.** Canvas is the brand white; cards pure white.
  Text is a softened midnight (`#081C30`) — near-black reads harsh on white for long text.
- **The logo blues are too light for white text** (`#00A0EA` on white is 2.9:1; AA needs 4.5:1).
  So: **filled buttons are the exact logo blue with midnight text** (`action`, 6.6:1; hover
  `#008BCC`, 5.1:1), and **links and other blue text** use a deeper shade of the same hue,
  `#0073A8` (`primary`, 5.2:1 on white). The logo blue is also `brand` — the logo mark, the
  active-nav bar, the header's top rule. Never white text on the logo blue; never logo-blue text
  on white.
- **Dark: midnight with the logo blue — the brand colours used exactly.** Canvas is `#000F1E`;
  primary is deep sky `#00B4F5` with midnight text on it (8.1:1).
- **Status colours keep their meaning** (amber pending, green approved, red rejected); info moves
  to the brand hue. **Vacation tags move from blue to teal**, so they can't be mistaken for links
  or buttons now that the primary is blue.

## Tokens

| Token                                                           | Light                                   | Dark                                    | Role                               |
| --------------------------------------------------------------- | --------------------------------------- | --------------------------------------- | ---------------------------------- |
| `canvas`                                                        | `#FAFAFA` (brand white)                 | `#000F1E` (brand midnight)              | Page background                    |
| `surface`                                                       | `hsl(0 0% 100%)`                        | `hsl(210 60% 10%)`                      | Cards, panels, inputs              |
| `surface-muted`                                                 | `hsl(200 33% 96%)`                      | `hsl(210 45% 14%)`                      | Table header, hover                |
| `border`                                                        | `hsl(205 28% 88%)`                      | `hsl(210 32% 22%)`                      | Dividers                           |
| `border-strong`                                                 | `hsl(207 16% 54%)`                      | `hsl(208 20% 46%)`                      | Input borders                      |
| `fg`                                                            | `hsl(210 70% 11%)` ≈ `#081C30`          | `hsl(200 30% 95%)`                      | Body text                          |
| `fg-muted`                                                      | `hsl(210 18% 37%)`                      | `hsl(205 22% 72%)`                      | Secondary text                     |
| `overlay`                                                       | `hsl(210 100% 6% / 0.5)`                | `hsl(210 100% 3% / 0.7)`                | Dialog backdrop                    |
| `primary`                                                       | `hsl(199 100% 33%)` ≈ `#0073A8`         | `#00B4F5` (brand deep sky)              | Buttons, links                     |
| `primary-hover`                                                 | `hsl(201 100% 26%)` ≈ `#005685`         | `hsl(196 100% 62%)`                     |                                    |
| `primary-fg`                                                    | `hsl(0 0% 100%)`                        | `#000F1E`                               | Text on primary                    |
| `primary-subtle`                                                | `hsl(199 100% 95%)`                     | `hsl(199 80% 15%)`                      | Selected rows, chips               |
| `ring`                                                          | `hsl(199 100% 36%)`                     | `#00B4F5`                               | Focus ring                         |
| `action` (new)                                                  | `#00A0EA` (brand dodger)                | `#00B4F5` (= `primary`)                 | Filled buttons                     |
| `action-hover` (new)                                            | `#008BCC`                               | `hsl(196 100% 62%)` (= `primary-hover`) |                                    |
| `action-fg` (new)                                               | `#000F1E` (midnight)                    | `#000F1E`                               | Text on filled buttons             |
| `brand` (new)                                                   | `#00A0EA` (brand dodger)                | `#00A0EA`                               | Accents only — never text on white |
| `info` / `-subtle`                                              | `hsl(205 85% 31%)` / `hsl(200 90% 95%)` | `hsl(199 90% 70%)` / `hsl(205 60% 15%)` |                                    |
| `pending`, `approved`, `rejected`, `danger` (+ subtle/hover/fg) | unchanged                               | unchanged (danger-fg → `#000F1E`)       |                                    |
| `type-vacation`                                                 | `hsl(174 70% 27%)` (teal)               | `hsl(170 55% 55%)`                      | Was blue                           |
| `type-sick` / `type-unpaid`                                     | unchanged / `hsl(210 14% 45%)`          | unchanged / `hsl(210 16% 62%)`          |                                    |

## Contrast (computed)

| Pair                                                    | Light              | Dark               |
| ------------------------------------------------------- | ------------------ | ------------------ |
| `fg` on `surface` / `canvas` / `surface-muted`          | 17.2 / 16.5 / 15.8 | 16.0 / 17.4 / 14.2 |
| `fg-muted` on `surface` / `canvas` / `surface-muted`    | 6.7 / 6.4 / 6.1    | 8.9 / 9.7 / 7.9    |
| `primary` on `surface` / `canvas`                       | 5.2 / 5.0          | 7.5 / 8.1          |
| `primary-fg` on `primary` / `primary-hover`             | 5.2 / 7.9          | 8.1 / 10.3         |
| `action-fg` on `action` / `action-hover`                | 6.6 / 5.1          | 8.1 / 10.3         |
| `primary` on `primary-subtle`                           | 4.75               | 5.8                |
| `border-strong` on `surface` (UI)                       | 3.5                | 3.8                |
| `ring` on `surface` / `canvas` (UI)                     | 4.5 / 4.4          | 7.5 / 8.1          |
| `info` on `info-subtle`                                 | 6.6                | 8.2                |
| `pending` / `approved` / `rejected` on their subtle     | 6.1 / 6.3 / 6.0    | 8.6 / 7.4 / 6.2    |
| `danger-fg` on `danger` / `danger-hover`                | 6.5 / 8.0          | 5.4 / 6.6          |
| `type-vacation` / `-sick` / `-unpaid` on `surface` (UI) | 5.5 / 6.6 / 4.9    | 8.9 / 6.5 / 6.5    |
| `brand` on `surface` (accent, not text)                 | 2.9 — accents only | 6.1                |

`primary` stays for links, text and chips; buttons that used `bg-primary text-primary-fg` move to
`bg-action text-action-fg` (one component: `components/ui/button.tsx`, plus any filled control).
Checked with the formula in WCAG 2.2; after applying, the e2e sweep (TASK-033) verifies every page
in both themes. Recheck `primary` on `primary-subtle` (4.75) if either shade moves.

## With the theme toggle

**Icons** in the header: sun (Light), moon (Dark), monitor (Match my device) — each an `IconButton`
with that label and a tooltip, `aria-pressed` on the current one, 40px targets. On phones, in the
menu drawer, **with** text labels beside the icons. Light / dark / system, remembered in a cookie and rendered by the server (`<html data-theme>`), so
there's no flash and no inline script (the CSP forbids one — TASK-029). The dark values move from
`@media (prefers-color-scheme: dark)` to apply under `[data-theme="dark"]`, and under the media
query only when the choice is "system".
