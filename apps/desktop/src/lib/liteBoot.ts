/** Otimização do Cliente (lib/lite.ts). Sem imports: o layout usa no servidor. */
export const LITE_KEY = 'line.lite';

/** Cada parte da otimização vira a classe `line-lite-<parte>` no <html>. */
export const LITE_PARTS = ['anim', 'trans', 'blur', 'gifs', 'sound', 'thumbs'] as const;

/** Script que roda antes do React, para o modo leve valer desde o primeiro quadro. */
export const liteBootScript = `try{var v=localStorage.getItem('${LITE_KEY}');if(v){var o=v==='1'?null:JSON.parse(v),d=document.documentElement.classList;${JSON.stringify(LITE_PARTS)}.forEach(function(k){if(!o||o[k])d.add('line-lite-'+k)})}}catch(e){}`;
