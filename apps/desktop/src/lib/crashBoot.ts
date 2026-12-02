/**
 * Roda no <head>, antes do app: se um pedaço do app (script ou estilo) não carrega, recarrega
 * uma vez e, se falhar de novo, abre a tela de erro do Line (public/erro.html) em vez de deixar
 * a tela parada em "Conectando…" ou a página padrão do navegador.
 *
 * window.__lineCrash() faz o mesmo e é usado pela tela de erro da interface (CrashScreen).
 */
export const CRASH_RELOAD_KEY = 'line:crash-reload';

export const crashBootScript = `(function(){var K='${CRASH_RELOAD_KEY}';function fail(){try{var t=Number(sessionStorage.getItem(K)||0);if(Date.now()-t>60000){sessionStorage.setItem(K,String(Date.now()));location.reload();return}}catch(e){}location.replace('/erro.html?motivo=carregar')}window.__lineCrash=fail;function chunk(r){return!!r&&(r.name==='ChunkLoadError'||/Loading (CSS )?chunk|dynamically imported module|Importing a module script failed/i.test(String(r.message||'')))}window.addEventListener('error',function(e){var t=e.target;if(t&&t!==window&&(t.tagName==='SCRIPT'||(t.tagName==='LINK'&&t.rel==='stylesheet'))){if(String(t.src||t.href||'').indexOf('/_next/')>=0)fail()}else if(chunk(e.error))fail()},true);window.addEventListener('unhandledrejection',function(e){if(chunk(e.reason))fail()})})();`;

/** O erro é de um pedaço do app que não baixou (deploy novo, conexão caiu no meio)? */
export function isChunkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; message?: unknown };
  return e.name === 'ChunkLoadError' || /Loading (CSS )?chunk|dynamically imported module|Importing a module script failed/i.test(String(e.message ?? ''));
}
