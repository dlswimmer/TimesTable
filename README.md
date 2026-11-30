# Times Table Quest ✖️

A small, kid-friendly times table practice game. Plain HTML, CSS and JavaScript with no build step, hosted on GitHub Pages.

**Play:** https://dlswimmer.github.io/TimesTable/

## What it does

- **Levels:** Rookie (×1, ×2, ×5, ×10), Explorer (×1 to ×10), Champion (×1 to ×12), or *My Tables* to pick exactly which tables to practice.
- **Question styles:** pick one of four answers, type the answer, find the missing number (`6 × ? = 42`), true or false, or a mix. Each level mixes styles differently (Rookie leans on multiple choice, Champion on typing and missing numbers).
- **Modes:** Practice (10 questions), Beat the Clock (60 seconds), and Fix My Mistakes (only facts that were missed).
- **Remembers misses:** every fact sits in a Leitner box. A miss drops it to the bottom and it comes back much more often until it has been answered right several times. A tip is shown after each miss (doubling, ×9 trick, break it up, and so on).
- **Rewards:** points with streak and speed bonuses, stars per round, XP ranks (Number Cub up to Legend of Times), badges, confetti and sounds, and a days-in-a-row counter.
- **Fact Map:** a 12 × 12 grid showing which facts are new, missed, learning or mastered.

- **Daily challenge:** 10 questions a day (from the parent's focus tables or weak spots) that opens a treasure chest of gems and XP.
- **Boss battles:** a boss for each table with a health bar. Right answers hit (fast ones hit twice) and misses cost hearts.
- **Shop:** gems from rounds, chests, bosses and goals buy avatars and themes (Ocean, Jungle, Candy, Space).
- **Division** unlocks once 3 tables are mastered up to ×10, and only asks about facts already mastered (parents can unlock it early or turn it off). Also **read-aloud questions** (browser speech), and a **dot-grid picture** after each miss.
- **Speed goal:** a fact is only "mastered" once it's answered within the speed limit (default 6 seconds, set in Settings).
- **Answer times:** each fact keeps a running average answer time and each round logs seconds per answer.
- **Parent dashboard (`/parent/`, the 👪 Parents link in the game):** a separate, PIN-protected page for grown-ups.
  - *Overview:* facts mastered, accuracy and speed this week vs last, days practiced, practice time, today's goal, newly mastered and most-missed facts, mastery by table, and 12-week trends for rounds, accuracy and speed.
  - *Activity:* a 12-week practice calendar and every saved round (last 500) grouped by day, with score, speed, time spent and the facts missed. Filter by mode.
  - *Facts:* the 12 × 12 grid by mastery, accuracy or speed, details for any fact, problem facts, slowest facts, and a by-table breakdown.
  - *Settings:* name, level (and whether the child may change it), daily goal, focus tables, division, speed goal, bonus gems, parent PIN, resetting one table, and erasing everything (on every linked device).
  - *Sharing & sync:* the teacher link (choose whether it includes speeds and the round list), printable report, copy summary, and cloud sync with links for a parent's phone or another play device.
  The PIN is stored as a hash in the save, so it syncs to linked devices. "Forgot PIN?" asks a grown-up multiplication question. It keeps kids out; it is not real security.
- **Parent report (`/report/`):** a printable dashboard with mastery by table, week-by-week accuracy and speed, a practice calendar, stuck and slowest facts, and the full fact grid. Open it from the parent dashboard's Sharing tab, which also has a **Copy summary** button for email.
- **Teacher link (optional, needs cloud sync set up):** a read-only link (`/report/?r=CODE`; old `report.html?r=` links redirect) to a snapshot holding only the first name and math progress, with answer speeds and the round list optional. It updates as he plays, can't change the game, and can be turned off.
- **Cloud sync (optional):** link devices with a family code so a parent can see progress from their own phone.

Progress is always saved in the browser (`localStorage`). With cloud sync on, it is also merged into Firebase Firestore so every linked device sees the same progress, and play still works offline.

## Cloud sync setup (one-time)

1. Create a free project at https://console.firebase.google.com.
2. **Build → Firestore Database → Create database** (production mode).
3. In the **Rules** tab, paste the contents of [`firestore.rules`](firestore.rules) and publish.
4. **Project settings → Your apps → Web app**, then copy the `firebaseConfig` object into `js/firebase-config.js`.

Then on the tablet: **👪 Parents → Sharing & sync → Turn on sync**, and open the parent-phone link it shows on your phone. Anyone with the family code can read and change that progress, so share it only with family.

## Run locally

ES modules need a web server, so open it via one rather than double-clicking the file:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

## Deploying

`.github/workflows/pages.yml` publishes the site on every push to `main`. One-time setup: in the repo go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

## Code map

| File | What's in it |
| --- | --- |
| `js/facts.js` | Levels, fact keys, weighted picking of missed facts, tips |
| `js/questions.js` | Question type builders (add a new type here) |
| `js/rewards.js` | Points, ranks, badges, day streak |
| `js/storage.js` | Save/load to `localStorage` |
| `js/report-data.js`, `js/report.js` | Report numbers, summary text, and the report page |
| `js/sync.js` | Family codes, merging two saves, Firestore sync |
| `js/firebase-config.js` | Firebase web config (null = sync off) |
| `js/fx.js` | Sound effects and confetti |
| `js/extras.js` | Daily challenge, gems and shop, bosses, goals, weekly summary, read-aloud, dot grid |
| `js/app.js` | Screens and game flow (kid-facing) |
| `parent/index.html`, `parent.css`, `js/parent.js` | Parent dashboard: PIN, stats tabs, settings, sharing and sync |
