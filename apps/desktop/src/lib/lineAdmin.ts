import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PATCH_NOTES } from '@/lib/patchNotes';

/** A conta é administradora do Line (a resposta das Novidades já diz isso). Pergunta uma vez só. */
let lineAdmin: Promise<boolean> | null = null;

export function useLineAdmin() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (!PATCH_NOTES[0]) return;
    lineAdmin ??= api.patchNote(PATCH_NOTES[0].id).then((d) => !!d.admin, () => {
      lineAdmin = null;
      return false;
    });
    let alive = true;
    void lineAdmin.then((v) => alive && setAdmin(v));
    return () => {
      alive = false;
    };
  }, []);
  return admin;
}
