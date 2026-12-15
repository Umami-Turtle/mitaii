/**
 * Which voices' use terms the learner accepted (catalog `terms`), under their own `storage.local`
 * key (`ttsTerms`: voice id → time accepted). Settings asks for an explicit "I accept" before such a
 * voice downloads, and the download (lib/tts/download.ts) refuses without it.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import type { VoiceInfo, VoiceTerms } from './catalog.ts';

const KEY = 'ttsTerms';

export async function acceptedTerms(): Promise<Record<string, number>> {
  try {
    return ((await browser.storage.local.get(KEY))[KEY] as Record<string, number> | undefined) ?? {};
  } catch {
    return {};
  }
}

/** Whether the voice may be downloaded: it has no terms, or the learner accepted them. */
export async function termsAccepted(voice: Pick<VoiceInfo, 'id' | 'terms'>): Promise<boolean> {
  if (!voice.terms) return true;
  return Boolean((await acceptedTerms())[voice.id]);
}

/** Records (or withdraws) the learner's acceptance of a voice's terms. */
export async function setTermsAccepted(voiceId: string, accepted: boolean): Promise<void> {
  const all = await acceptedTerms();
  if (accepted) all[voiceId] = Date.now();
  else delete all[voiceId];
  await browser.storage.local.set({ [KEY]: all });
}

/** OpenRAIL-M's use restrictions (Attachment A of the licence), each in a few plain words. */
const OPENRAIL_RESTRICTIONS = [
  'voiceTerms.openrail.law',
  'voiceTerms.openrail.minors',
  'voiceTerms.openrail.false',
  'voiceTerms.openrail.personal',
  'voiceTerms.openrail.disclose',
  'voiceTerms.openrail.defame',
  'voiceTerms.openrail.impersonate',
  'voiceTerms.openrail.legal',
  'voiceTerms.openrail.discriminate',
  'voiceTerms.openrail.vulnerable',
  'voiceTerms.openrail.medical',
  'voiceTerms.openrail.justice',
] as const;

/** What the learner agrees to, in the interface language: a summary and, for OpenRAIL-M, the list. */
export function termsText(terms: VoiceTerms): { summary: string; points: string[] } {
  if (terms === 'non-commercial') return { summary: t('voiceTerms.nonCommercial'), points: [] };
  return { summary: t('voiceTerms.openrail'), points: OPENRAIL_RESTRICTIONS.map((key) => t(key)) };
}
