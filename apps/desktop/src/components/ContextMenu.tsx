'use client';

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { create } from 'zustand';
import { api } from '@/lib/api';
import { actions, displayNameIn, permsOf, topPosition, useLine } from '@/lib/store';
import { hasPerm, Perm } from '@line/shared';
import { joinVoice } from '@/lib/voice';
import { cx, Icons } from './ui';
import { fromTouch, useHoverSubmenu } from '@/lib/hoverMenu';
import { showError, toast } from './Dialogs';

/**
 * Menus do clique direito do Line. O menu nativo do navegador/WebView2 (Voltar, Recarregar,
 * Inspecionar...) fica desligado; cada lugar do app monta a própria lista de ações.
 * Em build de dev, Shift + clique direito ainda abre o menu nativo (para o "Inspecionar").
 */

export type MenuEntry =
  | {
      label: string;
      icon?: ReactNode;
      onClick: () => unknown;
      danger?: boolean;
      disabled?: boolean;
      /** Submenu ao passar o mouse (o item em si não faz nada ao clicar). */
      submenu?: () => ReactNode;
    }
  | 'sep'
  | null
  | false
  | ''
  | undefined;

type MenuState = { x: number; y: number; items: MenuEntry[] } | null;

const useMenu = create<{ menu: MenuState }>(() => ({ menu: null }));

const DEV = process.env.NODE_ENV === 'development';

/** Tem algum menu de clique direito aberto agora? (tooltips somem enquanto ele está aberto). */
export const useContextMenuOpen = () => useMenu((s) => !!s.menu);

/** Abre um menu do Line no lugar do clique. Use no onContextMenu de cada elemento. */
export function openContextMenu(e: ReactMouseEvent | MouseEvent, items: MenuEntry[]) {
  if (DEV && e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  const target = e.target as HTMLElement;
  const extra: MenuEntry[] = [...selectionItems(), ...linkItems(target)];
  const all = extra.length ? [...extra, 'sep' as const, ...items] : items;
  if (!clean(all).length) return;
  useMenu.setState({ menu: { x: e.clientX, y: e.clientY, items: all } });
}

/** Abre um menu do Line num ponto da tela (ex.: embaixo de um botão de 3 pontinhos). */
export function openMenuAt(at: { x: number; y: number }, items: MenuEntry[]) {
  if (!clean(items).length) return;
  useMenu.setState({ menu: { x: at.x, y: at.y, items } });
}

export function closeContextMenu() {
  useMenu.setState({ menu: null });
}

function clean(items: MenuEntry[]) {
  const out: Exclude<MenuEntry, null | false | '' | undefined>[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep' && (!out.length || out[out.length - 1] === 'sep')) continue;
    out.push(it);
  }
  while (out[out.length - 1] === 'sep') out.pop();
  return out;
}

const copy = (text: string) => navigator.clipboard.writeText(text).catch(() => {});

/** A área de transferência só aceita PNG: converte o que vier (jpg, webp, gif...). */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não deu para copiar a imagem.'))), 'image/png'));
}

async function fetchBlob(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Não deu para baixar a imagem.');
  return res.blob();
}

/** Itens do clique direito numa imagem: copiar, salvar e o link da mídia. */
export function imageMenuItems(url: string, filename: string): MenuEntry[] {
  const absolute = new URL(url, window.location.href).href;
  return [
    {
      label: 'Copiar imagem',
      icon: <Icons.Image size={15} />,
      onClick: async () => {
        try {
          const png = await toPng(await fetchBlob(absolute));
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
          toast('Imagem copiada.');
        } catch (e) {
          showError(e instanceof Error && e.message ? e : new Error('Não deu para copiar a imagem.'));
        }
      },
    },
    {
      label: 'Salvar imagem',
      icon: <Icons.Download size={15} />,
      onClick: async () => {
        try {
          const href = URL.createObjectURL(await fetchBlob(absolute));
          const a = document.createElement('a');
          a.href = href;
          a.download = filename || 'imagem';
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
        } catch (e) {
          showError(e);
        }
      },
    },
    'sep',
    { label: 'Copiar link de mídia', icon: <Icons.Link size={15} />, onClick: () => copy(absolute).then(() => toast('Link copiado.')) },
    { label: 'Abrir link de mídia', icon: <Icons.AppWindow size={15} />, onClick: () => window.open(absolute, '_blank', 'noopener') },
  ];
}

function selectionItems(): MenuEntry[] {
  const text = window.getSelection()?.toString();
  return text ? [{ label: 'Copiar', icon: <Icons.Copy size={15} />, onClick: () => copy(text) }] : [];
}

function linkItems(target: HTMLElement): MenuEntry[] {
  const a = target.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || !/^https?:/.test(a.href)) return [];
  return [
    { label: 'Abrir link', icon: <Icons.Link size={15} />, onClick: () => window.open(a.href, '_blank', 'noopener') },
    { label: 'Copiar link', icon: <Icons.Copy size={15} />, onClick: () => copy(a.href) },
  ];
}

function isEditable(el: HTMLElement | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement)
    return !el.readOnly && !el.disabled && /^(text|search|email|url|tel|password|number|)$/.test(el.type);
  return el.isContentEditable;
}

function textFieldItems(el: HTMLElement): MenuEntry[] {
  const field = el as HTMLInputElement | HTMLTextAreaElement;
  const hasSel =
    'selectionStart' in field && field.selectionStart !== null
      ? field.selectionStart !== field.selectionEnd
      : !!window.getSelection()?.toString();
  const isPassword = field instanceof HTMLInputElement && field.type === 'password';
  return [
    { label: 'Recortar', disabled: !hasSel || isPassword, onClick: () => document.execCommand('cut') },
    { label: 'Copiar', disabled: !hasSel || isPassword, onClick: () => document.execCommand('copy') },
    {
      label: 'Colar',
      onClick: async () => {
        el.focus();
        try {
          const text = await navigator.clipboard.readText();
          // insertText mantém o desfazer e avisa o React da mudança.
          if (text && !document.execCommand('insertText', false, text)) document.execCommand('paste');
        } catch {
          document.execCommand('paste');
        }
      },
    },
    'sep',
    {
      label: 'Selecionar tudo',
      onClick: () => {
        el.focus();
        if ('select' in field) field.select();
        else document.execCommand('selectAll');
      },
    },
  ];
}

/** Fica montado uma vez no app: desliga o menu nativo e desenha o menu aberto. */
export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);

  useEffect(() => {
    // Toque longo no celular abre o mesmo menu do clique direito. O iPhone não avisa o toque
    // longo como clique direito, então o Line dispara ele sozinho; o Android avisa (e aí o
    // Line só não repete). Mexer o dedo (rolar a tela) cancela.
    let timer = 0;
    let touch: { x: number; y: number; target: Element } | null = null;
    let native = false;
    let fired = false;
    const fieldOf = (el: Element | null) => el?.closest?.('input, textarea, [contenteditable="true"]') as HTMLElement | null;
    const cancel = () => {
      window.clearTimeout(timer);
      touch = null;
    };
    const onTouchStart = (e: TouchEvent) => {
      cancel();
      native = fired = false;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const target = e.target as Element;
      // Campo de texto segura o toque longo nativo (selecionar, colar).
      if (isEditable(fieldOf(target))) return;
      touch = { x: t.clientX, y: t.clientY, target };
      timer = window.setTimeout(() => {
        if (!touch || native) return;
        fired = true;
        const { x, y, target: el } = touch;
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
        navigator.vibrate?.(8);
      }, 520);
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (touch && t && Math.hypot(t.clientX - touch.x, t.clientY - touch.y) > 10) cancel();
    };
    const onTouchEnd = (e: TouchEvent) => {
      const opened = fired || native;
      cancel();
      // O dedo saindo depois do toque longo não pode virar um toque no item de baixo
      // (nem fechar o menu que acabou de abrir).
      if (opened && e.cancelable) e.preventDefault();
    };
    const onContext = (e: MouseEvent) => {
      if (touch && e.isTrusted) native = true;
      if (e.defaultPrevented || (DEV && e.shiftKey)) return;
      const target = e.target as HTMLElement;
      const field = fieldOf(target);
      // No celular, campo de texto fica com o menu do próprio sistema.
      if (isEditable(field) && window.matchMedia('(pointer: coarse)').matches) return;
      e.preventDefault();
      if (isEditable(field)) {
        useMenu.setState({ menu: { x: e.clientX, y: e.clientY, items: textFieldItems(field!) } });
        return;
      }
      const items = [...selectionItems(), ...linkItems(target)];
      useMenu.setState({ menu: items.length ? { x: e.clientX, y: e.clientY, items } : null });
    };
    document.addEventListener('contextmenu', onContext);
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true });
    document.addEventListener('touchcancel', cancel, { capture: true });
    return () => {
      cancel();
      document.removeEventListener('contextmenu', onContext);
      document.removeEventListener('touchstart', onTouchStart, { capture: true });
      document.removeEventListener('touchmove', onTouchMove, { capture: true });
      document.removeEventListener('touchend', onTouchEnd, { capture: true });
      document.removeEventListener('touchcancel', cancel, { capture: true });
    };
  }, []);

  if (!menu) return null;
  return (
    <>
      {/* No celular o menu sobe de baixo da tela; o fundo escurecido fecha ao tocar. */}
      <div className="fixed inset-0 z-[59] bg-black/50 md:hidden" />
      <MenuBox key={`${menu.x}:${menu.y}`} {...menu} />
    </>
  );
}

function MenuBox({ x, y, items }: { x: number; y: number; items: MenuEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const list = clean(items);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && closeContextMenu();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeContextMenu();
    const onBlur = () => closeContextMenu();
    // Rolar a lista do próprio menu (ou de um submenu) não fecha ele.
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && closeContextMenu();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, []);

  return (
    <div
      ref={ref}
      style={pos}
      role="menu"
      className="line-sheet fixed z-[60] min-w-52 max-w-72 space-y-0.5 rounded-lg border border-edge bg-rail p-1.5 text-sm shadow-2xl"
      onContextMenu={(e) => e.preventDefault()}
      // Não tira o foco do campo de texto (senão recortar/copiar perdem a seleção).
      onMouseDown={(e) => e.preventDefault()}
    >
      {list.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="mx-1.5 my-1 border-t border-edge" />
        ) : it.submenu ? (
          <SubmenuItem key={i} label={it.label} render={it.submenu} />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              closeContextMenu();
              Promise.resolve()
                .then(it.onClick)
                .catch(showError);
            }}
            className={cx(
              'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left font-medium disabled:pointer-events-none disabled:opacity-40',
              it.danger ? 'text-danger hover:bg-danger hover:text-white' : 'text-soft hover:bg-accent hover:text-on-accent',
            )}
          >
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.icon && <span className="shrink-0 opacity-80">{it.icon}</span>}
          </button>
        ),
      )}
    </div>
  );
}

/** Item com submenu: abre ao lado (à esquerda quando não cabe à direita). */
function SubmenuItem({ label, render }: { label: string; render: () => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { open, setOpen, onMouseLeave } = useHoverSubmenu();
  const [left, setLeft] = useState(false);
  const [top, setTop] = useState(0);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setLeft(r.right + 250 > window.innerWidth);
    setTop(0);
    setOpen(true);
  };
  // Alinha o submenu com o item; só sobe o quanto precisar para caber na tela.
  useLayoutEffect(() => {
    if (!open || !panel.current || !ref.current) return;
    const item = ref.current.getBoundingClientRect();
    const h = panel.current.offsetHeight;
    const overflow = item.top + h - (window.innerHeight - 8);
    setTop(overflow > 0 ? -Math.min(overflow, item.top - 8) : 0);
  }, [open]);
  return (
    <div ref={ref} className="relative" onMouseEnter={() => !fromTouch() && show()} onMouseLeave={onMouseLeave}>
      <button
        role="menuitem"
        onClick={() => (open ? setOpen(false) : show())}
        className={cx(
          'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left font-medium',
          open ? 'bg-accent text-on-accent' : 'text-soft hover:bg-accent hover:text-on-accent',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <Icons.ChevronRight size={15} className="shrink-0 opacity-80" />
      </button>
      {open && (
        // O padding faz a ponte entre o item e o submenu: o mouse passa sem fechar.
        <div ref={panel} className={cx('line-sub absolute z-[61] w-60', left ? 'right-full pr-2' : 'left-full pl-2')} style={{ top: top - 6 }}>
          <div className="max-h-80 overflow-y-auto rounded-lg border border-edge bg-rail p-1.5 shadow-2xl">{render()}</div>
        </div>
      )}
    </div>
  );
}

/** Submenu "Cargos" do membro: todos os cargos com caixinha para dar/tirar. */
export function RolesSubmenu({ serverId, userId }: { serverId: string; userId: string }) {
  const roles = useLine((s) => s.roles[serverId]);
  const member = useLine((s) => s.members[serverId]?.[userId]);
  const myTop = useLine((s) => topPosition(s, serverId, s.me?.id));
  const [busy, setBusy] = useState<string | null>(null);
  if (!roles || !member) return null;
  const list = roles.filter((r) => r.id !== serverId).sort((a, b) => b.position - a.position);
  if (!list.length) return <p className="px-2.5 py-1.5 text-muted">Nenhum cargo.</p>;
  return (
    <>
      {list.map((r) => {
        const on = member.roleIds.includes(r.id);
        const can = r.position < myTop && busy !== r.id;
        return (
          <button
            key={r.id}
            disabled={!can}
            onClick={async () => {
              setBusy(r.id);
              try {
                actions.upsertMember(await api.setMemberRole(serverId, userId, r.id, !on));
              } catch (e) {
                showError(e);
              } finally {
                setBusy(null);
              }
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left font-medium text-soft hover:bg-hover hover:text-fg disabled:opacity-40"
          >
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color ?? '#99aab5' }} />
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <span className={cx('flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border', on ? 'border-accent bg-accent text-on-accent' : 'border-soft/60')}>
              {on && <Icons.Check size={13} />}
            </span>
          </button>
        );
      })}
    </>
  );
}

// ---------- menus prontos ----------

const id = (label: string, value: string): MenuEntry => ({
  label,
  icon: <Icons.Copy size={15} />,
  onClick: () => copy(value),
});

/** Menu de um usuário (lista de membros, autor de mensagem, DMs). */
export function userMenu(userId: string, at: { x: number; y: number }, serverId?: string | null): MenuEntry[] {
  const s = useLine.getState();
  const user = s.users[userId];
  const isMe = s.me?.id === userId;
  // Bot (ex.: música): sem DM, chamada, amizade nem ID.
  const isBot = !!user?.bot;
  const friend = s.friends[userId];
  const openDm = async () => {
    const dm = await api.openDm([userId]);
    actions.upsertChannel(dm);
    actions.goHome(dm.id);
    return dm;
  };
  return [
    { label: 'Perfil', icon: <Icons.User size={15} />, onClick: () => actions.openModal({ kind: 'full-profile', userId, serverId }) },
    user && {
      label: 'Mencionar',
      icon: <Icons.AtSign size={15} />,
      onClick: () => window.dispatchEvent(new CustomEvent('line:mention', { detail: `@${isBot ? displayNameIn(s, serverId, user.id) : user.username} ` })),
    },
    !isMe && !isBot && { label: 'Mensagem', icon: <Icons.Message size={15} />, onClick: openDm },
    !isMe && !isBot && {
      label: 'Iniciar chamada',
      icon: <Icons.Phone size={15} />,
      onClick: async () => joinVoice((await openDm()).id),
    },
    !isMe && !isBot && user && friend?.state !== 'friends' && friend?.state !== 'blocked' && friend?.state !== 'outgoing' && {
      label: friend?.state === 'incoming' ? 'Aceitar amizade' : 'Adicionar amigo',
      icon: <Icons.UserPlus size={15} />,
      onClick: () => (friend?.state === 'incoming' ? api.acceptFriend(userId) : api.addFriend(user.username)),
    },
    serverId &&
      (hasPerm(permsOf(s, serverId, s.me?.id), Perm.ManageNicknames) ||
        (isMe && hasPerm(permsOf(s, serverId, s.me?.id), Perm.ChangeNickname))) && {
      label: 'Alterar apelido',
      icon: <Icons.Edit size={15} />,
      onClick: () => actions.openModal({ kind: 'nickname', serverId, userId }),
    },
    serverId &&
      s.members[serverId]?.[userId] &&
      hasPerm(permsOf(s, serverId, s.me?.id), Perm.ManageRoles) && {
      label: 'Cargos',
      onClick: () => {},
      submenu: () => <RolesSubmenu serverId={serverId} userId={userId} />,
    },
    !isBot && 'sep',
    !isBot && id('Copiar ID do usuário', userId),
    !isMe && !isBot && {
      label: 'Denunciar usuário',
      icon: <Icons.Flag size={15} />,
      danger: true,
      onClick: () => actions.openModal({ kind: 'report', target: { userId } }),
    },
  ];
}
