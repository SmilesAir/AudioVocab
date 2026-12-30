# AudioVocab

A home-screen web app for Android. Say a Spanish word or phrase, hear the English, and practice it later with spaced repetition.

## Set up on your phone

1. Open the app's address in Chrome, then choose **Add to Home screen** from the menu.
2. In **Settings**, add two keys:
   - a Claude API key from https://platform.claude.com (set a low monthly spend limit)
   - a free Pexels key from https://www.pexels.com/api/
3. In **Listen**, tap **Start listening** and allow the microphone.

Words, progress and keys are stored only on the phone, and the keys are not encrypted. Phrases are sent to Anthropic for translation, picture search words go to Pexels, and Chrome may send audio to Google for speech recognition. Export a backup from Settings now and then; backups do not include the keys.

## Develop

```sh
npm install
npm run dev                      # http://localhost:5173
npm test                         # unit tests
npm run build && npm run e2e     # browser tests, run against the build
```

The first browser test run needs `npx playwright install chromium`. The microphone works only on `localhost` or over HTTPS.

Pushing to `main` tests the app and deploys it to GitHub Pages. In the repository settings, set Pages to deploy from GitHub Actions.

## Where things are

- `src/listen/listenMachine.ts`: the hands-free loop
- `src/services/`: speech, screen lock, Claude and Pexels
- `src/vocab.ts`: adding, editing and retrying phrases
- `src/practice/scheduler.ts`: which card is next (FSRS)
- `src/backup.ts`: export and import
