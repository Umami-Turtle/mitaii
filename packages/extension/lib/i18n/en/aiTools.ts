/**
 * W58: AI help's newer parts: follow-up questions (AI-06), lines translated by machine (AI-07), literal
 * translations (AI-08), explanation depth (AI-09), how often the AI's meaning is changed (AI-10), preparing
 * a whole video (AI-14) and the spending limit (AI-15). Over videos and in Settings → AI help.
 */
export const aiTools = {
  // AI-15
  'aiTools.capReached': 'This month’s AI spending limit is reached. AI help stops until next month, or until you raise the limit in the settings.',
  'aiTools.capNear': '{share} of this month’s AI spending limit is used.',
  'aiTools.noQuestion': 'Type a question first.',

  // AI-06
  'aiTools.chat.toggle': 'Ask a question',
  'aiTools.chat.toggleWith': { one: 'Ask a question ({count} asked)', other: 'Ask a question ({count} asked)' },
  'aiTools.chat.question': 'Your question about this line',
  'aiTools.chat.placeholder': 'Why is it said this way?',
  'aiTools.chat.send': 'Ask',
  'aiTools.chat.you': 'You:',
  'aiTools.chat.thinking': 'Asking…',

  // AI-07
  'aiTools.machine.browser': 'Machine translation',
  'aiTools.machine.ai': 'AI translation',
  'aiTools.machine.browserHint': 'Translated by your browser, on this computer. Not an official subtitle.',
  'aiTools.machine.aiHint': 'Translated by your AI service. Not an official subtitle.',
  'aiTools.machine.offer': 'Translate lines on this computer (one-time download)',
  'aiTools.machine.downloading': 'Downloading the translator… {share}',

  // AI-08
  'aiTools.literal.marker': 'The translation strays from what was said',
  'aiTools.literal.label': 'Literally',
  'aiTools.literal.said': 'Literally:',
  'aiTools.literal.hint': 'Compared by AI help with the translation shown.',

  // AI-14
  'aiTools.batch.open': 'Prepare the whole video…',
  'aiTools.batch.title': 'Prepare the whole video',
  'aiTools.batch.intro': 'AI help works through every line now, so meanings and translations show at once while you watch.',
  'aiTools.batch.reading': 'Reading the lines…',
  'aiTools.batch.estimating': 'Working out the cost…',
  'aiTools.batch.lines': { one: '{count} line to prepare', other: '{count} lines to prepare' },
  'aiTools.batch.cached': { one: '{count} line is ready already.', other: '{count} lines are ready already.' },
  'aiTools.batch.size': { one: 'About {count} request and {tokens} tokens with {model}.', other: 'About {count} requests and {tokens} tokens with {model}.' },
  'aiTools.batch.cost': 'About {cost}.',
  'aiTools.batch.free': 'Free with this model.',
  'aiTools.batch.costUnknown': 'The price of {model} is unknown, so the cost cannot be worked out. You can enter its price in the settings.',
  'aiTools.batch.month': 'Spent this month: {spent} of {cap}.',
  'aiTools.batch.monthNoCap': 'Spent this month: {spent}.',
  'aiTools.batch.overCap': 'This would go past this month’s limit: preparing stops at the limit.',
  'aiTools.batch.nothing': 'Everything here is prepared already.',
  'aiTools.batch.start': 'Start',
  'aiTools.batch.notNow': 'Not now',
  'aiTools.batch.stop': 'Stop',
  'aiTools.batch.close': 'Close',
  'aiTools.batch.progress': 'Preparing: {done} of {total} lines',
  'aiTools.batch.progressLabel': 'Preparing the video',
  'aiTools.batch.done': { one: 'Done: {count} line prepared.', other: 'Done: {count} lines prepared.' },
  'aiTools.batch.stopped': 'Stopped. What was prepared is kept.',
  'aiTools.batch.failed': 'Preparing stopped: {reason}',

} as const;
