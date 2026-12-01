'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useLine } from '@/lib/store';
import { showError, toast } from './Dialogs';

const HIDE_KEY = 'line:email-verify-hidden';

/**
 * Link do email de confirmação (.../app/?verify=TOKEN): confirma o endereço e limpa a URL.
 * Funciona logado ou não.
 */
export async function handleVerifyLink() {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const token = url.searchParams.get('verify');
  if (!token) return;
  url.searchParams.delete('verify');
  window.history.replaceState(null, '', url.toString());
  try {
    const { email } = await api.verifyEmail(token);
    toast(`Email ${email} confirmado. Sua conta está protegida.`);
  } catch (e) {
    showError(e);
  }
}

/** Faixa no topo para quem tem email cadastrado e ainda não confirmou. */
export function EmailVerifyBanner() {
  const me = useLine((s) => s.me);
  const [enabled, setEnabled] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(HIDE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');

  useEffect(() => {
    // Só aparece quando o servidor consegue mandar email.
    api
      .authConfig()
      .then((c) => setEnabled(!!c.passwordReset))
      .catch(() => {});
  }, []);

  if (!enabled || hidden || !me?.email || me.emailVerified !== false) return null;

  const resend = async () => {
    setState('sending');
    try {
      const r = await api.resendEmailVerification();
      if (r.verified) return setHidden(true);
      setState('sent');
    } catch (e) {
      setState('idle');
      showError(e);
    }
  };

  const later = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(HIDE_KEY, '1');
    } catch {}
  };

  return (
    <div className="flex items-center justify-center gap-3 bg-accent px-4 py-1.5 text-sm font-medium text-white">
      <span>
        {state === 'sent'
          ? `Enviamos um link para ${me.email}. Abra o email para confirmar.`
          : 'Confirme seu email para proteger sua conta e conseguir recuperar o acesso se precisar.'}
      </span>
      {state !== 'sent' && (
        <button
          onClick={resend}
          disabled={state === 'sending'}
          className="rounded bg-black/20 px-2.5 py-0.5 font-semibold hover:bg-black/30 disabled:opacity-60"
        >
          {state === 'sending' ? 'Enviando…' : 'Enviar link'}
        </button>
      )}
      <button onClick={later} className="opacity-80 hover:opacity-100" title="Depois">
        Depois
      </button>
    </div>
  );
}
