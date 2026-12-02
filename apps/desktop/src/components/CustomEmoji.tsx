'use client';

import { emojiImageUrl, parseEmojiToken, playEmojiSound, useCustomEmoji } from '@/lib/customEmojis';
import { EMOJI_FONT } from './EmojiPicker';
import { cx } from './ui';

/**
 * Emoji personalizado (`<:nome:id>`) como imagem. Se ele tiver som, um clique toca só para quem
 * clicou. Emoji que foi excluído aparece como `:nome:`.
 */
export function CustomEmojiImg({ id, name, size = 22, className, playable = true }: { id: string; name: string; size?: number; className?: string; playable?: boolean }) {
  const e = useCustomEmoji(id);
  if (e === null) return <span className={className}>:{name}:</span>;
  const sound = playable && !!e?.soundUrl;
  const box = { width: size, height: size, minWidth: size };
  if (!e) return <span aria-label={`:${name}:`} className={cx('inline-block align-[-0.3em]', className)} style={box} />;
  return (
    <img
      src={emojiImageUrl(e)}
      alt={`:${e.name}:`}
      title={sound ? `:${e.name}: · clique para ouvir` : `:${e.name}:`}
      draggable={false}
      loading="lazy"
      onClick={
        sound
          ? (ev) => {
              ev.stopPropagation();
              playEmojiSound(e);
            }
          : undefined
      }
      className={cx('inline-block object-contain align-[-0.3em]', sound && 'cursor-pointer', className)}
      style={box}
    />
  );
}

/** Um emoji qualquer de reação: Unicode com a fonte colorida, ou personalizado como imagem. */
export function EmojiGlyph({ emoji, size = 18, className, playable = false }: { emoji: string; size?: number; className?: string; playable?: boolean }) {
  const t = parseEmojiToken(emoji);
  if (t) return <CustomEmojiImg id={t.id} name={t.name} size={size} className={className} playable={playable} />;
  return (
    <span className={className} style={{ fontFamily: EMOJI_FONT }}>
      {emoji}
    </span>
  );
}
