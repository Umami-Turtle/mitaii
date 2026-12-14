/**
 * Word audio in Settings → Dictionaries (DICT-09): looking recordings up online (the learner's consent,
 * since words are sent), the order of the sources and which are on, and the learner's own URL sources
 * (as in Yomitan). Settings live under `storage.local.wordAudio` (lib/dictionaries/audio-settings.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { DEFAULT_WORD_AUDIO, loadWordAudio, moveSource, originPattern, updateWordAudio, watchWordAudio, type WordAudioSettings } from '../../../lib/dictionaries/audio-settings.ts';
import type { AudioSourceId, CustomAudioSource } from '../../../lib/dictionaries/audio-types.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';

const sourceName = (id: AudioSourceId) => t(`audio.source.${id}`);

export function WordAudioSection() {
  useT();
  const [settings, setSettings] = useState<WordAudioSettings>(DEFAULT_WORD_AUDIO);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [type, setType] = useState<CustomAudioSource['type']>('audio');
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    void loadWordAudio().then((s) => live && setSettings(s));
    const stop = watchWordAudio((s) => live && setSettings(s));
    return () => {
      live = false;
      stop();
    };
  }, []);

  const change = (f: (s: WordAudioSettings) => Partial<WordAudioSettings>) => void updateWordAudio(f).then(setSettings);

  async function addCustom() {
    setNote('');
    const origin = originPattern(url.trim());
    if (!origin) {
      setNote(t('audio.settings.customBadUrl'));
      return;
    }
    // A list is read by the background, which needs the site's permission; asked while the click counts.
    if (type === 'json') {
      const granted = await browser.permissions.request({ origins: [origin] }).catch(() => false);
      if (!granted) {
        setNote(t('audio.settings.customDenied'));
        return;
      }
    }
    const source: CustomAudioSource = { id: `c${Date.now().toString(36)}`, name: name.trim() || t('audio.settings.customDefaultName'), url: url.trim(), type };
    change((s) => ({ custom: [...s.custom, source] }));
    setName('');
    setUrl('');
  }

  return (
    <>
      <h3>{t('dictSettings.audioTitle')}</h3>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('audio.settings.online')}</FieldLabel>
          <Switch checked={settings.online} onCheckedChange={(on) => change(() => ({ online: Boolean(on) }))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('audio.settings.onlineNote')}</FieldDescription>
      </Field>

      <h4 id="audio-order">{t('audio.settings.order')}</h4>
      <p className="section-note">{t('audio.settings.orderNote')}</p>
      <ol className="dictionary-list" aria-labelledby="audio-order">
        {settings.order.map((id, index) => {
          const title = sourceName(id);
          return (
            <li key={id} className="dictionary-row">
              <div className="dictionary-text">
                <b>{title}</b>
                <span className="section-note">{t(`audio.settings.about.${id}`)}</span>
              </div>
              <div className="dictionary-controls">
                <Switch checked={!settings.off.includes(id)} aria-label={t('audio.settings.use', { source: title })} onCheckedChange={(on) => change((s) => ({ off: on ? s.off.filter((x) => x !== id) : [...s.off, id] }))}>
                  <SwitchThumb />
                </Switch>
                <Button data-variant="ghost" aria-label={t('audio.settings.up', { source: title })} disabled={index === 0} focusableWhenDisabled onClick={() => change((s) => ({ order: moveSource(s.order, id, -1) }))}>
                  ↑
                </Button>
                <Button data-variant="ghost" aria-label={t('audio.settings.down', { source: title })} disabled={index === settings.order.length - 1} focusableWhenDisabled onClick={() => change((s) => ({ order: moveSource(s.order, id, 1) }))}>
                  ↓
                </Button>
              </div>
            </li>
          );
        })}
      </ol>

      <h4>{t('audio.settings.custom')}</h4>
      <p className="section-note">{t('audio.settings.customNote', { term: '{term}', reading: '{reading}', language: '{language}' })}</p>
      {settings.custom.length > 0 && (
        <ul className="site-list" aria-label={t('audio.settings.custom')}>
          {settings.custom.map((c) => (
            <li key={c.id} className="setting-row">
              <span>
                <b>{c.name}</b> <span className="section-note">{c.url}</span>
              </span>
              <Button data-variant="ghost" aria-label={t('audio.settings.customRemove', { name: c.name })} onClick={() => change((s) => ({ custom: s.custom.filter((x) => x.id !== c.id) }))}>
                {t('dictSettings.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="custom-audio">
        <Input value={name} aria-label={t('audio.settings.customName')} placeholder={t('audio.settings.customName')} onValueChange={setName} />
        <Input value={url} aria-label={t('audio.settings.customUrl')} placeholder="http://localhost:5050/?term={term}&reading={reading}" onValueChange={setUrl} spellCheck={false} />
        <Select value={type} onValueChange={(v) => v && setType(v as CustomAudioSource['type'])}>
          <SelectTrigger aria-label={t('audio.settings.customType')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="audio">{t('audio.settings.customTypeAudio')}</SelectItem>
            <SelectItem value="json">{t('audio.settings.customTypeJson')}</SelectItem>
          </SelectContent>
        </Select>
        <Button disabled={!url.trim()} onClick={() => void addCustom()}>
          {t('audio.settings.customAdd')}
        </Button>
      </div>
      {note && (
        <p className="section-note" role="alert">
          {note}
        </p>
      )}
      <p className="section-note">{t('audio.settings.forvo')}</p>
    </>
  );
}
