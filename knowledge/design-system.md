# Tideline — LeaveTrack Design System

Original design system created for LeaveTrack on Day 0 (no Figma source exists).
**Source of truth for values:** `app/globals.css` (`@theme` + dark overrides in `@layer base`).
This document explains them; if the two disagree, the CSS wins and this file must be updated.

## Direction

Calm, trustworthy, low-friction, in the company's colours (TASK-034): brand white `#FAFAFA`, the
logo blues `#00A0EA` / `#00B4F5` and midnight `#000F1E`. White surfaces on the brand-white canvas,
filled buttons in the exact logo blue with midnight text, links a deeper blue, 1px borders over
heavy shadows, generous whitespace. Dark mode is midnight with the logo blue. Mobile-first: ~30%
of staff are mobile-only. Proposal and the choices behind it: `knowledge/palette-proposal-epic4.md`
(option B).

## Color tokens

Colors are `hsl()`, or hex for the company's exact brand colours. Tailwind's default palette is
removed (`--color-*: initial`), so only these utilities exist: `bg-*`, `text-*`, `border-*`,
`fill-*`, `stroke-*`, `outline-*` with the names below. Dark values apply under
`<html data-theme="dark">`, or `data-theme="system"` on a device set to dark (see **Theme**).

| Token                       | Light                                       | Dark                                            | Role                                     |
| --------------------------- | ------------------------------------------- | ----------------------------------------------- | ---------------------------------------- |
| `canvas`                    | `#FAFAFA` (brand white)                     | `#000F1E` (brand midnight)                      | Page background                          |
| `surface`                   | `hsl(0 0% 100%)`                            | `hsl(210 60% 10%)`                              | Cards, panels, inputs                    |
| `surface-muted`             | `hsl(200 33% 96%)`                          | `hsl(210 45% 14%)`                              | Table header, hover, skeleton            |
| `border`                    | `hsl(205 28% 88%)`                          | `hsl(210 32% 22%)`                              | Dividers, card borders                   |
| `border-strong`             | `hsl(207 16% 54%)`                          | `hsl(208 20% 46%)`                              | Input borders (≥3:1)                     |
| `fg`                        | `hsl(210 70% 11%)` ≈ `#081C30`              | `hsl(200 30% 95%)`                              | Body text                                |
| `fg-muted`                  | `hsl(210 18% 37%)`                          | `hsl(205 22% 72%)`                              | Secondary text                           |
| `overlay`                   | `hsl(210 100% 6% / .5)`                     | `hsl(210 100% 3% / .7)`                         | Dialog backdrop                          |
| `primary`                   | `hsl(199 100% 33%)` ≈ `#0073A8`             | `#00B4F5` (brand deep sky)                      | Links, blue text, active nav, counts     |
| `primary-hover`             | `hsl(201 100% 26%)`                         | `hsl(196 100% 62%)`                             |                                          |
| `primary-fg`                | `hsl(0 0% 100%)`                            | `#000F1E`                                       | Text on primary (count badges)           |
| `primary-subtle`            | `hsl(199 100% 95%)`                         | `hsl(199 80% 15%)`                              | Selected nav, avatar, tile icon, pressed |
| `ring`                      | `hsl(199 100% 36%)`                         | `#00B4F5`                                       | Focus outline (2px, 2px offset)          |
| `action`                    | `#00A0EA` (brand dodger blue)               | `#00B4F5`                                       | Filled buttons (`Button` primary, FAB)   |
| `action-hover`              | `#008BCC`                                   | `hsl(196 100% 62%)`                             |                                          |
| `action-fg`                 | `#000F1E` (midnight)                        | `#000F1E`                                       | Text and icons on `action`; logo strokes |
| `brand`                     | `#00A0EA`                                   | `#00A0EA`                                       | Logo mark only — **never text** on light |
| `pending` / `-subtle`       | `hsl(32 81% 29%)` / `hsl(45 90% 92%)`       | `hsl(40 90% 65%)` / `hsl(35 60% 14%)`           | Pending status, warnings                 |
| `approved` / `-subtle`      | `hsl(142 64% 24%)` / `hsl(140 50% 92%)`     | `hsl(142 50% 60%)` / `hsl(142 40% 13%)`         | Approved status, success                 |
| `rejected` / `-subtle`      | `hsl(0 70% 40%)` / `hsl(0 80% 95%)`         | `hsl(0 85% 72%)` / `hsl(0 50% 15%)`             | Rejected status, errors                  |
| `info` / `-subtle`          | `hsl(205 85% 31%)` / `hsl(200 90% 95%)`     | `hsl(199 90% 70%)` / `hsl(205 60% 15%)`         | Info alerts                              |
| `danger` / `-hover` / `-fg` | `hsl(0 70% 42%)` / `hsl(0 72% 36%)` / white | `hsl(0 72% 62%)` / `hsl(0 72% 68%)` / `#000F1E` | Destructive buttons                      |
| `type-vacation`             | `hsl(174 70% 27%)` (teal)                   | `hsl(170 55% 55%)`                              | Leave-type accent (teal, so not a link)  |
| `type-sick`                 | `hsl(262 48% 50%)`                          | `hsl(262 60% 72%)`                              | Leave-type accent                        |
| `type-unpaid`               | `hsl(210 14% 45%)`                          | `hsl(210 16% 62%)`                              | Leave-type accent                        |
| `type-cto`                  | `hsl(330 62% 40%)`                          | `hsl(330 65% 72%)`                              | Leave-type accent (CTO, TASK-045)        |

**Blue rules.** White text never goes on the logo blue (2.9:1), and the logo blue is never text on
a light surface: filled controls are `bg-action text-action-fg`; links and blue text are `primary`.

### Verified contrast (WCAG 2.2 AA)

Computed from the exact values in `app/globals.css` (text ≥ 4.5:1, non-text UI ≥ 3:1), and
re-checked on every test run by `tests/theme-tokens.test.ts` — every row except `brand` (an
accent, never text), so a change that fails AA fails CI. A new text pairing goes in both.

| Pair                                                      | Light                     | Dark                        |
| --------------------------------------------------------- | ------------------------- | --------------------------- |
| `fg` on `surface` / `canvas` / `surface-muted`            | 17.22 / 16.50 / 15.81     | 15.88 / 17.35 / 14.22       |
| `fg-muted` on `surface` / `canvas` / `surface-muted`      | 6.64 / 6.36 / 6.10        | 8.86 / 9.69 / 7.94          |
| `primary` on `surface` / `canvas`                         | 5.22 / 5.00               | 7.45 / 8.14                 |
| `primary-fg` on `primary` / `primary-hover`               | 5.22 / 7.85               | 8.14 / 10.32                |
| `action-fg` on `action` / `action-hover`                  | 6.64 / 5.12               | 8.14 / 10.32                |
| `primary` on `primary-subtle`                             | 4.75                      | 5.73                        |
| `border-strong` on `surface` (UI)                         | 3.50                      | 3.78                        |
| `ring` on `surface` / `canvas` (UI)                       | 4.52 / 4.33               | 7.45 / 8.14                 |
| `pending` on `pending-subtle`                             | 6.14                      | 8.57                        |
| `approved` on `approved-subtle`                           | 6.30                      | 7.32                        |
| `rejected` on `rejected-subtle`                           | 5.96                      | 6.23                        |
| `info` on `info-subtle`                                   | 6.55                      | 8.18                        |
| `info` / `pending` / `approved` / `rejected` on `surface` | 7.23 / 6.76 / 7.20 / 7.01 | 9.78 / 10.64 / 8.90 / 6.71  |
| `info` / `pending` / `approved` / `rejected` on `canvas`  | 6.93 / 6.48 / 6.89 / 6.71 | 10.69 / 11.63 / 9.73 / 7.33 |
| `primary-hover` on `surface` / `canvas` (link hover)      | 7.85 / 7.53               | 9.44 / 10.32                |
| `fg-muted` on `primary-subtle`                            | 6.03                      | 6.83                        |
| `danger-fg` on `danger` / `danger-hover`                  | 6.52 / 8.04               | 5.38 / 6.55                 |
| `type-vacation` / `-sick` / `-unpaid` on `surface` (UI)   | 5.54 / 6.57 / 4.89        | 8.90 / 6.44 / 6.45          |
| `brand` on `surface` (logo only, not text)                | 2.91                      | 6.07                        |

`primary` on `primary-subtle` (4.75) is the tightest text pair: recheck it if either shade moves.

### Theme (TASK-034)

- Light, dark, or match my device, chosen with three buttons: Sun "Light", Moon "Dark", Monitor
  "Match my device". In the sidebar footer on desktop (icons with tooltips); in the menu drawer on
  phones and tablets (icons with text: Light / Dark / Device). `aria-pressed` marks the current one.
- The choice is the `lt_theme` cookie (httpOnly, one year; no cookie = match my device), set by a
  Server Action (`components/layout/theme-actions.ts`). The root layout renders it as
  `<html data-theme>`, so the first paint is already right — no inline script, no CSP change.
- CSS: the dark tokens are written for `:root[data-theme='dark']` and again for
  `:root[data-theme='system']` inside `@media (prefers-color-scheme: dark)`; the test keeps the two
  identical. `global-error.tsx` can't read the cookie and renders `data-theme="system"`.
- The address-bar colour (`generateViewport`) follows the choice too.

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
  `min-h-10`. The one exception is the calendar grid's entries: links of at least 24px
  (`min-h-6`, `data-target="dense"`, WCAG 2.5.8), because the list under the grid has a full-size
  link to every request (TASK-041).
- A request is opened by its own name: the calendar entry, My requests' type, the audit report's
  request cell (`text-primary`, underline on hover), or an approval card's "Details" (TASK-041).
- A request's history is a timeline (TASK-043): a round icon per step on a vertical rule
  (`primary` / `approved` / `rejected` / neutral `-subtle` pairs, `aria-hidden`), the action and
  who in words, the PHT time — still an `<ol>`, oldest first.
- An approved request's page offers "Add to calendar" (TASK-044): a plain `<a download>` styled as a
  secondary button (not `next/link`, which would prefetch the file), named "Add to calendar: <type>
  leave, <dates>" so the spoken name starts with the visible words (WCAG 2.5.3).
- CTO (TASK-045) is a leave type of its own colour (`type-cto`, magenta, kept apart from the status
  colours). Its balance card says "Earned as credits · 0.5 days must be used by …" instead of an
  accrual date; the balance page lists each credit (`CtoCredits`: worked on, earned, left, use by,
  status as Usable / Used / Expired with an icon, reason, credited by).
- Approvals has a "Credit CTO" button (TASK-046) for anyone with people to credit: a dialog with
  who, the day worked (a date picker capped at Manila's today), days in half steps and the reason;
  the result ("Credited 0.5 days of CTO to …, usable until …") is announced after it closes.
- CTO claims (TASK-047): the balance page lists your claims (Pending / Credited / Rejected with the
  reason / Cancelled, icon and words) with "Claim CTO"; Approvals → Pending shows them above the
  leave queue under "CTO claims (n)", each card marked "CTO claim" with a gift icon, Approve and Reject
  (a reason is required). The Pending count and the nav badge include them.
- CTO is on the request form like any type (TASK-048); more than you've earned is refused with how
  much the credits do cover. HR's audit page has two tabs, "Leave decisions" and "CTO credits"
  (`AuditTabs`); the CTO tab lists credits (Credited / Claim approved) and rejected claims, with the
  same filters and its own CSV.
- Everyone's home starts their own part with `NextLeave` (TASK-044): a palm-tree icon on
  `approved-subtle`, "Your next leave" or "You're on leave today", the type and dates, and "in N
  days" / "tomorrow" / "back on …" in Philippine days; the card opens the request.
- Grids: balance cards 1 → 2 (`sm`) → 4 (`2xl`) — four types (TASK-045) sit 2 × 2, never 3 + 1; HR stat tiles 2 → 4 (`lg`).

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
`PageHeader` · `Logo`/`LogoMark` · `ThemeToggle` (+ `ThemeOption`, its client part). Navigation config: `nav-items.ts`
(must agree with `ROUTE_ROLES` — enforced by `tests/access.test.ts`).

### Domain — `components/leave/`

| Component                        | Purpose                                                                                                                                                                                                                                                                                              | States                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `StatusBadge`                    | pending / approved / rejected / cancelled (neutral, `Ban` icon) with icon                                                                                                                                                                                                                            | —                                                                                    |
| `LeaveTypeTag`                   | colored dot + type name                                                                                                                                                                                                                                                                              | —                                                                                    |
| `BalanceCard` / `BalanceGrid`    | confirmed vs pending (separate), as-of date; Unpaid = "Not tracked"                                                                                                                                                                                                                                  | default, loading, empty, error                                                       |
| `RequestList`                    | own requests (table/cards); `canCancel` adds Cancel on pending rows (My requests only)                                                                                                                                                                                                               | default, loading, empty, error                                                       |
| `CancelRequest`                  | "Cancel request" on an own pending request, with a confirmation dialog (TASK-036)                                                                                                                                                                                                                    | idle, confirming, cancelling, error                                                  |
| `LeaveRequestForm`               | type, dates, reason; inline end<start error; over-balance warning (non-blocking); `onSubmit?`                                                                                                                                                                                                        | idle, invalid (focuses the first invalid field), warning, submitting, success, error |
| `ApprovalCard` / `ApprovalQueue` | approve / reject-with-reason dialog; `onApprove?`, `onReject?`; on a pending card, amber "Waiting N days" (3+) and "Starts today / tomorrow / Started N days ago" badges (icon + words), and an "Also off:" coverage note naming who else is off, from the server's Philippine day counts (TASK-042) | pending, decided, approving, rejecting, error, not-connected, loading, empty         |
| `AuditFilters` / `AuditTable`    | GET-form filters; audit trail                                                                                                                                                                                                                                                                        | default, loading, empty, error                                                       |
| `LeaveCalendar`                  | your own leave (`view="mine"`: the grid names the type, Manage on your pending); a manager's team (`view="team"`) or the people HR reviews (`view="review"`): names, "You", Review on others' pending; month grid ≥768px with a full list under it, a day list on phones; status in words and icons  | default, loading, empty, error                                                       |
| `PolicyTable`                    | accrual per employee × type                                                                                                                                                                                                                                                                          | default, loading, empty, error                                                       |
| `StatTile`, `OnLeaveList`        | dashboard figures, team out this week; optional `details` lines (a manager's "N waiting 3+ days · N start by tomorrow", icon in `text-pending`, words in `text-fg`, TASK-043)                                                                                                                        | default, empty                                                                       |

## Pages

| Route                    | Roles    | Content                                                                                                                                                                                             |
| ------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/login`                 | public   | Email + role radio cards (mock)                                                                                                                                                                     |
| `/dashboard`             | all      | Greeting, manager/HR summary, balances, recent requests                                                                                                                                             |
| `/requests`              | all      | Status tabs + request list                                                                                                                                                                          |
| `/requests/new`          | all      | Request form + available balance                                                                                                                                                                    |
| `/balance`               | all      | Balance cards + how accrual works                                                                                                                                                                   |
| `/approvals`             | manager  | Pending / Decided tabs + approval cards                                                                                                                                                             |
| `/calendar`              | all      | Your own leave; a second tab (`?view=team`): a manager's team (reports + "You") or, for HR, "People I review" (everyone with no manager + "You"); `?month=YYYY-MM`, ±12 months (TASK-035, 039, 040) |
| `/audit`                 | hr_admin | Filters + audit table; "Download CSV" (a plain link, TASK-037)                                                                                                                                      |
| `/policies`              | hr_admin | Policy table                                                                                                                                                                                        |
| `/forbidden`, 404, error | —        | Empty-state pattern with recovery action                                                                                                                                                            |
