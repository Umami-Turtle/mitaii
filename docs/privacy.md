# mitaii privacy policy

Last updated: 16 December 2026. Applies to the mitaii browser extension, version 0.1 and later.

mitaii is a free, open-source browser extension (AGPL-3.0-or-later,
[source code](https://github.com/Umami-Turtle/mitaii)) that adds interactive subtitles to videos
for language learners. It has no accounts, no server of its own, no analytics and no advertising.

## The short version

- **Nothing is sent to the people who make mitaii.** There is no mitaii server to send it to.
- **Everything you do stays in your browser:** your words, flashcards, reviews, settings and
  backups are stored in the browser's own extension storage on your computer.
- mitaii contacts other services only to **download** the files it needs (dictionaries, voices,
  the text reader) and, **only when you turn a feature on**, to look something up for you. Each case
  is listed below.

## What is stored on your computer

The words you have met and how well you know them, your flashcards (with a sentence, a picture and
a short sound clip from the video, and the address and title of the video it came from), your review history, your notes, your settings, any
dictionaries or decks you import, and daily backups of all of this. It is kept in the extension's
storage in your browser profile. "Your data" in mitaii's settings exports all of it to a file;
uninstalling mitaii deletes all of it.

mitaii reads the subtitles and the video picture of the page you turn it on for, on your computer,
to show interactive subtitles and to make flashcards. It does not send them anywhere, except as
described under "AI help" below, which you have to set up yourself.

## Which sites mitaii works on

mitaii runs on YouTube from installation. On any other site it runs only after you turn it on for
that site from its toolbar button, and the browser asks for your permission. On those sites mitaii
reads the subtitle tracks the site offers, the same way the site's own player does (for example
YouTube's or Bilibili's own subtitle files), using the site's normal requests.

## Downloads (no personal data is sent)

These requests download files and send nothing about you or what you watch beyond what every
download sends (your IP address and the browser's standard request headers, to that host):

- **Dictionaries ("language packs")**, from the packs repository's site on GitHub Pages
  (`umami-turtle.github.io/mitaii-packs`), when you first use a language and when a pack is updated.
- **Computer voices** for saying words aloud, from Hugging Face (`huggingface.co`), only when you
  choose a built-in voice.
- **The text reader** for subtitles that are part of the video picture (PaddleOCR), from Hugging Face,
  only when you turn picture reading on.

## Features that send something, only when you turn them on

| Feature | Off until | What is sent | To whom |
|---|---|---|---|
| Searching subtitle sites | you search, after a one-time consent prompt | the video's title (and season and episode, if known) as the search; the file you pick is downloaded | the sites you search: Addic7ed through Gestdown (`api.gestdown.info`), OpenSubtitles, SubDL, Jimaku |
| Recordings of words by native speakers | you turn on "look recordings up online" | the word you open, to find its recordings | Wikimedia Commons, and Tatoeba for example sentences |
| AI help | you turn it on and enter your own key or local address | the subtitle lines around the word or line you ask about, the dictionary meanings to choose from, and your key | the AI service you choose: Anthropic, OpenRouter, an OpenAI-compatible service, or Ollama on your own computer |
| AI help: questions, line translations, literal translations, preparing a whole video | AI help is on, and you ask, or turn the line or literal translations on, or press Start | the line and the lines before it (never later ones), your question and the conversation so far; for line translations the video's title is kept on your computer only; for literal translations also the translation shown with the line; when preparing a whole video, every line of it, after you have seen the estimate | the AI service you chose |
| Translating lines in the browser (Chrome, Edge) | you turn on line translations and click the download offer | nothing: the browser translates on your computer; it downloads its language model from the browser maker once | — |

What these services do with a request is governed by their own privacy policies. A key you enter
for a subtitle site or an AI service is stored in your browser and sent only to that service.
The AI spend meter, how often you changed the AI's meaning of a word, and your questions and their
answers are kept on your computer only; they go into your backups, and nowhere else.

## What mitaii does not do

- No analytics, tracking, crash reports or advertising.
- No selling or sharing of data with anyone.
- No reading of pages you have not turned mitaii on for, except YouTube, where it runs from
  installation. Looking up words on ordinary web pages (holding Shift) works only on the sites you
  turned mitaii on for.
- No remote code: everything mitaii runs is inside the extension package you install.

## Children

mitaii is not directed at children under 13 and does not knowingly collect anything from anyone.

## Changes and contact

Changes to this policy are published in this file, with the date at the top; its history is in the
public repository. Questions: open an issue at
[github.com/Umami-Turtle/mitaii/issues](https://github.com/Umami-Turtle/mitaii/issues).
