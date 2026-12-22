/**
 * MINE-21 and ONB-06 (W51): Settings → Cards and Anki, the Anki part. Connects to AnkiConnect (the browser
 * asks for its address the first time), then per language: the deck and note type cards go to, what goes
 * into each field, whether new cards go as they are saved, a button for every card not in Anki yet; and the
 * decks whose words mitaii reads as known or learning (nothing is written back to Anki).
 */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { formatDate } from '../i18n/format.ts';
import { useT } from '../i18n/react.tsx';
import { SettingSwitch } from '../mining/MiningSettings.tsx';
import { callModule } from '../modules/types.ts';
import { Choice, LanguageChoice } from '../portability/ui/common.tsx';
import { loadSettings } from '../protocol.ts';
import { ANKI_ORIGIN, ANKI_PORT, type AnkiErrorKind } from './client.ts';
import { defaultMapping, FIELD_SOURCES, type FieldMapping, type FieldSource } from './mapping.ts';
import type { ReadResult } from './read.ts';
import type { SendResult } from './send.ts';
import type { TwoWayResult } from './two-way.ts';
import { loadAnkiSettings, parsePort, saveAnkiSettings, type AnkiReadSource, type AnkiSendTarget, type AnkiSettings } from './settings.ts';
import '../mining/mining.css';

interface Connection {
  version: number;
  decks: string[];
  models: string[];
}

/** A failed call's kind, from the "[kind] message" text the background sends. */
export function errorKind(error: unknown): { kind: AnkiErrorKind; message: string } {
  const text = error instanceof Error ? error.message : String(error);
  const m = /^\[(\w+)\] ([\s\S]*)$/.exec(text);
  return m ? { kind: m[1] as AnkiErrorKind, message: m[2]! } : { kind: 'anki', message: text };
}

/** The value of "Choose…" in a select (an empty string is no item value). */
const UNSET = '\u2063unset';
const orUnset = (v: string) => v || UNSET;
const unlessUnset = (v: string) => (v === UNSET ? '' : v);

const NO_TARGET: AnkiSendTarget = { deck: '', model: '', fields: {}, auto: false, tags: '' };
const NO_SOURCE: AnkiReadSource = { decks: [], field: '' };

export function AnkiSettingsPanel() {
  const t = useT();
  const [settings, setSettings] = useState<AnkiSettings>();
  const [lang, setLang] = useState('');
  const [conn, setConn] = useState<Connection>();
  const [problem, setProblem] = useState<{ kind: AnkiErrorKind; message: string }>();
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<string[]>([]);
  const [readFields, setReadFields] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [badPort, setBadPort] = useState(false);

  const connect = useCallback(async () => {
    setBusy(true);
    try {
      setConn(await callModule<Connection>({ type: 'anki:status' }));
      setProblem(undefined);
    } catch (e) {
      setConn(undefined);
      setProblem(errorKind(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadAnkiSettings().then(setSettings);
    void loadSettings().then((s) => setLang(s.targetLang));
    // Only look when the browser already lets mitaii reach Anki: asking is the learner's click.
    void browser.permissions
      .contains({ origins: [ANKI_ORIGIN] })
      .then((granted) => (granted ? connect() : undefined))
      .catch(() => {});
  }, [connect]);

  const target = (settings && lang && settings.send[lang]) || NO_TARGET;
  const source = (settings && lang && settings.read[lang]) || NO_SOURCE;

  // The chosen note type's fields, and the chosen decks' fields, once connected.
  useEffect(() => {
    if (!conn || !target.model) return setFields([]);
    void callModule<string[]>({ type: 'anki:fields', model: target.model }).then(setFields, (e) => setProblem(errorKind(e)));
  }, [conn, target.model]);
  useEffect(() => {
    if (!conn || !source.decks.length) return setReadFields([]);
    void callModule<string[]>({ type: 'anki:deckFields', decks: source.decks }).then(setReadFields, (e) => setProblem(errorKind(e)));
  }, [conn, source.decks.join('\n')]);

  if (!settings || !lang) return null;

  const saveKey = (key: string) => void saveAnkiSettings((s) => ({ ...s, key: key.trim() || undefined })).then(setSettings);
  const savePort = (text: string) => {
    const port = parsePort(text);
    setBadPort(port === null);
    if (port !== null) void saveAnkiSettings((s) => ({ ...s, port })).then(setSettings);
  };
  const saveTarget = (patch: Partial<AnkiSendTarget>) => void saveAnkiSettings((s) => ({ ...s, send: { ...s.send, [lang]: { ...NO_TARGET, ...s.send[lang], ...patch } } })).then(setSettings);
  const saveSource = (patch: Partial<AnkiReadSource>) => void saveAnkiSettings((s) => ({ ...s, read: { ...s.read, [lang]: { ...NO_SOURCE, ...s.read[lang], ...patch } } })).then(setSettings);

  const chooseModel = async (model: string) => {
    try {
      const names = await callModule<string[]>({ type: 'anki:fields', model });
      saveTarget({ model, fields: defaultMapping(names, lang) });
    } catch (e) {
      setProblem(errorKind(e));
    }
  };

  // The browser asks for Anki's address in the click itself, before anything else is awaited.
  const askBrowser = () => {
    void browser.permissions
      .request({ origins: [ANKI_ORIGIN] })
      .then((granted) => (granted ? connect() : setProblem({ kind: 'permission', message: '' })))
      .catch(() => setProblem({ kind: 'permission', message: '' }));
  };
  const askAnki = async () => {
    setBusy(true);
    try {
      const answer = await callModule<{ permission: string }>({ type: 'anki:permission' });
      if (answer.permission === 'granted') await connect();
      else setProblem({ kind: 'refused', message: '' });
    } catch (e) {
      setProblem(errorKind(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setStatus('');
    try {
      const r = await callModule<SendResult>({ type: 'anki:send', lang });
      setStatus(r.failed ? t('mining.anki.sentFailed', { sent: r.sent, failed: r.failed, error: r.error ?? '' }) : [t('mining.anki.sent', { count: r.sent }), r.duplicates > 0 && t('mining.anki.already', { count: r.duplicates })].filter(Boolean).join(' '));
    } catch (e) {
      setProblem(errorKind(e));
    } finally {
      setBusy(false);
    }
  };
  const read = async () => {
    setBusy(true);
    setStatus('');
    try {
      const r = await callModule<ReadResult>({ type: 'anki:read', lang });
      setStatus(t('mining.anki.readDone', { known: r.known, learning: r.learning, unmatched: r.unmatched }));
      setSettings(await loadAnkiSettings());
    } catch (e) {
      setProblem(errorKind(e));
    } finally {
      setBusy(false);
    }
  };

  const inStep = async () => {
    setBusy(true);
    setStatus('');
    try {
      const r = await callModule<TwoWayResult>({ type: 'anki:twoWay', lang });
      setStatus(t('anki.twoWayDone', { in: r.in, out: r.out, notes: r.notes }));
      setSettings(await loadAnkiSettings());
    } catch (e) {
      const failed = errorKind(e);
      if (failed.kind === 'anki') setStatus(t('anki.twoWayFailed', { error: failed.message }));
      else setProblem(failed);
    } finally {
      setBusy(false);
    }
  };

  const sourceName = (s: FieldSource) => t(`mining.anki.source.${s}`);
  const deckOptions = (conn?.decks ?? []).map((d) => ({ value: d, label: d }));
  const modelOptions = (conn?.models ?? []).map((m) => ({ value: m, label: m }));

  return (
    <section className="anki-panel" aria-labelledby="anki-title">
      <h3 id="anki-title">{t('mining.anki.title')}</h3>
      <p className="section-note">{t('mining.anki.intro')}</p>

      <div className="setting-list">
        <Field>
          <FieldLabel>{t('mining.anki.key')}</FieldLabel>
          <PasswordInput defaultValue={settings.key ?? ''} onValueChange={saveKey} autoComplete="off">
            <PasswordInputControl spellCheck={false} />
            <PasswordInputToggle aria-label={t('mining.anki.showKey')}>{(state) => (state.visible ? t('common.hide') : t('common.show'))}</PasswordInputToggle>
          </PasswordInput>
          <FieldDescription>{t('mining.anki.keyHint')}</FieldDescription>
        </Field>
        <Field invalid={badPort}>
          <FieldLabel>{t('anki.port')}</FieldLabel>
          <Input defaultValue={settings.port ? String(settings.port) : ''} onValueChange={savePort} inputMode="numeric" maxLength={5} placeholder={String(ANKI_PORT)} autoComplete="off" />
          <FieldDescription>{t('anki.portHint')}</FieldDescription>
          {badPort && <FieldError>{t('anki.portBad')}</FieldError>}
        </Field>
      </div>

      <div className="mining-actions">
        {!conn && (
          <Button onClick={problem?.kind === 'permission' || !problem ? askBrowser : () => void connect()} disabled={busy}>
            {t('mining.anki.connect')}
          </Button>
        )}
        {conn && (
          <Button data-variant="ghost" onClick={() => void connect()} disabled={busy}>
            {t('mining.anki.refresh')}
          </Button>
        )}
        {problem?.kind === 'refused' && (
          <Button onClick={() => void askAnki()} disabled={busy}>
            {t('mining.anki.askAnki')}
          </Button>
        )}
      </div>
      <p className="section-note" role="status">
        {conn ? t('mining.anki.connected', { version: conn.version, count: conn.decks.length }) : problem ? t(`mining.anki.error.${problem.kind}`, { message: problem.message }) : ''}
      </p>

      {conn && (
        <>
          <LanguageChoice value={lang} onChange={setLang} />

          <h4>{t('mining.anki.sendTitle')}</h4>
          <div className="setting-list">
            <Choice label={t('mining.anki.deck')} value={orUnset(target.deck)} options={[{ value: UNSET, label: t('mining.anki.choose') }, ...deckOptions]} onChange={(deck) => saveTarget({ deck: unlessUnset(deck) })} />
            <Choice label={t('mining.anki.model')} value={orUnset(target.model)} options={[{ value: UNSET, label: t('mining.anki.choose') }, ...modelOptions]} onChange={(model) => (model === UNSET ? saveTarget({ model: '', fields: {} }) : void chooseModel(model))} />
            {fields.length > 0 && (
              <fieldset className="anki-fields">
                <legend>{t('mining.anki.fieldsTitle')}</legend>
                {fields.map((name) => (
                  <Choice
                    key={name}
                    label={name}
                    value={target.fields[name] ?? 'none'}
                    options={FIELD_SOURCES.map((s) => ({ value: s, label: sourceName(s) }))}
                    onChange={(what) => saveTarget({ fields: { ...target.fields, [name]: what } satisfies FieldMapping })}
                  />
                ))}
              </fieldset>
            )}
            <SettingSwitch label={t('mining.anki.auto')} description={t('mining.anki.autoHint')} checked={target.auto} onChange={(auto) => saveTarget({ auto })} />
            <Field>
              <FieldLabel>{t('mining.anki.tags')}</FieldLabel>
              <Input defaultValue={target.tags} onValueChange={(tags) => saveTarget({ tags })} spellCheck={false} />
              <FieldDescription>{t('mining.anki.tagsHint')}</FieldDescription>
            </Field>
            <SettingSwitch label={t('anki.twoWay')} description={t('anki.twoWayHint')} checked={target.twoWay === true} onChange={(twoWay) => saveTarget({ twoWay })} />
          </div>
          <div className="mining-actions">
            <Button onClick={() => void send()} disabled={busy || !target.deck || !target.model}>
              {t('mining.anki.sendNow')}
            </Button>
            {target.twoWay && (
              <Button onClick={() => void inStep()} disabled={busy || !target.model}>
                {t('anki.twoWayNow')}
              </Button>
            )}
          </div>

          {target.twoWay && target.lastTwoWay && <p className="section-note">{t('anki.twoWayLast', { date: formatDate(target.lastTwoWay.at) })}</p>}

          <h4>{t('mining.anki.readTitle')}</h4>
          <p className="section-note">{t('mining.anki.readHint')}</p>
          <div className="setting-list">
            <fieldset className="anki-decks">
              <legend>{t('mining.anki.readDecks')}</legend>
              {conn.decks.map((deck) => (
                <label key={deck} data-slot="label">
                  <Checkbox
                    checked={source.decks.includes(deck)}
                    onCheckedChange={(on) => saveSource({ decks: on === true ? [...source.decks, deck] : source.decks.filter((d) => d !== deck) })}
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  {deck}
                </label>
              ))}
            </fieldset>
            {readFields.length > 0 && (
              <Choice
                label={t('mining.anki.readField')}
                value={orUnset(source.field)}
                options={[{ value: UNSET, label: t('mining.anki.choose') }, ...readFields.map((f) => ({ value: f, label: f }))]}
                onChange={(field) => saveSource({ field: unlessUnset(field) })}
              />
            )}
            {source.lastRead && <SettingSwitch label={t('anki.readAuto')} description={t('anki.readAutoHint')} checked={source.auto !== false} onChange={(auto) => saveSource({ auto })} />}
          </div>
          <div className="mining-actions">
            <Button onClick={() => void read()} disabled={busy || !source.decks.length || !source.field}>
              {t('mining.anki.readNow')}
            </Button>
          </div>
          {source.lastRead && source.lastResult && (
            <p className="section-note">{t('mining.anki.lastRead', { date: formatDate(source.lastRead), known: source.lastResult.known, learning: source.lastResult.learning })}</p>
          )}
        </>
      )}
      <p className="section-note" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
