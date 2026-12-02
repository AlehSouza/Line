'use client';

import { useEffect, useState } from 'react';
import { keepVoiceForUpdate } from '@/lib/voice';
import { Button, Modal } from './ui';

/** Instalador completo, para quando a atualização automática não consegue terminar. */
const INSTALLER_URL = 'https://useline.tech/updates/latest/Line-windows-setup.exe';

const CHECK_EVERY = 30 * 60 * 1000;

/** No app desktop: avisa quando há versão nova e instala com um clique (o app reinicia sozinho). */
export function UpdateBanner() {
  const [version, setVersion] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'installing' | 'error'>('idle');
  const [hidden, setHidden] = useState(false);
  const [detail, setDetail] = useState('');
  const [failed, setFailed] = useState<string | null>(null);

  // A última atualização não terminou de instalar (o app fechou e voltou na versão antiga).
  useEffect(() => {
    void window.line?.updates
      ?.failed?.()
      .then((v) => v && setFailed(v))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const updates = window.line?.updates;
    if (!updates) return;
    const check = () =>
      void updates
        .check()
        .then((v) => v && setVersion(v))
        .catch(() => {});
    check();
    const t = setInterval(check, CHECK_EVERY);
    return () => clearInterval(t);
  }, []);

  const notice = failed && <UpdateFailed version={failed} onClose={() => setFailed(null)} />;
  if (!version || hidden) return notice || null;

  const install = async () => {
    setState('installing');
    keepVoiceForUpdate();
    try {
      await window.line?.updates?.install();
    } catch (err) {
      // Mostra o motivo real (download, assinatura, instalador) para dar para corrigir.
      setDetail(err instanceof Error ? err.message : String(err ?? ''));
      setState('error');
    }
  };

  return (
    <>
      {notice}
      <div className="flex items-center justify-center gap-3 bg-online px-4 py-1.5 text-sm font-medium text-white">
        <span>
          {state === 'installing'
            ? 'Baixando e instalando a atualização. O Line vai reiniciar sozinho.'
            : state === 'error'
              ? `Não foi possível atualizar agora.${detail ? ` (${detail})` : ''}`
              : 'Atualização disponível, mantenha a boa experiência com seu aplicativo atualizado.'}
        </span>
        {state !== 'installing' && (
          <button onClick={install} className="rounded bg-black/20 px-2.5 py-0.5 font-semibold hover:bg-black/30">
            {state === 'error' ? 'Tentar de novo' : 'Atualizar'}
          </button>
        )}
        {state !== 'installing' && (
          <button onClick={() => setHidden(true)} className="opacity-80 hover:opacity-100" title="Depois">
            Depois
          </button>
        )}
      </div>
    </>
  );
}

/** Aviso de quando a atualização não terminou: dá para tentar de novo ou baixar o instalador completo. */
function UpdateFailed({ version, onClose }: { version: string; onClose: () => void }) {
  const isWindows = window.line?.platform === 'win32';
  return (
    <Modal
      title="A atualização não terminou"
      subtitle={`A versão ${version} foi baixada, mas não conseguiu ser instalada. O Line continua funcionando na versão de antes.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Depois
          </Button>
          {isWindows && (
            <Button
              variant="subtle"
              onClick={() => {
                window.open(INSTALLER_URL, '_blank');
                onClose();
              }}
            >
              Baixar instalador
            </Button>
          )}
          <Button
            onClick={() => {
              onClose();
              void updateApp();
            }}
          >
            Tentar de novo
          </Button>
        </>
      }
    >
      <p className="text-sm text-soft">
        {isWindows
          ? 'Tente de novo agora. Se não der certo, baixe o instalador e abra: ele atualiza o Line por cima, sem perder sua conta e suas configurações.'
          : 'Tente de novo agora. Se continuar sem atualizar, baixe a versão nova no site do Line.'}
      </p>
      {window.line?.updates?.openLogs && (
        <button onClick={() => void window.line?.updates?.openLogs?.()} className="mt-3 text-sm font-medium text-accent hover:underline">
          Abrir o registro do aplicativo
        </button>
      )}
    </Modal>
  );
}

/**
 * Atualiza o app: no desktop abre a janelinha de atualização; no navegador recarrega a página
 * (o app web novo já está publicado no servidor).
 */
export async function updateApp() {
  const updates = typeof window !== 'undefined' ? window.line?.updates : undefined;
  keepVoiceForUpdate();
  if (!updates) return window.location.reload();
  try {
    if (!(await updates.check())) return window.location.reload();
    if (updates.run) await updates.run();
    else await updates.install();
  } catch {
    window.location.reload();
  }
}

/** Mostrado no lugar de um conteúdo que esta versão do app não sabe exibir. */
export function UpdateRequired() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="my-1 flex max-w-md items-center gap-3 rounded-lg border border-edge bg-raise px-3 py-2.5">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0 text-accent"
      >
        <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
        <path d="M21 3v5h-5" />
      </svg>
      <span className="flex-1 text-sm text-soft">Você precisa atualizar o seu aplicativo para interagir com isso.</span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await updateApp();
          setBusy(false);
        }}
        className="shrink-0 rounded-md bg-accent px-3 py-1 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
      >
        {busy ? 'Atualizando…' : 'Atualizar'}
      </button>
    </div>
  );
}
