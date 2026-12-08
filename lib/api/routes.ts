/**
 * Every API route and the methods it accepts — the inventory (OWASP API9, TASK-028). The proxy
 * answers any other method with 405, and checks the origin of writes to routes that browsers
 * call. tests/api-routes.test.ts checks this list against the route files, so it can't drift.
 * Who may call each route stays in ROUTE_ROLES (lib/auth/access.ts) and in the handlers.
 */

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiRoute {
  /** As in app/api, with `:name` for a dynamic segment. */
  path: string;
  methods: readonly Method[];
  /** Called by a server, not a browser (Bearer secret): no Origin check. */
  originExempt?: boolean;
}

export const API_ROUTES: readonly ApiRoute[] = [
  { path: '/api/health', methods: ['GET'] },
  { path: '/api/client-errors', methods: ['POST'] },
  { path: '/api/auth/sign-out', methods: ['POST'] },
  { path: '/api/jobs/accrual', methods: ['GET', 'POST'], originExempt: true },
  { path: '/api/jobs/prune', methods: ['GET', 'POST'], originExempt: true },
  { path: '/api/leave-requests', methods: ['GET', 'POST'] },
  { path: '/api/leave-requests/:id/decision', methods: ['POST'] },
  { path: '/api/leave-requests/:id/cancel', methods: ['POST'] },
  { path: '/api/leave-requests/:id/calendar', methods: ['GET'] },
  { path: '/api/calendar/export', methods: ['GET'] },
  { path: '/api/cto-credits', methods: ['POST'] },
  { path: '/api/cto-claims', methods: ['POST'] },
  { path: '/api/audit/cto-export', methods: ['GET'] },
  { path: '/api/cto-claims/:id/decision', methods: ['POST'] },
  { path: '/api/cto-claims/:id/cancel', methods: ['POST'] },
  // Before ':userId': the first pattern that matches wins (TASK-037).
  { path: '/api/audit/export', methods: ['GET'] },
  { path: '/api/audit/:userId', methods: ['GET'] },
  { path: '/api/policies', methods: ['PUT'] },
  { path: '/api/staff/import', methods: ['POST'] },
  { path: '/api/ops/test-error', methods: ['POST'] },
  { path: '/api/ops/demo-accrual', methods: ['GET', 'POST'] },
];

const compiled = API_ROUTES.map((route) => ({
  route,
  pattern: new RegExp(`^${route.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`),
}));

/** The route a path belongs to, or null (an unknown path is Next's 404). */
export function findApiRoute(pathname: string): ApiRoute | null {
  return compiled.find(({ pattern }) => pattern.test(pathname))?.route ?? null;
}

export const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
