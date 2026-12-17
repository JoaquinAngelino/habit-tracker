# Habit Tracker

A minimal habit tracker in the style of [Daily Standup Generator](https://github.com/JoaquinAngelino/daily-standup-generator). Check habits off each day, see streaks, completion rates and a year heatmap, set goals with a deadline and a pace line, and keep a list of one-off tasks.

In English and Spanish (picked from the browser, switchable in **Settings**), light or dark (following the device, or picked in **Settings → App**), and built for phones first. It installs as an app from the browser, or with **Settings → Install app** where the browser allows it.

## Habits

- **Check off**: done or not, on the days it is due.
- **Weekly**: N times a week; the streak counts weeks that hit the target.
- **Monthly**: N times a month; the streak counts months that hit the target.
- **Amount**: a number toward a daily target, like 8 glasses or 20 pages.
- **Timer**: minutes toward a daily target. **Start** and **Stop** on **Today** add the time that passed, and it keeps running if the app is closed.
- **Avoid**: log it when it happens. With no limit any of it is a slip; with one, such as 1 hour a day or 7 hours a week, only going over it is. Logging says when you reach 80% of the limit and when you pass it.

For amounts, weekly and monthly habits, **+** and **−** log more than once a day. **Habits → Add habit** starts a new habit, kept as a draft until it has a name and is added; while the name is empty, a template fills in a common habit. Less used settings, like groups, the start date and sessions, sit under **More options**.

### Days off

Check-off, amount and timer habits can repeat every day, on some days of the week, or every few days counted from the day that was chosen. Any single day can be skipped, and **Habits → Breaks** pauses one habit or all of them between two dates, for a holiday or sick days. Avoid habits keep counting through a break.

A day off does not break the streak or count against the completion rate, and still counts if you log it anyway. For weekly and monthly habits, a break shrinks the week's or month's target by the share of days it covers, and so do the days before the habit began in its first week or month; a week or month wholly on break is off unless its target was met.

### Alerts

The bell at the top counts what needs you today: streaks that end today, from the **Evening check at** time or 19:00 without one, an avoid limit passed by something logged today, and overdue tasks. Each opens its habit or task. It also shows the next reminder and turns reminders on or off (see [With an account](#with-an-account)).

### Order, groups and times

Changing a habit's type, target or schedule asks how far back the change reaches: from today, so earlier days keep the rules they were logged under; since its current rules began; or its whole history. Later changes the same day follow the same answer until the app is reloaded. A new unit that converts from the old one, such as hours to minutes or km to miles, asks whether to convert: that rewrites what was logged, the target, the limit, the session minimum, earlier rules and goal totals. Time, length, volume and weight units are known, in English and Spanish; any other unit keeps the numbers as they are.

The arrows in **Habits** set the order. A habit with a group, such as Morning, is listed with the rest of its group on **Today**, where **Mark all done** checks off the group's check-off habits at once. A habit with a time of day shows it, and **Today** lists habits by time.

### Notes and mood

Each habit takes a note per day, and **Today → The day** takes a mood and an energy level from 1 to 5 and a note for the day itself.

### Progress

Besides streaks, rates and the heatmap, **Progress** shows:

- **Compare**: a day, week, month, year or chosen range, against the one before, the same one a year earlier, the average of the last few, or the best one so far. Figures include completion, times met, check-ins, perfect days (everything due got done), active days, the longest daily streak, slips and the longest clean run, mood, energy, and tasks done, on time and overdue, each with its change. With a group picked, mood, energy and tasks are left out, since they belong to no group. A year also shows the most done habit, the longest streak and the total of each amount habit. While a period is still running it is compared with the same number of days of the other one, unless **Whole period** is picked. Tap a figure to see its trend over the last 12 periods, optionally next to the same periods a year earlier. Each habit shows its own change, and **Details** shows its trend, its best and worst periods, and for amounts how many days fell in each range of amounts. **Download CSV** saves what is shown, and **Settings → Download metrics** saves every month so far.
- **By day of the week**: how often each habit got done on each weekday over the last 90 days.
- **Patterns**: habits that tend to get done or missed on the same days, and habits whose done days have a different average mood. They need about two weeks of history.

Weekly and monthly habits count once per week or month: on the day their target was reached, or on the last day when it was not. Archived habits still count in the periods before they were archived, and restoring one adds a break for the days it was archived.

**Share** on a habit makes a picture of its streak and last six months, shared through the phone's share sheet or downloaded.

A goal counts done days (or the sum, for amounts) from the day it was set until its deadline, and shows whether you are ahead of or behind an even pace.

## Tasks

Things to do, buy or fix, with an optional start (**From**) and due date (**By**); the start can't be after the due date. A task whose start is still ahead waits under **Upcoming**. Started tasks with a date also show on **Today**: one due later shows from now, so a car to fix by the 20th is there until done.

A task can have a priority, which sorts high ones first and low ones last, labels to filter the list by, and a habit it belongs to, whose row on **Today** counts its open tasks. A dated task can have a time to be reminded at (see [With an account](#with-an-account)).

A task can have steps to check off, and can repeat daily, weekly or monthly: finishing it opens the next one, due on the first date after today counted from the first due date, so the 31st stays the 31st. Its start moves by as many repeats, so a bill to pay from the 1st to the 10th waits under **Upcoming** until the next 1st. A task with only a start repeats by its start. A monthly task is set by days of the month instead of dates: **From day** 1, **By day** 5 is the 1st to the 5th of every month, starting with the first such window that is not over. A weekly task is set the same way by weekdays: **From** Monday, **By** Friday. A daily task has only a due date. Undoing takes the next one back.

## Storage

Everything saves in the browser first and works offline, including opening the app with no connection. **Settings → Sync with** picks where it also syncs, so every device you set up sees the same habits:

- **Account**: sign in with Google or a passkey and your data syncs through the Habit Tracker server (see [Server](#server)).
- **This device only**: no sync. New visitors start here.

When syncing, the data is compressed and then encrypted in the browser (AES-256-GCM, key from your passphrase through PBKDF2-SHA256 with 600,000 iterations) before it is sent, so the server cannot read it. Use the same passphrase, of at least 8 characters, on every device. A lost passphrase cannot be recovered, and neither can the data. **Change passphrase** in Settings seals the file again under a new one, which every other device then has to be given. **Settings → Download my data** saves everything as a readable JSON file.

**Settings → Import data** adds a file to what is already there. It takes a file from **Download my data**, or a CSV with a `Date` column and either one column per habit or `habit` and `value` columns. Habits are matched by name and new ones are created. A file named `Checkmarks.csv`, as Loop Habit Tracker exports it, is read by Loop's codes: 2 is done and 3 is skipped. Columns may be separated by commas, semicolons or tabs, and dates may be `yyyy-mm-dd` or `dd/mm/yyyy`; rows whose date or value cannot be read are skipped and counted in the result. An import can be undone from the message it shows. What is already in the app is never changed by an import: only habits, tasks and days it lacks are added. A check-in log like Habitify's (`Habit`, `Date`) and an export like Streaks' (`title`, `entry_date`, `entry_type`, `quantity`) are read as one row per entry. None of the three has been tried on a real export: the column names come from those apps' help pages and a community converter.

**Settings → Download calendar** saves an `.ics` file with each habit as a repeating event and each open task with a due date, to import into a calendar app. Skipped days and breaks still show as events. It is a snapshot: later changes need a new download.

The copy on the device itself is compressed but not encrypted, in IndexedDB, with unsynced edits in `localStorage`. The site is served from `joaquinangelino.github.io`, which every GitHub Pages site under that account shares, so those sites can read it too.

Changes save 2 seconds after your last edit, when you leave the app, or with **Sync now**. Text being typed, and a new task or step, saves once you leave its field, and an edit that ends where it began saves nothing. Each save carries an ID, so a device closed before hearing that its save arrived does not send it again over newer changes. Changes from other devices arrive when the app opens, when you come back to it after 2 minutes or more, or with **Sync now**. A save goes through only if nobody saved in between; otherwise the newer file is fetched and your unsynced edits are replayed on top of it, so edits from two devices merge. When both change the same thing, the last one synced wins: a habit's entry, skip or note for a day, the day's mood, energy or note, one field of a habit or task (its name, target, due date and so on, so a rename on one device and a new target on another both stay), or a whole goal or break. Two tabs of the app on one device keep each other's unsynced edits. Editing something another device deleted brings it back.

Data that has never synced merges into the first account it syncs with. A different account never receives data that came from another one: signing in with it starts empty, and the previous account's unsynced edits are dropped.

### With an account

With an account, **Settings** also offers:

- **Add a passkey**: a second way in to the same account. It works only within 10 minutes of signing in, and signs out the account's other devices, so a stolen session cannot quietly keep access. **Remove passkeys** takes them all off again, under the same 10-minute rule; an account with no Google sign-in keeps the passkey it is signed in with. **New account with a passkey** makes an account with no Google sign-in at all.
- **Create a recovery key**: 24 characters to write down. The passphrase is encrypted with it in the browser and kept on the server, and **Forgot the passphrase?** brings it back. Without a recovery key a lost passphrase is still unrecoverable. A new key replaces the old one, and changing the passphrase needs a new key. Making one, like deleting the account, works only within 10 minutes of signing in.
- **Earlier copies**: the server keeps up to 10 encrypted copies of the file from before recent saves. Restoring one replaces the data with it, as an edit that syncs and can be undone.
- **Share progress with a link**: the streaks, 30-day rate and last 12 weeks of the habits you tick, on a page anyone with the link can open. The habits chosen and the name shown sync with your data. It is encrypted with a key that sits after the `#` of the link, which browsers do not send to servers. The page can follow several links at once, under each person's name, so a coach or a group sees everyone's progress together; the list is kept in that browser.
- **Publish a calendar link**: an address calendar apps subscribe to, kept up to date after each sync. It is the one thing stored **unencrypted**: the server and anyone with the link can read the names and times of habits and dated tasks.
- **Remind me at the times of habits and tasks**: a notification at the times set on habits, on the weekdays each is due, and on tasks the day they are due, on this device. It names what is still open, leaving out what is done, skipped or on a break. **Evening check at** adds one more at a chosen time with what is still open that day, streaks about to break first. The server gets the times, the weekdays, the device's time zone and the browser's push address, and sends a push with no text: the app writes out the next 14 days of reminders on the device, and the notification falls back to a plain one if the app is not opened for longer. Shown only once the server has push keys (see [Server](#server)).

Links and reminders are refreshed after a sync, when what they show changed. What is published is read from the server, so every device shows the same switches, and a link turned off on one device stays off. Signing out stops this device's reminders and leaves links published.

### Remember

With **Remember** on, the passphrase, sign-in and email stay in `localStorage`; turn it off to keep them only until the tab closes. The habits themselves stay on the device either way, until **Sign out**.

## Server

`worker/` is a Cloudflare Worker with a D1 database behind **Sync with → Account**. It stores each account's Google user ID or passkey and the same encrypted file, so it cannot read anyone's habits. What it can read is only what someone chose to hand it: a published calendar link, and the times of day and push address for reminders.

| Request | Does |
| --- | --- |
| `POST /session` | Trades a Google sign-in for a session token (180 days, renewed while used; at most 20 per account) |
| `DELETE /session` | Signs out |
| `GET /vault` | Returns the encrypted file as raw bytes with its version in `X-Version`, or `204` while the `X-Have` version is still current |
| `PUT /vault` | Saves the bytes if the `X-Version` sent (`0` for none yet) is still current, otherwise `409` with the newer file |
| `POST /vault/rekey` | Saves the file sealed under a new passphrase, from a session that began in the last 10 minutes, and deletes the earlier copies, the recovery key and the account's other sessions; `409` when `X-Version` is not current |
| `DELETE /account` | Deletes the account and its data |
| `POST /passkey/challenge` | Returns a challenge, good once and for 5 minutes |
| `POST /passkey/register` | Stores a passkey's public key: for a new account, or for the account of a session that began in the last 10 minutes, whose other sessions then end |
| `GET /passkeys`, `DELETE /passkeys` | Counts an account's passkeys and says whether it has Google sign-in, and removes them, with the same 10-minute rule: all of them, or for an account with no Google sign-in all but the one its session was opened with |
| `POST /passkey/session` | Trades a passkey signature over a challenge for a session token |
| `GET /links` | Lists what the account has published |
| `POST /link/feed`, `POST /link/share` | Publishes the body at an unguessable address and returns its token; again keeps the token |
| `PUT /link/feed`, `PUT /link/share` | Brings a published one up to date, or `404` once it was taken down |
| `DELETE /link/feed`, `DELETE /link/share` | Takes it down |
| `GET /feed/<token>.ics`, `GET /share/<token>` | Returns it to anyone |
| `PUT /recovery`, `GET /recovery` | Saves and returns the passphrase as encrypted by a recovery key |
| `PUT /reminders` | Sets the minutes of the day at which a push address is sent to, each every day or on chosen weekdays, in the time zone sent with them (UTC without one); none removes it |
| `GET /vault/history`, `GET /vault/history/<version>` | Lists the copies kept from before later saves (the newest 3 and the last of each earlier day, 10 at most), and returns one |

Versions are random, so a vault recreated after a deletion never matches one a device still holds, and they travel in headers so the URL, and with it the browser's cached CORS preflight, stays the same.

A cron trigger runs every minute and sends a push with no body to the addresses due. Each run waits for the next minute to begin, so a reminder leaves the server at its time and not some seconds into it. A run covers up to 10 minutes a missed run skipped and sends at most `MAX_REMINDED` pushes (40 by default, which fits the free plan; raise it in `wrangler.toml` on a paid one). The addresses a full run leaves out go first in the next ones, for up to 30 minutes. An address that keeps failing, or that no device has refreshed in 60 days, is dropped. Sessions end a year after they began at the latest. A new passkey account costs the browser a short proof of work, and one that never saves anything is removed after 7 days. Sign-in, saves and links are rate limited. Passkeys are registered without attestation, so the server takes the public key as the browser reports it; sign-in requires user verification. The passkey routes are limited per address (an IPv6 /64 counts as one), new passkey accounts to 50 an hour in all, and an account can have reminders on five devices. Push addresses are accepted only on the browsers' own push services.

Reminders need a VAPID key pair: `npx web-push generate-vapid-keys`, then put the public key in `VAPID_PUBLIC_KEY` in both `wrangler.toml` and `src/server.js`, and run `npx wrangler secret put VAPID_PRIVATE_KEY`.

Deploy, from `worker/`:

```sh
npx wrangler login
npx wrangler d1 create habit-tracker --location enam   # put the printed database_id in wrangler.toml
npx wrangler d1 migrations apply habit-tracker --remote
npx wrangler deploy                                     # after setting GOOGLE_CLIENT_ID in wrangler.toml
```

Run it locally with `npx wrangler d1 migrations apply habit-tracker --local` and `npx wrangler dev --env dev`, the environment that allows `localhost`. Apply new migrations and deploy the worker before the app that needs them. The app calls the URL in `API` in `src/server.js`, and the worker answers only the origins in `ALLOWED_ORIGINS` in `wrangler.toml`.

## Its own domain

While the app is served from `joaquinangelino.github.io`, every other GitHub Pages site under that account shares its origin and can read what the browser keeps for it: the device copy, and with **Remember** on the passphrase and sign-in. Only an origin of its own closes that. The app refuses to run inside another page's frame in the meantime. To move it:

1. Point a domain at GitHub Pages: add a `CNAME` file with the domain at the repository root, set the DNS record GitHub asks for, and turn on **Enforce HTTPS** in the repository's Pages settings.
2. In `worker/wrangler.toml`, set `ALLOWED_ORIGINS` to the new origin (keep the old one beside it, comma-separated, until every device has moved) and deploy the worker.
3. In the Google Cloud console, add the new origin to the OAuth client's authorized JavaScript origins.
4. Passkeys are bound to the domain they were made on, so each account adds a new one at the new address after signing in there.
5. Data does not follow the address. An account brings it back by signing in; a device used with **This device only** moves it with **Download my data** at the old address and **Import data** at the new one.

## Develop

No build step.

```sh
npm start   # python3 -m http.server 8765, an origin the worker allows
npm test    # node --test, on Node 22.13 or newer
```

## Versions

The version shows at the bottom of the app. It lives in `package.json`, `src/version.js` and `sw.js`, which tests keep equal; the one in `sw.js` names the cache of the app's files, so raising it is what brings a release to devices that already have the app, which then offer to reload. Each release raises all three, adds its entry to `CHANGELOG.md` and is tagged `vX.Y.Z`.
