import { type Metadata } from 'next';
import { ServiceUnavailable } from '@/components/status/service-unavailable';

export const metadata: Metadata = {
  title: 'Temporarily unavailable',
  robots: { index: false },
};

/**
 * Reached only through the proxy's rewrite during an outage (TASK-030) — the address bar keeps
 * the page the person asked for. A direct visit is sent home.
 */
export default function UnavailablePage() {
  return <ServiceUnavailable />;
}
