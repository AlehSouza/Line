'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { AuthScreen } from '@/components/AuthScreen';
import { ContextMenuHost } from '@/components/ContextMenu';
import { TitleBar } from '@/components/TitleBar';
import { UpdateBanner } from '@/components/UpdateBanner';
import { EmailVerifyBanner, handleVerifyLink } from '@/components/EmailVerify';
import { Logo } from '@/components/ui';
import { logout, restoreSession } from '@/lib/session';
import { useLine } from '@/lib/store';

export default function Home() {
  const [booting, setBooting] = useState(true);
  const [offline, setOffline] = useState(false);
  const token = useLine((s) => s.token);

  useEffect(() => {
    // Link de redefinir senha: abre a página dele mesmo com alguém logado (a troca derruba as sessões).
    if (new URLSearchParams(window.location.search).has('reset')) logout();
    // Link de confirmar email: confirma e limpa a URL (logado ou não).
    void handleVerifyLink();
    restoreSession(setOffline).finally(() => setBooting(false));
  }, []);

  return (
    <div className="flex h-screen flex-col supports-[height:100dvh]:h-dvh">
      <TitleBar />
      <UpdateBanner />
      {token && !booting && <EmailVerifyBanner />}
      <div className="min-h-0 flex-1">{booting ? <Booting offline={offline} /> : token ? <AppShell /> : <AuthScreen />}</div>
      <ContextMenuHost />
    </div>
  );
}

function Booting({ offline }: { offline: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-rail">
      <div className="animate-pulse">
        <Logo size={56} />
      </div>
      <div className="relative h-1 w-40 overflow-hidden rounded-full bg-raise">
        <div
          className="absolute inset-y-0 w-2/5 rounded-full"
          style={{
            background: 'linear-gradient(90deg, transparent, var(--color-accent), transparent)',
            animation: 'line-progress 1.2s ease-in-out infinite',
          }}
        />
      </div>
      <p className="text-sm text-muted">{offline ? 'Sem conexão. Tentando reconectar…' : 'Conectando…'}</p>
    </div>
  );
}
