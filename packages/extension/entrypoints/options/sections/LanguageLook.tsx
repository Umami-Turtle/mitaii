/**
 * W70 (UX-13): what one language has of its own beyond the switches of PerLanguage.tsx: the subtitle font (with
 * the textbook style for Japanese, Chinese and Korean, or a font installed on this computer), the text size,
 * automatic pausing and the wait before a word opens. Shown once a language is chosen; "same as all languages"
 * takes a value away again.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { useEffect, useState } from 'react';
import { languageName } from '../../../lib/i18n/format.ts';
import { getLocale } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { cleanFontName, fontsFor, fontStack } from '../../../lib/line-font.ts';
import { languageValues, setLanguageValue, SIZE_RANGE, watchingFor, type LanguageValues } from '../../../lib/per-language.ts';
import { modeSettings, type AutoPause, type LineStyle, type WatchSettings } from '../../../lib/watching.ts';

const SAME = 'same';
/** The language's name in itself: letters of its own to see the font by. */
const ownName = (lang: string) => new Intl.DisplayNames([lang], { type: 'language' }).of(lang) ?? languageName(lang);
/** A few words to see the font by. */
const SAMPLE: Record<string, string> = { ja: '直す・今日は雨です', zh: '直接 · 今天下雨', yue: '直接 · 今日落雨', ko: '오늘은 비가 와요', ru: 'Сегодня идёт дождь', uk: 'Сьогодні йде дощ', ar: 'اليوم ممطر', he: 'היום יורד גשם', th: 'วันนี้ฝนตก', el: 'Σήμερα βρέχει', hi: 'आज बारिश है' };

export function LanguageLook({ w, lang, change }: { w: WatchSettings; lang: string; change: (c: (w: WatchSettings) => WatchSettings) => void }) {
  const t = useT();
  const own = languageValues(w)[lang] ?? {};
  const now = watchingFor(w, lang);
  const set = <K extends keyof LanguageValues>(key: K, value: LanguageValues[K]) => change((cur) => setLanguageValue(cur, lang, key, value));
  const [name, setName] = useState(own.fontName ?? '');
  useEffect(() => setName(own.fontName ?? ''), [own.fontName, lang]);
  const fontName = (font: LineStyle['font']) => (font === 'textbook' ? t('comfortPages.font.textbook') : font === 'easyRead' ? t('watchToolsPages.font.easyRead') : t(`watching.font.${font}`));
  const pauseName = (v: AutoPause) => t(`watching.autoPause.${v}`);
  return (
    <>
      <Field className="setting-row">
        <div>
          <FieldLabel>{t('comfortPages.lang.font')}</FieldLabel>
          <FieldDescription>{t('comfortPages.lang.fontHint')}</FieldDescription>
        </div>
        <Select value={own.font ?? SAME} onValueChange={(v) => v && set('font', v === SAME ? undefined : (v as LineStyle['font']))}>
          <SelectTrigger aria-label={t('comfortPages.lang.font')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SAME}>{t('comfortPages.lang.same', { value: fontName(w.line.font) })}</SelectItem>
            {fontsFor(lang).map((font) => (
              <SelectItem key={font} value={font}>
                {fontName(font)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="setting-row">
        <div>
          <FieldLabel>{t('comfortPages.lang.fontName')}</FieldLabel>
          <FieldDescription>{t('comfortPages.lang.fontNameHint')}</FieldDescription>
        </div>
        <Input className="font-name" value={name} placeholder={t('comfortPages.lang.fontNameNone')} onChange={(e) => setName(e.currentTarget.value)} onBlur={() => cleanFontName(name) !== (own.fontName ?? '') && set('fontName', cleanFontName(name) || undefined)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </Field>
      <p className="font-sample" lang={lang} style={{ fontFamily: fontStack(now.line, lang), fontSize: `${(now.line.size ?? 1) * 1.375}rem` }}>
        {SAMPLE[lang] ?? ownName(lang)}
      </p>
      <Field className="setting-slider">
        <Slider value={own.size ?? 1} min={SIZE_RANGE.min} max={SIZE_RANGE.max} step={0.05} format={{ style: 'percent' }} locale={getLocale()} onValueCommit={(v) => set('size', v === 1 ? undefined : (v as number))}>
          <div className="setting-row">
            <FieldLabel>{t('comfortPages.lang.size')}</FieldLabel>
            <SliderValue />
          </div>
          <FieldDescription>{t('comfortPages.lang.sizeHint')}</FieldDescription>
          <SliderControl>
            <SliderTrack>
              <SliderIndicator />
              <SliderThumb />
            </SliderTrack>
          </SliderControl>
        </Slider>
      </Field>
      <Field className="setting-row">
        <div>
          <FieldLabel>{t('comfortPages.lang.autoPause')}</FieldLabel>
          <FieldDescription>{t('watching.autoPauseHint')}</FieldDescription>
        </div>
        <Select value={own.autoPause ?? SAME} onValueChange={(v) => v && set('autoPause', v === SAME ? undefined : (v as AutoPause))}>
          <SelectTrigger aria-label={t('comfortPages.lang.autoPause')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SAME}>{t('comfortPages.lang.same', { value: pauseName(modeSettings(w).autoPause) })}</SelectItem>
            {(['off', 'unknown', 'every'] as const).map((v) => (
              <SelectItem key={v} value={v}>
                {pauseName(v)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="setting-slider">
        <Slider value={now.hoverDelayMs / 1000} min={0} max={0.6} step={0.05} format={{ style: 'unit', unit: 'second', maximumFractionDigits: 2 }} locale={getLocale()} onValueCommit={(v) => set('hoverDelayMs', Math.round((v as number) * 1000) === w.hoverDelayMs ? undefined : Math.round((v as number) * 1000))}>
          <div className="setting-row">
            <FieldLabel>{t('comfortPages.lang.hoverDelay')}</FieldLabel>
            <SliderValue />
          </div>
          <FieldDescription>{t('setup.hint.hoverDelay')}</FieldDescription>
          <SliderControl>
            <SliderTrack>
              <SliderIndicator />
              <SliderThumb />
            </SliderTrack>
          </SliderControl>
        </Slider>
      </Field>
    </>
  );
}
