/**
 * For pages that speak (the beginner primer, ONB-03) on a device without a voice for the language:
 * says whether mitaii's built-in voice will speak instead, or where to download it.
 */
import { useEffect, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { callModule, type ModuleMessage } from '../modules/types.ts';
import type { TtsStatus } from './handler.ts';

export function BuiltInVoiceNote({ lang, className = 'muted', call = callModule }: { lang: string; className?: string; call?: (message: ModuleMessage) => Promise<unknown> }) {
  const t = useT();
  const [installed, setInstalled] = useState<boolean | undefined>();
  useEffect(() => {
    let live = true;
    call({ type: 'tts:status' })
      .then((s) => live && setInstalled((s as TtsStatus).voices.some((v) => v.lang === lang && v.installed)))
      .catch(() => live && setInstalled(false));
    return () => {
      live = false;
    };
  }, [lang, call]);
  if (installed === undefined) return null;
  return <p className={className}>{installed ? t('tts.primer.builtIn') : t('tts.primer.download')}</p>;
}
