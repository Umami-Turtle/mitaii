import '../lib/problems/watch.ts'; // W74 (ENG-09)
import { noteProblem } from '../lib/problems/log.ts';
import { alignToReference, applyAlignment, classifyTokens, parseYouTubeJson3, type KnowledgeState, type ReadingHint } from '@mitaii/engine';
import { switchToNext } from '../lib/language-switch.ts'; // W56 (LANG-12)
import { loadDueCounts } from '../lib/review/badge.ts'; // W56
import { browser, type Browser } from 'wxt/browser';
import { dropLegacyDictionaries, knowledgeFor, recordEvents } from '../lib/db.ts';
import { analyzeLines, engineReady, entriesById, packStatus } from '../lib/languages.ts';
import { LANGUAGES, type AnalyzeResult, type Request, type Responses } from '../lib/protocol.ts';
import { answer, cardView, mine, openReviews, reviewCounts, reviewQueue, suspendCard, undoAnswer, unmine } from '../lib/reviews.ts';
import { forgetTab, openManager, updateSession, watchLeavingTabs, watchManagerWindows } from '../lib/session-registry.ts';
import { ALL_HOSTS, migrateSites, originPattern, siteActive, startInGrantedTabs, syncSites, updateSites } from '../lib/sites.ts';
import { downloadSubtitle, identifyToSources, searchSubtitles } from '../lib/sources/search.ts';
import { parseSegments, parseText, readFile } from '../lib/subtitle-files.ts';
import { startDataSync } from '../lib/sync/handler.ts'; // W74 (DATA-04)
import { startAnkiUpkeep } from '../lib/anki-connect/handler.ts'; // W74 (ONB-10, ONB-13)
import { startProfiles } from '../lib/profiles/profiles.ts'; // W74 (DATA-12)
import { MODULE_HANDLERS } from '../lib/modules/index.ts';
import { startTabAudio, stopTabAudio, tabAudioStatus } from '../lib/capture/tab-audio.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import { startBackupSchedule } from '../lib/portability/backup-schedule.ts';
import { startCardUpkeep } from '../lib/review/upkeep.ts';
import { afterMined } from '../lib/mining/after-mine.ts'; // W51 (MINE-16, MINE-21)
import { startReaderMenu } from '../lib/reader/context-menu.ts'; // W52 (READ-20)
import { afterLookup, startKnowledgeUpkeep } from '../lib/knowledge/upkeep.ts'; // W54
import { watchAccess } from '../lib/access.ts'; // W70 (PLAT-20)
import { refreshSoon } from '../lib/review/badge.ts'; // W70
import { refreshProfilesIfDue } from '../lib/adapters/profiles/update.ts'; // W71 (PLAT-11)
import { dueKeysIn, nudgeForExposure } from '../lib/knowledge/due.ts'; // W54 (SRS-15, SRS-17)

async function analyze(lang: string, lines: string[], readings?: ReadingHint[][]): Promise<AnalyzeResult> {
  const tokens = await analyzeLines(lang, lines, readings);

  const keys = new Set<string>();
  for (const t of tokens.flat()) if (t.itemKey) keys.add(t.itemKey);
  // W54 (KNOW-16): an expression is an item of its own, with its own state.
  for (const t of tokens.flat()) if (t.expression?.itemKey) keys.add(t.expression.itemKey);
  const states: Record<string, KnowledgeState> = {};
  for (const [key, record] of await knowledgeFor(lang, [...keys])) states[key] = record.state;
  // W54 (SRS-15): words whose card is due today get a dot.
  const due = await dueKeysIn(lang, keys).catch(() => []);
  let classes: AnalyzeResult['classes'];
  try {
    classes = classifyTokens(tokens);
  } catch {
    // Classification is a refinement; the line works without it.
  }
  return { lines: tokens, states, classes, ...(due.length && { due }) };
}

async function handle(request: Request, sender: Browser.runtime.MessageSender): Promise<Responses[Request['type']]> {
  switch (request.type) {
    case 'analyze':
      return analyze(request.lang, request.lines, request.readings);
    case 'entries':
      return entriesById(request.lang, request.ids);
    case 'event':
      // W54: a lookup lends a little evidence to the line's other plain words (KNOW-08), and fails a due card met in the wild (SRS-16).
      if (request.event.type === 'lookup') afterLookup(request.lang, request.key, request.line, request.event.at);
      return (await recordEvents(request.lang, [request.key], request.event))[0]!;
    case 'exposures': {
      const records = await recordEvents(request.lang, request.keys, { type: 'exposure', at: Date.now() });
      void nudgeForExposure(request.lang, request.keys).catch(() => 0); // W54 (SRS-17)
      return Object.fromEntries(records.map((r) => [r.key, r.state]));
    }
    case 'markItems': {
      const records = await recordEvents(request.lang, request.keys, { type: 'mark', at: Date.now(), state: request.state });
      return Object.fromEntries(records.map((r) => [r.key, r.state]));
    }
    case 'alignSubtitles':
      await engineReady();
      {
        const alignment = alignToReference(request.cues, request.reference);
        return { alignment, cues: applyAlignment(request.cues, alignment) };
      }
    case 'packStatus':
      return packStatus(request.lang);
    case 'cues':
      await engineReady();
      return parseYouTubeJson3(request.body);
    case 'mine':
      // W51: a reader card gets its spoken sentence and cover (MINE-16); a new card goes to Anki when chosen (MINE-21).
      return mine(request.card).then(afterMined);
    case 'unmine':
      return unmine(request.undo);
    case 'reviewCounts':
      return reviewCounts(request.lang);
    case 'reviewQueue':
      return reviewQueue(request.lang, request.extraNew);
    case 'cardView':
      return cardView(request.id);
    case 'answer':
      return answer(request.id, request.rating);
    case 'undoAnswer':
      return undoAnswer(request.logId);
    case 'suspendCard':
      return suspendCard(request.id, request.suspended);
    case 'openReviews':
      return openReviews();
    case 'readSubtitleFile':
      await engineReady();
      return readFile(request.base64, request.name);
    case 'parseSubtitles':
      await engineReady();
      return parseText(request.text, request.name);
    case 'parseSegments':
      await engineReady();
      return parseSegments(request.segments);
    case 'sessionUpdate':
      if (sender.tab?.id != null) await updateSession(sender.tab.id, sender.frameId ?? 0, request.state);
      return null;
    case 'openSubtitleManager': {
      const tabId = request.tabId ?? sender.tab?.id;
      if (tabId == null) throw new Error('no tab to manage subtitles for');
      await openManager(tabId);
      return null;
    }
    case 'syncSites':
      return syncSites(request.tabId);
    case 'siteActive':
      void refreshProfilesIfDue(); // W71 (PLAT-11): a page with a video; asked at most once a day
      return siteActive(sender.tab?.url);
    case 'setSite': {
      const { host, on, everywhere } = request;
      await updateSites((c) => ({
        all: everywhere !== undefined ? everywhere && on : c.all,
        hosts: !host ? c.hosts : on ? [...c.hosts, host] : c.hosts.filter((h) => h !== host),
      }));
      // Turning a site off gives back its own permission; a grant of every host stays for the other sites.
      const pattern = host && !on ? originPattern(`https://${host}/`) : undefined;
      if (pattern && pattern !== ALL_HOSTS) await browser.permissions.remove({ origins: [pattern] }).catch(() => false);
      return null;
    }
    case 'searchSubtitles':
      return searchSubtitles(request.query);
    case 'states': {
      // W46 (reader): a word read with the reading its furigana give may be another item than the analyser chose.
      const states: Record<string, KnowledgeState> = {};
      for (const [key, record] of await knowledgeFor(request.lang, request.keys)) states[key] = record.state;
      return states;
    }
    case 'downloadSubtitle': {
      const file = await downloadSubtitle(request.result);
      await engineReady();
      return readFile(file.base64, file.name, { lang: request.result.lang, season: request.season, episode: request.episode });
    }
  }
}

export default defineBackground(() => {
  // Daily backups of the learner's data (DATA-06), checked hourly with `browser.alarms`.
  startBackupSchedule();
  // W74 (DATA-04): the learner's data synced with their other browsers, when they set it up.
  startDataSync();
  startAnkiUpkeep();
  // W74 (DATA-12): after a switch to another profile: the sites that one turned on, then its page.
  void startProfiles(() => migrateSites().then(() => syncSites())).catch((error) => console.warn('[mitaii] could not finish the switch', error));
  // Due counts on the toolbar icon (SRS-31), and moving old card pictures into files once (MINE-25).
  startCardUpkeep();
  // W52 (READ-20): "Read selection in mitaii" and "Open this page in mitaii's reader" in the right-click menu.
  startReaderMenu();
  // W54 (KNOW-26): old exposures in the knowledge log folded into summaries, about once a week.
  startKnowledgeUpkeep();
  // W71 (PLAT-11): what mitaii knows about sites and players, kept up to date as data.
  void refreshProfilesIfDue();
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    // Feature modules first (`<module>:<action>` messages), then the core messages.
    let work: Promise<unknown> | undefined;
    for (const moduleHandler of MODULE_HANDLERS) {
      work = moduleHandler(message as ModuleMessage, _sender);
      if (work) break;
    }
    (work ?? handle(message as Request, _sender)).then(
      (value) => sendResponse({ ok: true, value }),
      (error) => {
        console.error('[mitaii]', error);
        void noteProblem(error, 'background'); // W74 (ENG-09)
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return true; // keep the channel open for the async reply
  });
  browser.runtime.onInstalled.addListener(() => {
    void dropLegacyDictionaries(LANGUAGES.map((l) => l.code));
    // Updates clear run-time registered scripts.
    void migrateSites().then(() => syncSites());
  });
  // W8 (ONB-01): a first install opens the welcome page (language, vocabulary check, beginner path).
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/onboarding.html') }).catch(() => {});
  });
  browser.runtime.onStartup.addListener(() => void migrateSites().then(() => syncSites()));
  // W70 (PLAT-20): a site's access switched off in the browser: say so, and ask for it with one click.
  watchAccess(() => refreshSoon(0));
  browser.permissions.onAdded.addListener((added) => void startInGrantedTabs(added.origins ?? []));
  browser.permissions.onRemoved.addListener(() => void syncSites());
  browser.tabs.onRemoved.addListener((tabId) => void forgetTab(tabId));
  watchLeavingTabs(); // W71
  watchManagerWindows();
  void identifyToSources().catch((error) => console.warn('[mitaii] could not set the User-Agent rule', error));
  browser.commands?.onCommand.addListener((command, tab) => {
    if (command === 'open-reviews') void openReviews();
    if (command === 'switch-language') void loadDueCounts().then(switchToNext); // W56 (LANG-12)
    if (command === 'record-tab-sound' && tab?.id != null) void toggleTabSound(tab.id);
  });
});

/**
 * The record-tab-sound shortcut (Chromium, MINE-06): starts or stops recording the tab's sound.
 * The permission request comes first, as in the toolbar popup. A shortcut counts as invoking the
 * extension, as a toolbar click does (**Assumed**: not checked, a hidden browser cannot press it).
 */
async function toggleTabSound(tabId: number): Promise<void> {
  const granted = await browser.permissions.request({ permissions: ['tabCapture'] }).catch(() => false);
  if (!granted) return;
  const status = await tabAudioStatus(tabId);
  await (status.running ? stopTabAudio(tabId) : startTabAudio(tabId)).catch((error) => console.warn('[mitaii] could not record the tab', error));
}
