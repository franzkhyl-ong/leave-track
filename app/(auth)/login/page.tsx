import { type Metadata } from 'next';
import { LoginForm } from '@/app/(auth)/login/login-form';
import { LogoMark } from '@/components/layout/logo';
import { MockAuthBanner } from '@/components/layout/mock-auth-banner';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { safeRedirectPath } from '@/lib/auth/access';
import { isMockAuthEnabled } from '@/lib/env';

export const metadata: Metadata = { title: 'Sign in' };

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { next } = await searchParams;
  const nextPath = typeof next === 'string' ? safeRedirectPath(next) : undefined;
  const enabled = isMockAuthEnabled();

  return (
    <div className="flex min-h-dvh flex-col">
      <MockAuthBanner />
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center text-center">
            <LogoMark className="size-12" />
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-fg">
              Sign in to LeaveTrack
            </h1>
            <p className="mt-1 text-sm text-fg-muted">
              Request leave, track balances, approve your team.
            </p>
          </div>
          <Card className="p-5 md:p-6">
            {enabled ? null : (
              <Alert variant="warning" className="mb-5" title="Demo sign-in is disabled">
                Real authentication hasn’t been configured for this environment yet.
              </Alert>
            )}
            <LoginForm next={nextPath} disabled={!enabled} />
          </Card>
        </div>
      </main>
    </div>
  );
}
