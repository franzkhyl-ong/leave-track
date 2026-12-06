'use client';

import { useEffect } from 'react';
import { watchBrowserErrors } from '@/lib/monitoring/browser';

/**
 * Reports browser errors nothing else catches (TASK-032), on every page — mounted once in the
 * root layout. A component rather than Next's `instrumentation-client.ts`: that file made
 * Turbopack load about 7 KB more framework code on every page, over the 2 KB budget
 * (docs/perf/TASK-032-page-weight.md). Renders nothing.
 */
export function BrowserErrorReporting() {
  useEffect(() => watchBrowserErrors(), []);
  return null;
}
