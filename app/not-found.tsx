import { MapPinOff } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-lg">
        <EmptyState
          as="h1"
          icon={MapPinOff}
          title="Page not found"
          description="The page you’re looking for doesn’t exist or has moved."
          action={<ButtonLink href="/dashboard">Back to home</ButtonLink>}
        />
      </Card>
    </main>
  );
}
