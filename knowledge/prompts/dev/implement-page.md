# Prompt — Implement or wire a page

```
Wire <ROUTE> for <TASK-ID> to real data.

Context to load first:
- AGENTS.md § Frontend standards, § Accessibility, § Responsive
- knowledge/design-system.md (tokens, component inventory, layout)
- The page file under app/(app)/ and the components it renders

Requirements:
- Keep it a Server Component. Guard with requireSession() / requireRole() as the page does today.
- Replace the lib/mock selector with the real data function; keep the same view-model shape
  (lib/types/domain.ts) so components are untouched.
- Pass mutation handlers (server actions) through existing props (onSubmit / onApprove / onReject);
  return { ok: true } | { ok: false, error } so components render success/error states.
- Use existing primitives (components/ui) and tokens only — no raw colors, no new CSS outside @layer base.
- Every collection renders loading (loading.tsx / isLoading), empty, and error states.

Verify:
- 320 / 375 / 768 / 1024 / 1440px — no horizontal scroll, bottom nav doesn't cover content.
- Keyboard-only: tab order, visible focus, dialogs trap and restore focus.
- New color pairings meet 4.5:1 (text) / 3:1 (UI).
```
