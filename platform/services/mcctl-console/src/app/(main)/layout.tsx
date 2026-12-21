import type { ReactNode } from 'react';
import { ClusterBoundary } from '@/components/layout/ClusterBoundary';
import ConsoleShell from './ConsoleShell';

export default function MainLayout({ children }: { children: ReactNode }) {
  return (
    <ConsoleShell>
      {process.env.MCCTL_RUNTIME === 'kubernetes'
        ? <ClusterBoundary>{children}</ClusterBoundary>
        : children}
    </ConsoleShell>
  );
}
