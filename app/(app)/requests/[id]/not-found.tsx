import { SearchX } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * A request you can't open (TASK-041): unknown, deleted, or not yours to see — one answer for all,
 * so it never reveals that a request exists. Inside the app, with its navigation.
 */
export default function RequestNotFound() {
  return (
    <Card>
      <EmptyState
        as="h1"
        icon={SearchX}
        title="Request not found"
        description="This leave request doesn’t exist, or you don’t have access to it."
        action={<ButtonLink href="/requests">Go to my requests</ButtonLink>}
      />
    </Card>
  );
}
