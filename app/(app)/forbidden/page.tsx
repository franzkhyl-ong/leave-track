import { ShieldX } from 'lucide-react';
import { type Metadata } from 'next';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

export const metadata: Metadata = { title: 'No access' };

export default function ForbiddenPage() {
  return (
    <Card className="mx-auto mt-6 max-w-lg">
      <EmptyState
        as="h1"
        icon={ShieldX}
        title="You don’t have access to this page"
        description="This area is limited to a different role. If you think that’s wrong, contact HR."
        action={<ButtonLink href="/dashboard">Back to home</ButtonLink>}
      />
    </Card>
  );
}
