'use client';

import { CrashScreen } from '@/components/CrashScreen';

/** Algo quebrou dentro do app: mostra a tela de erro do Line. */
export default function AppError({ error }: { error: unknown }) {
  return <CrashScreen error={error} />;
}
