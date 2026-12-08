import { SegmentedNav } from '@/components/ui/segmented-nav';

/** HR's two records (TASK-048): leave decisions, and CTO credits and claims. */
export function AuditTabs({ active }: { active: '/audit' | '/audit/cto' }) {
  return (
    <SegmentedNav
      label="Audit records"
      className="mb-4"
      activeHref={active}
      items={[
        { href: '/audit', label: 'Leave decisions' },
        { href: '/audit/cto', label: 'CTO credits' },
      ]}
    />
  );
}
