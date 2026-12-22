/**
 * Dictionary settings: the dictionaries the word panel shows and their order (DICT-03), importing
 * Yomitan dictionaries (DICT-05), word audio (DICT-09) and lookup on ordinary web pages (DICT-14).
 * Imported dictionaries live in their own database (lib/dictionaries/store.ts); the choices here in
 * `storage.local.dictionaries` (lib/dictionaries/settings.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger, formatFileSize } from '@ui-sdk/react/file-input';
import { Input } from '@ui-sdk/react/input';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { importFiles, type ImportProgress } from '../../../lib/dictionaries/importer.ts';
import {
  DEFAULT_DICTIONARY_SETTINGS,
  loadDictionarySettings,
  moveInOrder,
  orderFor,
  updateDictionarySettings,
  watchDictionarySettings,
  type DictionarySettings,
  type LookupModifier,
} from '../../../lib/dictionaries/settings.ts';
import { deleteDictionary, listDictionaries, updateDictionary } from '../../../lib/dictionaries/store.ts';
import { PACK_ID, type DictionaryInfo } from '../../../lib/dictionaries/types.ts';
import { formatPercent, languageName } from '../../../lib/i18n/format.ts';
import { getLocale, t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings } from '../../../lib/protocol.ts';
import { send } from '../../../lib/protocol.ts'; // W47
import { WordAudioSection } from './DictionariesAudio.tsx';
import { LanguagePacks } from './LanguagePacks.tsx';
import { VoicesSettings } from '../../../lib/tts/VoicesSettings.tsx';
import { DictionaryLinks } from './DictionaryLinks.tsx'; // W45 (DICT-20)
import { hasSites } from '../../../lib/desktop.ts'; // W84
import './Dictionaries.css';

/** What a dictionary holds: "12,345 entries · frequency · pitch accent". */
function kinds(d: DictionaryInfo): string {
  return [
    d.counts.terms && t('dictSettings.entries', { count: d.counts.terms }),
    d.has.freq && t('dictSettings.frequency'),
    d.has.pitch && t('dictSettings.pitch'),
    d.has.ipa && t('dictSettings.ipa'),
    d.counts.kanji && t('dictSettings.characters', { count: d.counts.kanji }),
  ]
    .filter(Boolean)
    .join(t('common.separator'));
}

/** The import language choice that lets the dictionary's index (or its words) decide. */
const AUTO = 'auto';

const MODIFIERS: LookupModifier[] = ['Shift', 'Alt', 'Control', 'Meta'];

function savingText(p: ImportProgress): string {
  return t('dictSettings.saving', { percent: formatPercent(Math.floor((100 * p.done) / Math.max(1, p.total)) / 100), entries: t('dictSettings.entries', { count: p.rows }) });
}

/** A host name from what the learner typed: a bare name, or an address. */
export function siteFrom(input: string): string | undefined {
  const text = input.trim().toLowerCase();
  if (!text) return undefined;
  try {
    const host = new URL(text.includes('://') ? text : `https://${text}`).hostname;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || host === 'localhost' ? host : undefined;
  } catch {
    return undefined;
  }
}

type ImportState = { phase: 'idle' } | { phase: 'running'; progress: ImportProgress; name: string } | { phase: 'done'; message: string } | { phase: 'error'; message: string };

/** W47: the languages whose built-in dictionary is installed (undefined while unknown: then every row shows). */
function usePackLanguages(langs: string[]): Set<string> | undefined {
  const [installed, setInstalled] = useState<Set<string>>();
  const key = langs.join(',');
  useEffect(() => {
    let live = true;
    void Promise.all(langs.map((lang) => send({ type: 'packStatus', lang }).then((s) => (s.state === 'ready' ? lang : undefined)))).then(
      (found) => live && setInstalled(new Set(found.filter((l): l is string => Boolean(l)))),
      () => live && setInstalled(undefined),
    );
    return () => {
      live = false;
    };
  }, [key]);
  return installed;
}

export function DictionariesSection() {
  useT();
  const [settings, setSettings] = useState<DictionarySettings>(DEFAULT_DICTIONARY_SETTINGS);
  const [dictionaries, setDictionaries] = useState<DictionaryInfo[]>([]);
  const [targetLang, setTargetLang] = useState('de');
  const [importLang, setImportLang] = useState<string>(AUTO);
  const [state, setState] = useState<ImportState>({ phase: 'idle' });
  const [busy, setBusy] = useState<string | undefined>();
  const [site, setSite] = useState('');
  const abort = useRef<AbortController | undefined>(undefined);
  /** What was just removed, said in a status line that takes the focus when no neighbour can (UX-03). */
  const [removed, setRemoved] = useState('');
  const removedNote = useRef<HTMLParagraphElement>(null);
  const focusAfter = useRef<HTMLElement | null | undefined>(undefined);

  const refresh = useCallback(async () => setDictionaries(await listDictionaries().catch(() => [])), []);

  useEffect(() => {
    void loadDictionarySettings().then(setSettings);
    void loadSettings().then((s) => setTargetLang(s.targetLang));
    void refresh();
    return watchDictionarySettings(setSettings);
  }, [refresh]);

  const change = (patch: (s: DictionarySettings) => Partial<DictionarySettings>) => {
    setSettings((s) => ({ ...s, ...patch(s) }));
    void updateDictionarySettings(patch);
  };

  const ready = dictionaries.filter((d) => d.status === 'ready');
  const langs = [...new Set([targetLang, ...ready.map((d) => d.lang)])];
  const packLangs = usePackLanguages(langs); // W47: no "Built-in dictionary" row for a language without its pack
  const languageOptions = [...new Set([...LANGUAGES.map((l) => l.code), ...langs])];

  async function onFiles(files: File[]) {
    const name = (files.find((f) => /\.(zip|ifo|dsl)$/i.test(f.name)) ?? files[0]!).name;
    const controller = new AbortController();
    abort.current = controller;
    setState({ phase: 'running', progress: { done: 0, total: 1, rows: 0 }, name });
    try {
      const info = await importFiles(files, {
        lang: importLang === AUTO ? undefined : importLang,
        fallbackLang: targetLang,
        signal: controller.signal,
        onProgress: (progress) => setState({ phase: 'running', progress, name }),
      });
      setState({ phase: 'done', message: t('dictSettings.imported', { title: info.title, kinds: kinds(info) || t('dictSettings.empty') }) });
    } catch (error) {
      setState({ phase: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      abort.current = undefined;
      await refresh();
    }
  }

  async function remove(d: DictionaryInfo, button?: HTMLElement) {
    setBusy(d.id);
    // The row goes away with the dictionary: the focus moves to the next row's first control (or the
    // one before), else to the status line.
    const row = button?.closest('li');
    const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
    focusAfter.current = neighbour?.querySelector<HTMLElement>('[role="switch"], [data-slot="button"]') ?? null;
    try {
      await deleteDictionary(d.id);
      change((s) => ({ order: s.order.filter((id) => id !== d.id), disabled: s.disabled.filter((id) => id !== d.id), collapsed: s.collapsed.filter((id) => id !== d.id) }));
      setRemoved(t('removals.dictionary', { title: d.title }));
    } catch (error) {
      focusAfter.current = undefined;
      setRemoved(t('removals.failed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(undefined);
      await refresh();
    }
  }
  useEffect(() => {
    if (focusAfter.current === undefined) return;
    const target = focusAfter.current;
    focusAfter.current = undefined;
    (target?.isConnected ? target : removedNote.current)?.focus();
  }, [dictionaries]);

  function addSite() {
    const host = siteFrom(site);
    if (!host) return;
    change((s) => ({ alwaysOn: [...new Set([...s.alwaysOn, host])].sort() }));
    setSite('');
  }

  return (
    <div className="setting-list dictionaries">
      <LanguagePacks />
      <p className="section-note">{t('dictSettings.intro')}</p>
      <p className="section-note removed-note" role="status" tabIndex={-1} ref={removedNote}>
        {removed}
      </p>

      {langs.map((lang) => {
        const ids = orderFor(lang, dictionaries, settings).filter((id) => id !== PACK_ID || !packLangs || packLangs.has(lang)); // W47
        if (!ids.length) return null; // W47: nothing installed for this language yet
        return (
          <section key={lang} aria-labelledby={`dictionaries-${lang}`}>
            <h3 id={`dictionaries-${lang}`}>{languageName(lang)}</h3>
            <ol className="dictionary-list">
              {ids.map((id, index) => {
                const d = ready.find((x) => x.id === id);
                const title = id === PACK_ID ? t('dictSettings.pack') : (d?.title ?? id);
                const shown = !settings.disabled.includes(id);
                return (
                  <li key={id} className="dictionary-row">
                    <div className="dictionary-text">
                      <b>{title}</b>
                      <span className="section-note">
                        {id === PACK_ID
                          ? t('dictSettings.packNote')
                          : d && [kinds(d), d.revision && t('dictSettings.version', { version: d.revision }), formatFileSize(d.size, getLocale())].filter(Boolean).join(t('common.separator'))}
                      </span>
                      {d?.attribution && <span className="section-note">{d.attribution}</span>}
                    </div>
                    <div className="dictionary-controls">
                      <Switch checked={shown} aria-label={t('dictSettings.show', { title })} onCheckedChange={(on) => change((s) => ({ disabled: on ? s.disabled.filter((x) => x !== id) : [...s.disabled, id] }))}>
                        <SwitchThumb />
                      </Switch>
                      <Button data-variant="ghost" aria-label={t('dictSettings.moveUp', { title })} disabled={index === 0} focusableWhenDisabled onClick={() => change((s) => ({ order: moveInOrder(s.order, ids, id, -1) }))}>
                        ↑
                      </Button>
                      <Button data-variant="ghost" aria-label={t('dictSettings.moveDown', { title })} disabled={index === ids.length - 1} focusableWhenDisabled onClick={() => change((s) => ({ order: moveInOrder(s.order, ids, id, 1) }))}>
                        ↓
                      </Button>
                      {d && (
                        <>
                          <Select value={d.lang} onValueChange={(v) => v && void updateDictionary(d.id, { lang: String(v) }).then(refresh)}>
                            <SelectTrigger aria-label={t('dictSettings.language', { title })}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {languageOptions.map((code) => (
                                <SelectItem key={code} value={code}>
                                  {languageName(code)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button data-variant="ghost" aria-label={t('dictSettings.removeName', { title })} disabled={busy === d.id} focusableWhenDisabled onClick={(event) => void remove(d, event.currentTarget)}>
                            {busy === d.id ? t('dictSettings.removing') : t('dictSettings.remove')}
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}

      <h3>{t('dictSettings.importTitle')}</h3>
      <p className="section-note">{t('dictSettings.importNote')}</p>
      {/* W65 (DICT-06) */}
      <p className="section-note">{t('readMore.dictFormat.note')}</p>
      <Field className="setting-row">
        <FieldLabel>{t('dictSettings.importLanguage')}</FieldLabel>
        <Select value={importLang} onValueChange={(v) => v && setImportLang(String(v))}>
          <SelectTrigger aria-label={t('dictSettings.importLanguage')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO}>{t('dictSettings.autoLanguage')}</SelectItem>
            {languageOptions.map((code) => (
              <SelectItem key={code} value={code}>
                {languageName(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {state.phase === 'running' ? (
        <div className="import-progress">
          <Progress value={state.progress.done} max={Math.max(1, state.progress.total)} aria-label={t('dictSettings.importing', { name: state.name })} getValueLabel={() => savingText(state.progress)}>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
          <span className="section-note" role="status">
            {state.name}: {savingText(state.progress)}
          </span>
          <Button data-variant="ghost" onClick={() => abort.current?.abort()}>
            {t('dictSettings.cancel')}
          </Button>
        </div>
      ) : (
        <FileInput multiple accept=".zip,application/zip,.ifo,.idx,.dict,.dz,.gz,.syn,.dsl" onValueChange={(files) => files.length > 0 && void onFiles([...files])}>
          <FileInputDropzone className="drop">
            <span>{t('dictSettings.drop')}</span> <FileInputTrigger>{t('dictSettings.choose')}</FileInputTrigger>
          </FileInputDropzone>
        </FileInput>
      )}
      {(state.phase === 'done' || state.phase === 'error') && (
        <p className={`section-note ${state.phase === 'error' ? 'error' : ''}`} role={state.phase === 'error' ? 'alert' : 'status'}>
          {state.message}
        </p>
      )}

      <WordAudioSection />
      <VoicesSettings />

      {hasSites && (
        <>
      <h3>{t('dictSettings.pageTitle')}</h3>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('dictSettings.pageLookup')}</FieldLabel>
          <Switch checked={settings.pageLookup} onCheckedChange={(on) => change(() => ({ pageLookup: Boolean(on) }))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('dictSettings.pageNote')}</FieldDescription>
      </Field>
      <Field className="setting-row">
        <FieldLabel>{t('dictSettings.modifier')}</FieldLabel>
        <Select value={settings.modifier} disabled={!settings.pageLookup} onValueChange={(v) => v && change(() => ({ modifier: v as LookupModifier }))}>
          <SelectTrigger aria-label={t('dictSettings.modifier')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODIFIERS.map((m) => (
              <SelectItem key={m} value={m}>
                {t(`dictSettings.modifier.${m}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel>{t('dictSettings.alwaysOn')}</FieldLabel>
        <div className="setting-row">
          <Input
            value={site}
            aria-label={t('dictSettings.site')}
            placeholder="example.com"
            disabled={!settings.pageLookup}
            onValueChange={setSite}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addSite();
            }}
            spellCheck={false}
          />
          <Button disabled={!settings.pageLookup || !siteFrom(site)} onClick={addSite}>
            {t('dictSettings.addSite')}
          </Button>
        </div>
        <FieldDescription className="section-note">{t('dictSettings.alwaysOnNote')}</FieldDescription>
      </Field>
      {settings.alwaysOn.length > 0 && (
        <ul className="site-list" aria-label={t('dictSettings.alwaysOn')}>
          {settings.alwaysOn.map((host) => (
            <li key={host} className="setting-row">
              <span>{host}</span>
              <Button data-variant="ghost" aria-label={t('dictSettings.removeSite', { host })} onClick={() => change((s) => ({ alwaysOn: s.alwaysOn.filter((h) => h !== host) }))}>
                {t('dictSettings.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
        </>
      )}
      <DictionaryLinks />
    </div>
  );
}
