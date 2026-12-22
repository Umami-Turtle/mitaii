// @vitest-environment jsdom
/** W75 (DICT-25): "Report a mistake": the correction it writes, the links it offers, and the page. */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { complete, fixLine, issueUrl, reportPath, reportText, upstreamOf, type Report } from '../lib/dictionaries/report.ts';

const entry = { id: 7, headword: '電話', reading: 'din6 waa2', pos: [], keys: [], senses: [{ glosses: ['telephone'] }, { glosses: ['phone call', 'call'] }] };
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {}, removeListener: () => {} } },
    runtime: {
      sendMessage: async (m: { type: string; ids?: number[] }) => {
        if (m.type === 'entries') return { ok: true, value: m.ids?.[0] === 7 ? [entry] : [] };
        if (m.type === 'packs:sources') return { ok: true, value: [{ lang: 'yue', version: '2026-12-22+abc', sources: [{ name: 'CC-Canto, by Pleco' }], glosses: [] }] };
        return { ok: true, value: null };
      },
    },
    i18n: { getUILanguage: () => 'en' },
  },
}));
const { ReportPage } = await import('../entrypoints/report/ReportPage.tsx');

afterEach(cleanup);
const report: Report = { lang: 'yue', kind: 'meaning', headword: '電話', reading: 'din6 waa2', from: 'telephone', to: 'phone;\n  telephone', why: 'native speaker', version: 'v1' };

describe('the correction', () => {
  it('is a line the pack builder reads', () => {
    expect(fixLine(report)).toBe('電話\tdin6 waa2\tmeaning\ttelephone\tphone; telephone');
    expect(fixLine({ ...report, kind: 'missing' })).toBe('電話\tdin6 waa2\tmeaning\t\tphone; telephone');
    expect(fixLine({ ...report, kind: 'remove' })).toBe('電話\tdin6 waa2\tremove\t\t');
    expect(fixLine({ ...report, kind: 'other' })).toBeUndefined();
  });

  it('is asked for in full before it can be sent', () => {
    expect(complete(report)).toBe(true);
    expect(complete({ ...report, to: ' telephone ' })).toBe(false);
    expect(complete({ ...report, to: '' })).toBe(false);
    expect(complete({ ...report, kind: 'remove', to: '' })).toBe(true);
  });

  it('fits into an address, however long the text', () => {
    const url = new URL(issueUrl(report));
    expect(url.origin + url.pathname).toBe('https://github.com/Umami-Turtle/mitaii/issues/new');
    expect(url.searchParams.get('body')).toBe(reportText(report));
    expect(issueUrl({ ...report, to: '話'.repeat(5000) }).length).toBeLessThanOrEqual(7500);
  });

  it('names the open dictionaries the entry can be corrected in', () => {
    expect(upstreamOf('de', [{ name: 'English Wiktionary via kaikki.org' }], 'Hund')).toEqual([{ name: 'Wiktionary', url: 'https://en.wiktionary.org/wiki/Hund' }]);
    expect(upstreamOf('zh', [{ name: 'CC-CEDICT' }], '好').map((u) => u.name)).toEqual(['CC-CEDICT']);
    expect(upstreamOf('yue', [{ name: 'CC-Canto, by Pleco' }], '好')).toEqual([]);
  });
});

describe('the page', () => {
  const link = () => screen.queryByRole('link', { name: 'Send to mitaii' }) as HTMLAnchorElement | null;

  it('starts from what the entry says, and offers the report once it says something else', async () => {
    const user = userEvent.setup();
    render(<ReportPage search={reportPath('yue', 7, '電話').split('?')[1]} />);
    const should = await screen.findByLabelText<HTMLTextAreaElement>('What should it say?');
    expect(should.value).toBe('telephone');
    expect(link()).toBeNull();
    await user.clear(should);
    await user.type(should, 'phone');
    await waitFor(() => expect(link()).not.toBeNull());
    expect(new URL(link()!.href).searchParams.get('body')).toContain('電話\tdin6 waa2\tmeaning\ttelephone\tphone');
    expect(screen.getByText(/Dictionary: 2026-12-22\+abc/)).toBeTruthy();
  });

  it('says so when there is no entry', async () => {
    render(<ReportPage search="lang=yue&id=99" />);
    expect((await screen.findByRole('status')).textContent).toContain('no dictionary entry');
  });
});
