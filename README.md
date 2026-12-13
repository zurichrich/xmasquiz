# Family Christmas Quiz

A self-paced online quiz for remote family teams. There's one login per family (team name + PIN), and answers save as people go. Rounds can be multiple choice, free text, picture or music. The quizmaster marks answers, watches a leaderboard and reveals the results.

- **Website** (`index.html`, `admin.html`, `assets/`): static files served by GitHub Pages. They contain no questions or answers.
- **Backend** (`apps-script/Code.gs`): a Google Apps Script web app attached to a Google Sheet.
- **Google Drive, `Xmas Quiz/`**
  - `Private/`: the Google Sheet with settings, teams and PINs, questions, the answer key and every recorded answer. Never share this.
  - `Public/`: the picture and music files used by questions. The backend streams them only to signed-in teams, so this folder doesn't need to be shared.

## One-off setup

### 1. Create the Sheet and backend
1. In Google Drive, open **Xmas Quiz → Private** and click **New → Google Sheets**. Name it, for example, `Xmas Quiz data`.
2. In the sheet, go to **Extensions → Apps Script**. Delete the starter code and paste in the whole of `apps-script/Code.gs`.
3. Near the top, change `ADMIN_PASSWORD = 'change-me'` to your own password. Save.
4. Pick **setup** in the function dropdown and click **Run**. Approve the permissions it asks for: the sheet, and Drive so it can read the Public folder. This creates the tabs and fills them with sample data.
5. Click **Deploy → New deployment**, choose type **Web app**, set *Execute as*: **Me** and *Who has access*: **Anyone**, then **Deploy**. Copy the URL, which ends in `/exec`.

> If you change `Code.gs` later, use **Deploy → Manage deployments → edit → Version: New version** so the URL stays the same.

### 2. Point the website at it
Paste the `/exec` URL into `config.js`:

```js
window.QUIZ_CONFIG = { apiUrl: 'https://script.google.com/macros/s/…/exec', title: 'The Family Christmas Quiz' };
```

### 3. Publish with GitHub Pages
Push to `main`, then in the GitHub repo go to **Settings → Pages → Deploy from a branch → `main` / root**. The quiz will be at `https://zurichrich.github.io/xmasquiz/` and the host page at `…/xmasquiz/admin.html`.

> GitHub Pages only works for **public** repos on a free account. Making this repo public is safe: questions, answers and PINs live in the Sheet, and media lives in Drive.

## Writing the quiz (in the Google Sheet)

**Questions** tab: one row per question, shown in sheet order and grouped by round.

| column | what to put |
|---|---|
| `id` | any unique short id, e.g. `q12` (don't change it once teams have answered) |
| `round` | round name, e.g. `Picture Round` |
| `type` | `mc` (multiple choice) or `text` |
| `question` | the question text |
| `media` | optional: the file name of a picture/audio/video in `Xmas Quiz/Public`, e.g. `round2-pic3.jpg` |
| `options` | for `mc`: the choices separated by `\|`, e.g. `Germany\|England\|Norway` |
| `answer` | the correct answer. For `text`, list accepted variants with `\|`, e.g. `Rudolph\|Rudolf` |
| `points` | points for a correct answer (default 1) |

- **Multiple choice** is scored automatically.
- **Free text** is scored automatically when it matches an accepted answer. Case, punctuation, accents and a leading "the/a/an" are ignored. Anything else goes to the **Marking** tab on the admin page, where you can give full, half or custom points.
- **Picture/music rounds** are ordinary `mc` or `text` questions with a `media` file. Use JPG/PNG/WEBP for pictures and MP3/M4A for music. Keep each file under 8 MB (a 30-second MP3 is about 0.5 MB). Use neutral file names like `music-3.mp3`, because a name like `last-christmas.mp3` gives the answer away.

**Teams** tab: `team` name and `pin` for each family. `finishedAt` is filled in when a family submits.

**Settings** tab:
- `title`, `subtitle`
- `opensAt` / `closesAt`: a date-time. Leave empty for "always open". After `closesAt`, answers lock.
- `showLeaderboard`, `revealAnswers`: `TRUE`/`FALSE`. These can also be toggled on the admin page.

**Answers** tab: written by the backend. One row per team per question, with the points and status (`auto`, `pending`, `marked`).

## How playing works
1. A family signs in, works through the rounds in any order and comes back whenever they like. Answers save automatically.
   Several family members can sign in to the same team at once: every open device picks up the others' answers within about 15 seconds. If two people change the same question, the last one saved counts.
2. When they're done they review their answers and **Submit**, which locks them in. You can **Reopen** a team from the admin page.
3. You mark free-text answers as they come in on `admin.html`.
4. When you're ready, turn on **Reveal answers & scores** and **Show leaderboard**. Use **CSV** to download everything.

## Local preview
On `localhost` the site talks to a local mock (add `?live` to the address to use the real backend instead). The mock runs the real `Code.gs` against an in-memory sheet:

```sh
ADMIN_PASSWORD=admin MEDIA_DIR="$HOME/Library/CloudStorage/GoogleDrive-<you>/My Drive/Xmas Quiz/Public" node dev/server.mjs
```

Open http://localhost:8080 (sample team **The Smiths**, PIN **1234**) and http://localhost:8080/admin.html. Data resets when the server stops.
