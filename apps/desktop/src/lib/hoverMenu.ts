import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Submenu que abre ao passar o mouse e não fecha no caminho até ele.
 *
 * Ao sair do item, o submenu espera um pouco antes de fechar: dá tempo de o mouse
 * atravessar na diagonal (passando por cima de outros itens) até a lista. Se o mouse
 * voltar ao item ou entrar no submenu (que fica dentro do mesmo elemento), o
 * fechamento é cancelado.
 */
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
  const onMouseEnter = useCallback(() => setOpen(true), [setOpen]);
  const onMouseLeave = useCallback(() => {
    cancel();
    timer.current = setTimeout(() => {
      timer.current = null;
      setOpenState(false);
    }, closeDelay);
  }, [cancel, closeDelay]);
  useEffect(() => cancel, [cancel]);
  return { open, setOpen, onMouseEnter, onMouseLeave };
}
