'use client';

import { useEffect } from 'react';
import './globals.css';
import { CrashScreen } from '@/components/CrashScreen';
import { THEME_KEY } from '@/lib/theme';

/** Quebrou até a base do app (fora da página): mesma tela de erro, no tema escolhido. */
export default function GlobalError({ error }: { error: unknown }) {
  useEffect(() => {
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (t && t !== 'padrao' && t !== 'personalizado') document.documentElement.setAttribute('data-theme', t);
    } catch {}
  }, []);

  return (
    <html lang="pt-BR">
      <body>
        <title>Line</title>
        <CrashScreen error={error} />
      </body>
    </html>
  );
}
