import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Submenu que abre ao passar o mouse e não fecha no caminho até ele.
 *
 * Ao sair do item, o submenu espera um pouco antes de fechar: dá tempo de o mouse
 * atravessar na diagonal (passando por cima de outros itens) até a lista. Se o mouse
 * voltar ao item ou entrar no submenu (que fica dentro do mesmo elemento), o
 * fechamento é cancelado.
 */
// No celular o toque também manda "mouse entrou" logo antes do clique: o submenu abriria
// e o clique fecharia na hora. Logo depois de um toque, só o clique conta.
let lastTouch = 0;
if (typeof document !== 'undefined')
  document.addEventListener('touchstart', () => (lastTouch = Date.now()), { passive: true, capture: true });
export const fromTouch = () => Date.now() - lastTouch < 1000;

export function useHoverSubmenu(closeDelay = 400) {
  const [open, setOpenState] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const setOpen = useCallback(
    (v: boolean | ((o: boolean) => boolean)) => {
      cancel();
      setOpenState(v);
    },
    [cancel],
  );
  const onMouseEnter = useCallback(() => !fromTouch() && setOpen(true), [setOpen]);
  const onMouseLeave = useCallback(() => {
    if (fromTouch()) return;
    cancel();
    timer.current = setTimeout(() => {
      timer.current = null;
      setOpenState(false);
    }, closeDelay);
  }, [cancel, closeDelay]);
  useEffect(() => cancel, [cancel]);
  return { open, setOpen, onMouseEnter, onMouseLeave };
}
