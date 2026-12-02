'use client';

import { useEffect, useState } from 'react';
import { isChunkError } from '@/lib/crashBoot';
import { Logo } from './ui';

type Win = NonNullable<Window['line']>['window'];

/**
 * Tela de erro da interface: aparece quando alguma parte do app quebra, no lugar da página
 * em branco (ou em inglês) do navegador. Tem a própria barra de título, porque a do app
 * pode ter ido junto.
 */
export function CrashScreen({ error }: { error: unknown }) {
  const [win, setWin] = useState<Win>();
  const [reloading, setReloading] = useState(false);
  const [details, setDetails] = useState(false);

  useEffect(() => {
    console.error(error);
    setWin(window.line?.window);
    // Pedaço do app que não baixou: recarregar resolve (o script do <head> evita ficar em loop).
    if (isChunkError(error)) (window as { __lineCrash?: () => void }).__lineCrash?.();
  }, [error]);

  const reload = () => {
    setReloading(true);
    window.location.reload();
  };

  // Só a mensagem, sem endereços internos do app.
  const message = (error instanceof Error ? error.message : String(error ?? '')).replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '').trim();

  return (
    <div className="flex h-screen flex-col bg-main text-fg supports-[height:100dvh]:h-dvh">
      {win && (
        <div className="flex h-8 shrink-0 items-center bg-rail text-[13px] select-none">
          <div data-tauri-drag-region className="flex h-full flex-1 items-center justify-center font-semibold text-soft">
            Line
          </div>
          <WinButton title="Minimizar" onClick={win.minimize}>
            <path d="M1 5.5h9" />
          </WinButton>
          <WinButton title="Maximizar" onClick={() => void win.toggleMaximize()}>
            <rect x="1" y="1" width="9" height="9" />
          </WinButton>
          <WinButton title="Fechar" danger onClick={win.close}>
            <path d="m1 1 9 9M10 1l-9 9" />
          </WinButton>
        </div>
      )}
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="flex w-full max-w-[420px] flex-col items-center text-center">
          <div className="mb-5">
            <Logo size={64} />
          </div>
          <h1 className="mb-2 text-xl font-bold">Algo deu errado por aqui</h1>
          <p className="text-sm text-soft">O Line teve um problema para mostrar esta tela. Suas conversas estão a salvo: é só abrir de novo.</p>
          <button
            onClick={reload}
            disabled={reloading}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-[18px] py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong disabled:opacity-60"
          >
            {reloading && (
              <svg className="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                <path d="M21 12a9 9 0 1 1-6.2-8.56" />
              </svg>
            )}
            {reloading ? 'Abrindo…' : 'Tentar de novo'}
          </button>
          {message && (
            <div className="mt-4 w-full">
              <button onClick={() => setDetails((v) => !v)} className="text-xs text-muted hover:text-soft hover:underline">
                {details ? 'Esconder detalhes' : 'Ver detalhes'}
              </button>
              {details && (
                <p className="mt-2 max-h-28 overflow-auto rounded-lg bg-raise px-3 py-2 text-left font-mono text-xs break-words text-muted select-text">
                  {message}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function WinButton({ title, danger, onClick, children }: { title: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`flex h-full w-11 items-center justify-center text-muted ${danger ? 'hover:bg-[#e81123] hover:text-white' : 'hover:bg-hover hover:text-fg'}`}
    >
      <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1">
        {children}
      </svg>
    </button>
  );
}
