import { describe, expect, it } from 'vitest';
import { isWhole, languageOf } from './language.ts';

describe('the text of another program', () => {
  it('is in the language it is written in, among those the learner learns', () => {
    expect(languageOf('错误', 'de', ['de', 'zh'])).toBe('zh');
    expect(languageOf('まちがい', 'de', ['de', 'ja'])).toBe('ja');
    expect(languageOf('まちがい', 'de', ['de'])).toBe('de');
    expect(languageOf('Fehler', 'ja', ['ja', 'de', 'fr'])).toBe('de');
    expect(languageOf('Fehler', 'fr', ['fr', 'de'])).toBe('fr');
    expect(languageOf('ошибка', 'de', ['de', 'ru'])).toBe('ru');
    expect(languageOf('Ich habe gestern nicht gewusst, dass das ein Fehler ist.', 'ja', ['ja', 'de'])).toBe('de');
    expect(languageOf('123', 'de', ['de', 'ja'])).toBe('de');
  });
  it('is one word when nothing but marks is left over', () => {
    expect(isWhole('„Fehler“,', [[1, 7]])).toBe(true);
    expect(isWhole('steht … auf', [[0, 5], [8, 11]])).toBe(true);
    expect(isWhole('ein Fehler', [[4, 10]])).toBe(false);
  });
});
