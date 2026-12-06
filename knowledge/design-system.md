# Tideline — LeaveTrack Design System

Original design system created for LeaveTrack on Day 0 (no Figma source exists).
**Source of truth for values:** `app/globals.css` (`@theme` + dark overrides in `@layer base`).
This document explains them; if the two disagree, the CSS wins and this file must be updated.

## Direction

Calm, trustworthy, low-friction. White surfaces on a faint cool-gray canvas, a deep teal primary,
1px borders over heavy shadows, generous whitespace. Mobile-first: ~30% of staff are mobile-only.

## Color tokens

All colors are `hsl()`. Tailwind's default palette is removed (`--color-*: initial`), so only these
utilities exist: `bg-*`, `text-*`, `border-*`, `fill-*`, `stroke-*`, `outline-*` with the names below.
Dark values apply automatically under `prefers-color-scheme: dark`.

| Token                       | Light                                       | Dark                                                    | Role                               |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| `canvas`                    | `hsl(210 33% 98%)`                          | `hsl(216 28% 8%)`                                       | Page background                    |
| `surface`                   | `hsl(0 0% 100%)`                            | `hsl(216 24% 12%)`                                      | Cards, panels, inputs              |
| `surface-muted`             | `hsl(210 25% 96%)`                          | `hsl(216 20% 16%)`                                      | Table header, hover, skeleton      |
| `border`                    | `hsl(214 24% 89%)`                          | `hsl(216 16% 24%)`                                      | Dividers, card borders             |
| `border-strong`             | `hsl(214 14% 58%)`                          | `hsl(216 12% 46%)`                                      | Input borders (≥3:1)               |
| `fg`                        | `hsl(215 28% 14%)`                          | `hsl(210 30% 95%)`                                      | Body text                          |
| `fg-muted`                  | `hsl(215 14% 40%)`                          | `hsl(215 16% 70%)`                                      | Secondary text                     |
| `overlay`                   | `hsl(216 28% 8% / .5)`                      | `hsl(216 40% 3% / .7)`                                  | Dialog backdrop                    |
| `primary`                   | `hsl(172 66% 28%)`                          | `hsl(170 55% 52%)`                                      | Primary actions, links, active nav |
| `primary-hover`             | `hsl(172 68% 23%)`                          | `hsl(170 55% 60%)`                                      |                                    |
| `primary-fg`                | `hsl(0 0% 100%)`                            | `hsl(216 28% 8%)`                                       | Text on primary                    |
| `primary-subtle`            | `hsl(168 50% 94%)`                          | `hsl(172 40% 16%)`                                      | Selected nav, avatar, tile icon    |
| `ring`                      | `hsl(172 66% 32%)`                          | `hsl(170 55% 52%)`                                      | Focus outline (2px, 2px offset)    |
| `pending` / `-subtle`       | `hsl(32 81% 29%)` / `hsl(45 90% 92%)`       | `hsl(40 90% 65%)` / `hsl(35 60% 14%)`                   | Pending status, warnings           |
| `approved` / `-subtle`      | `hsl(142 64% 24%)` / `hsl(140 50% 92%)`     | `hsl(142 50% 60%)` / `hsl(142 40% 13%)`                 | Approved status, success           |
| `rejected` / `-subtle`      | `hsl(0 70% 40%)` / `hsl(0 80% 95%)`         | `hsl(0 85% 72%)` / `hsl(0 50% 15%)`                     | Rejected status, errors            |
| `info` / `-subtle`          | `hsl(212 72% 38%)` / `hsl(212 80% 95%)`     | `hsl(212 85% 72%)` / `hsl(212 50% 15%)`                 | Info alerts, mock banner           |
| `danger` / `-hover` / `-fg` | `hsl(0 70% 42%)` / `hsl(0 72% 36%)` / white | `hsl(0 72% 62%)` / `hsl(0 72% 68%)` / `hsl(216 28% 8%)` | Destructive buttons                |
| `type-vacation`             | `hsl(204 80% 38%)`                          | `hsl(204 80% 65%)`                                      | Leave-type accent                  |
| `type-sick`                 | `hsl(262 48% 50%)`                          | `hsl(262 60% 72%)`                                      | Leave-type accent                  |
| `type-unpaid`               | `hsl(215 16% 45%)`                          | `hsl(215 16% 62%)`                                      | Leave-type accent                  |

### Verified contrast (WCAG 2.2 AA)

Computed from the exact values above (text ≥ 4.5:1, non-text UI ≥ 3:1).

| Pair                                                 | Light              | Dark               |
| ---------------------------------------------------- | ------------------ | ------------------ |
| `fg` on `surface` / `canvas`                         | 16.01 / 15.30      | 15.07 / 16.56      |
| `fg-muted` on `surface` / `canvas` / `surface-muted` | 6.04 / 5.77 / 5.52 | 7.75 / 8.52 / 6.87 |
| `primary` on `surface` / `canvas`                    | 5.44 / 5.19        | 8.15 / 8.96        |
| `primary-fg` on `primary` / `primary-hover`          | 5.44 / 7.16        | 8.96 / 10.08       |
| `primary` on `primary-subtle`                        | 4.94               | 6.03               |
| `border-strong` on `surface` (UI)                    | 3.17               | 3.49               |
| `ring` on `surface` (UI)                             | 4.36               | 8.15               |
| `pending` on `pending-subtle`                        | 6.14               | 8.57               |
| `approved` on `approved-subtle`                      | 6.30               | 7.32               |
| `rejected` on `rejected-subtle`                      | 5.96               | 6.23               |
| `info` on `info-subtle`                              | 5.89               | 7.13               |
| `danger-fg` on `danger` / `danger-hover`             | 6.52 / 8.04        | 5.17 / 6.30        |
| `type-*` on `surface` (UI dots, ≥3)                  | 5.28 / 6.57 / 5.07 | 7.44 / 6.17 / 6.03 |

Status and leave type are **never conveyed by color alone**: badges pair an icon with a label,
leave-type tags pair a dot with the type name.

## Typography

- **Geist Sans** via the `geist` package — self-hosted, so builds need no network. All figures
  (balances, day counts, dates, timestamps, accrual rates) use `tabular-nums` so columns align.
  Mono is not used for figures: Geist Mono's wide spacing made values like `9.13` read as `9 . 13`.
- Scale (Tailwind defaults, size/line-height in px):

| Utility     | Size  | Use                                                        |
| ----------- | ----- | ---------------------------------------------------------- |
| `text-xs`   | 12/16 | Captions, badges, table headers (uppercase, tracking-wide) |
| `text-sm`   | 14/20 | Tables, meta, buttons, labels                              |
| `text-base` | 16/24 | Body and **all inputs** (prevents iOS focus zoom)          |
| `text-lg`   | 18/28 | Section headings, dialog titles                            |
| `text-xl`   | 20/28 | —                                                          |
| `text-2xl`  | 24/32 | Page titles (`PageHeader`)                                 |
| `text-3xl`  | 30/36 | Balance figures, stat tiles (mono)                         |

- Weights: 400 body, 500 labels/buttons, 600 headings/figures.

## Spacing, shape, elevation, motion

- Spacing: Tailwind 4px scale. Card padding `p-4` mobile / `md:p-6`. Page gutters 16 / 24 / 32px.
- Radii: `rounded-sm` 6px (badges, segmented tabs), `rounded-md` 8px (inputs, buttons),
  `rounded-lg` 12px (cards, dialogs), `rounded-full` (avatars, count pills).
- Shadows: `shadow-xs` cards/buttons, `shadow-md` popovers/FAB, `shadow-lg` dialogs/drawer.
- Layout tokens: `w-sidebar` 248px, `max-w-content` 1200px, `max-w-form` 560px.
- Motion: 150ms ease-out (`animate-fade-in` dialogs, `animate-sheet-in` drawer). All motion is
  neutralised under `prefers-reduced-motion`.

## Layout & breakpoints

Tailwind defaults: `sm` 640 · `md` 768 · `lg` 1024 · `xl` 1280. Supported from **320px**.

| Range    | Navigation                                                                                                                                                                                                                                                 | Content                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| < 1024px | Sticky `TopBar` (menu → `NavDrawer`, logo, avatar) + fixed `BottomNav` (Home · Requests · **New** · Balance · Approvals for managers and HR; employees get **Menu**, which opens the drawer, so **New** stays centred). HR admin pages live in the drawer. | 16px gutters (24px from `md`), bottom padding clears the tab bar + safe area |
| ≥ 1024px | Sticky 248px `Sidebar` grouped _My leave / My team / Administration_ with account block                                                                                                                                                                    | `max-w-content`, 32px gutters                                                |

- Tables: real `<table>` from `md`; stacked label/value cards below (`ResponsiveTable`). A table too
  wide for its card scrolls inside it, never the page; keep row actions compact in the table layout
  (icon-only between `md` and `xl`, with an accessible name) so it rarely has to (TASK-022).
- Forms: single column, `max-w-form`; date pair side-by-side from `sm`.
- Dates: inputs are native `<input type="date">` — on phones they open the device's own picker and
  follow the device locale; every date the app _displays_ is en-GB (`lib/utils/dates.ts`).
- Touch targets ≥ 40px below `lg` — the touch layout (top bar, drawer, bottom nav), tablets
  included: `SegmentedNav` tabs and the account block's Sign out are 40px there (32px from `lg`,
  where the pointer layout starts); text links that stand alone (card actions, the logo) get
  `min-h-10`.
- Grids: balance cards 1 → 2 (`sm`) → 3 (`lg`); HR stat tiles 2 → 4 (`lg`).

## Iconography

`lucide-react`, default 2px stroke rendered at 16px (inline/buttons), 20px (nav, icon buttons),
24px (empty states). Decorative icons `aria-hidden`; icon-only buttons use `IconButton` (label
required). Center icons with flex/`mx-auto` — never `text-align`.

## Component inventory

### Primitives — `components/ui/`

| Component                                         | Variants / props                                                                                                                            | States                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `Button`, `ButtonLink`                            | `variant`: primary · secondary · ghost · danger; `size`: sm 32 · md 40 · lg 48; `fullWidth`; `leftIcon`                                     | hover, focus-visible, disabled, loading (`isLoading` → spinner + `aria-busy`) |
| `IconButton`                                      | ghost · secondary; md 40 · lg 44; `label` required                                                                                          | hover, focus-visible, disabled                                                |
| `Input`, `DateField`, `Textarea`, `Select`        | native controls, 44px tall                                                                                                                  | hover, focus-visible, disabled, error (`aria-invalid`)                        |
| `FormField`                                       | `label`, `hint`, `error`, `required`; render-prop injects `id`/ARIA                                                                         | default, error                                                                |
| `Badge`                                           | neutral · info · success · warning · danger · primary                                                                                       | —                                                                             |
| `Card` (+ `CardHeader`, `CardBody`, `CardFooter`) | header `title`, `description`, `action`, `as`                                                                                               | —                                                                             |
| `Alert`                                           | info · success · warning · error (`role=alert` for error)                                                                                   | —                                                                             |
| `Dialog`                                          | native `<dialog>`: `title`, `description`, `footer`                                                                                         | open, closed; Esc + backdrop close; focus restore                             |
| `Avatar`                                          | sm 32 · md 40, initials                                                                                                                     | —                                                                             |
| `Skeleton`, `Spinner`                             | —                                                                                                                                           | loading                                                                       |
| `EmptyState`                                      | `icon`, `title`, `description`, `action`, `as`                                                                                              | empty                                                                         |
| `SegmentedNav`                                    | link tabs with counts, `aria-current`; an equal grid on phones (2 columns for 4+ tabs), a row from `sm` — never scrolls sideways (TASK-026) | active, hover, focus-visible                                                  |
| `ResponsiveTable`                                 | typed `columns` (`primary`, `hideOnMobile`, `align`)                                                                                        | table ≥768 / cards <768                                                       |

### Layout — `components/layout/`

`AppShell` · `Sidebar` · `TopBar` (+ drawer) · `BottomNav` · `NavList` · `UserMenu` ·
`PageHeader` · `Logo`/`LogoMark`. Navigation config: `nav-items.ts`
(must agree with `ROUTE_ROLES` — enforced by `tests/access.test.ts`).

### Domain — `components/leave/`

| Component                        | Purpose                                                                                       | States                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `StatusBadge`                    | pending / approved / rejected with icon                                                       | —                                                                                    |
| `LeaveTypeTag`                   | colored dot + type name                                                                       | —                                                                                    |
| `BalanceCard` / `BalanceGrid`    | confirmed vs pending (separate), as-of date; Unpaid = "Not tracked"                           | default, loading, empty, error                                                       |
| `RequestList`                    | own requests (table/cards)                                                                    | default, loading, empty, error                                                       |
| `LeaveRequestForm`               | type, dates, reason; inline end<start error; over-balance warning (non-blocking); `onSubmit?` | idle, invalid (focuses the first invalid field), warning, submitting, success, error |
| `ApprovalCard` / `ApprovalQueue` | approve / reject-with-reason dialog; `onApprove?`, `onReject?`                                | pending, decided, approving, rejecting, error, not-connected, loading, empty         |
| `AuditFilters` / `AuditTable`    | GET-form filters; audit trail                                                                 | default, loading, empty, error                                                       |
| `PolicyTable`                    | accrual per employee × type                                                                   | default, loading, empty, error                                                       |
| `StatTile`, `OnLeaveList`        | dashboard figures, team out this week                                                         | default, empty                                                                       |

## Pages

| Route                    | Roles    | Content                                                 |
| ------------------------ | -------- | ------------------------------------------------------- |
| `/login`                 | public   | Email + role radio cards (mock)                         |
| `/dashboard`             | all      | Greeting, manager/HR summary, balances, recent requests |
| `/requests`              | all      | Status tabs + request list                              |
| `/requests/new`          | all      | Request form + available balance                        |
| `/balance`               | all      | Balance cards + how accrual works                       |
| `/approvals`             | manager  | Pending / Decided tabs + approval cards                 |
| `/audit`                 | hr_admin | Filters + audit table                                   |
| `/policies`              | hr_admin | Policy table                                            |
| `/forbidden`, 404, error | —        | Empty-state pattern with recovery action                |
