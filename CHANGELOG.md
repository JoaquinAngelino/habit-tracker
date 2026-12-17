# Changelog

Versions follow [semantic versioning](https://semver.org): a major version for changes that older devices or exported files can't follow, a minor one for new features, a patch for fixes.

## 1.3.0 — 2026-12-17

New: a bell at the top counts what needs you today: streaks that end today, shown from the evening on, limits passed, and overdue tasks. Each one opens its habit or task. The bell also shows the next reminder and turns reminders on or off.

## 1.2.0 — 2026-12-17

New: tasks fold into one line each and open to edit, with their steps still there to check off. Habits open from anywhere on their row, and are moved from a Reorder button. Forms for habits, tasks, goals and breaks put each label above its field and line the fields up.

Fixed: a habit's More options no longer stretch the page past a phone's screen, nor do a task's steps on narrow ones. Opening a habit shows it from its top. Another group typed for a habit is added when its field is left, not only with Enter. On phones, the buttons that change a habit's number sit under it.

## 1.1.5 — 2026-12-17

Fixed: edits made just before closing the app could stay on that device until it was opened there again. They now save 2 seconds after the last one instead of 30, and a save already sent can finish after the app closes. A device closed before hearing that its save arrived no longer sends it again over newer changes from another device. Text, and a new task or step, saves once its field is left, not while it is typed, and edits that change nothing are not sent.

## 1.1.4 — 2026-12-16

Fixes: Today no longer runs off the side of the screen with long names, groups or tags, or while adding a tag. On narrow phones a habit's buttons sit under its text, and large amounts are shown whole.

## 1.1.3 — 2026-12-15

Security: signing out or switching accounts in one tab now reaches the app's other open tabs, and an account action still running in any of them keeps nothing. Switching accounts also clears the recovery key and earlier copies shown for the one before.

## 1.1.2 — 2026-12-15

Security: signing out while the passphrase is being changed, a copy restored or a recovery key used no longer leaves that account's data or passphrase on the device, and an Undo on screen goes with the account.

## 1.1.1 — 2026-12-15

Security:

- Changing the passphrase needs a fresh sign-in, and deletes the earlier copies and the recovery key the old one opened and signs the other devices out.
- A copy the browser did not let the app remove at sign-out stays hidden and is removed the next time the app opens.
- An action waiting for a fresh sign-in is dropped at sign-out, on switching accounts and after 5 minutes.

## 1.1.0 — 2026-12-14

New: unit conversion; task priority, labels, linked habit and reminder time; reminders that name what is still open, with an evening check; changing the passphrase; restoring one of the earlier copies the server now keeps; undo for imports; avoid habits in Patterns, with the days behind each pattern shown; an offer to reload when a new version is ready.

Fixed, from a review of the whole app:

- Data: a visit where the browser could not read its storage no longer replaces the device's copy; edits to different fields of one habit or task on two devices both stay, and an edit no longer brings back something deleted elsewhere; two tabs keep each other's edits; an older file handed back by the server is merged, not taken; "Sign out and discard" discards; a task's title typed just before finishing it is kept; removing a habit's only session clears the day.
- Figures: a weekly or monthly habit's first, partial period asks for its share of the target; patterns need enough days on each side; percentages never round to 0% or 100%; best and worst periods ignore nearly empty ones; converted units judge past days as before.
- Reminders: times follow the device's time zone through clock changes and travel; one that arrives late, early or around midnight still says what it is for; a later one no longer silently replaces an earlier one; signing out always stops them.
- Service worker: each version's files are cached together, so a new page never runs old scripts.
- Sync: edits to different fields of one goal or break on two devices both stay. A new encrypted file seals its header with the data (format 4); a file made before keeps its format, so devices still on 1.0.0 open it.
- Settings: a short passphrase is warned about as it is typed; deleting the account, a new recovery code and passkey changes ask for the sign-in they need in place and then go on.
- Undo takes back one change at a time, newest first.
- Passkeys: adding one from a session too old for it is refused before the browser makes a passkey that would open nothing.
- Reminders: devices a full run leaves out are sent to by the next ones.
- Metrics file: a `clean_unit` column says whether an avoid habit's clean figures count days, weeks or months.
- Code: the interface is split into one module per area.
- Server: rate limits, bounded request sizes, an end to sessions after a year, and sign-in tokens that work once.
- Accessibility and wording: contrast, touch sizes, focus after each action, safe-area insets, and Spanish corrections.

Migration `0006` and the worker go out before this version of the app.

## 1.0.0 — 2026-11-29

The first numbered version: daily, weekly, monthly, amount, timer and avoid habits; sessions with a minimum and custom measures; breaks and days off; goals by total, rate or beating the last period; Progress with Overview, By habit, Performance and Journal; day tags, notes and events; tasks; encrypted sync with an account; share links and a calendar feed; English and Spanish.
