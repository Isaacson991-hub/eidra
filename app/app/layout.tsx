import { AppShell } from '@/components/AppShell';
import { requireUser } from '@/lib/auth';
import { getSettings, getTodayTokens } from '@/lib/store';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const settings = getSettings(user.id);
  const tokensToday = getTodayTokens(user.id);

  return (
    <AppShell
      user={{ name: user.name, email: user.email }}
      usage={{ tokensToday, tokenLimit: settings.daily_token_limit }}
    >
      {children}
    </AppShell>
  );
}
