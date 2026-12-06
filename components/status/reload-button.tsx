'use client';

import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Loads the same address again — query string and all, unlike a link back. */
export function ReloadButton() {
  return (
    <Button onClick={() => window.location.reload()} leftIcon={<RotateCcw aria-hidden />}>
      Try again
    </Button>
  );
}
