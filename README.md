# Discord Reminder Bot, Serverless version (Vercel + external cron)

A weekly, daily, or one-time reminder bot that runs **entirely on Vercel**, with no server or always-on process.

## How it works

| Part              | Endpoint                              | Purpose                                                                                                                                                |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Slash commands    | `POST /api/interactions`              | Discord sends a webhook for every `/reminder ...` command. The signature is verified with the **Public Key**.                                          |
| Reminder delivery | `GET /api/cron`                       | Called **every minute** by a free external cron service (cron-job.org). It checks which reminders are due and sends them through the Discord REST API. |
| Database          | PostgreSQL (Vercel/Prisma/Neon, etc.) | Same as before.                                                                                                                                        |

There is no Gateway connection, so the bot shows as **offline** in the member list, but slash commands and reminders work normally.

Why an external cron: the built-in Vercel cron on the Hobby plan may only run once a day, which is not suitable for precisely timed reminders.

## Differences from the old version

- No `client.login()`, `node-cron`, or PM2.
- **Catch-up window (`CATCHUP_MINUTES`, default 5):** if a cron call is late or skipped for a minute, the reminder is still sent as long as it is within the window. A 23:59 reminder is still sent if the call only arrives after midnight.
- **Atomic anti-duplicate:** a reminder is "claimed" in the database before it is sent, so two overlapping cron calls can never send it twice. If sending fails, the claim is released and retried on the next minute.
- The timestamp in the message uses the **actual scheduled time**, not the time the message was sent.
- `/reminder list` now also shows the mentioned role.
- **Weekly, daily, or one-time:** see [Repeat modes](#repeat-modes).

## Repeat modes

Weekly repeats belong to **`/reminder add`** only. `/maintenance_schedule` has no `weekday` option and never repeats weekly.

**`/reminder add`** supports three modes, chosen with the optional `weekday` and `date` options (give at least one of them):

| Mode         | How to enter it                                     | Example                                                                                                                                                                     |
| ------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Weekly**   | `weekday` = a weekday, no `date`                    | `/reminder add weekday:Friday time:07:35 channel:#boss-schedule message:testing timezone:UTC` fires **every Friday**                                                        |
| **Daily**    | `weekday` = **Every day (daily)**, no `date`        | `/reminder add weekday:Every day time:09:00 channel:#announcements message:hello` fires **every day**                                                                       |
| **One-time** | `date` only (`weekday` is worked out from the date) | `/reminder add date:2026-11-19 time:09:00 channel:#announcements message:hello` fires **once**, on Thursday 19 November 2026 at 09:00, and not again the following Thursday |

**`/maintenance_schedule`** (time is always UTC) supports two modes, chosen with the optional `date` option:

| Mode             | How to enter it | Example                                                                                                                                                         |
| ---------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Daily**        | no `date`       | `/maintenance_schedule time:09:00 channel:#announcements` fires **every day** at 09:00 UTC                                                                      |
| **One day only** | `date`          | `/maintenance_schedule date:2026-11-19 time:09:00 channel:#announcements message:Maintenance Update Complete!` fires **once**, on 19 November 2026 at 09:00 UTC |

Details:

- `date` accepts `YYYY-MM-DD` or `19 November 2026`. It is interpreted in the reminder's timezone (always UTC for `/maintenance_schedule`).
- With a `date`, `weekday` is not needed. If you set one anyway it must match the date (e.g. `Friday` + `2026-11-19` is refused, because that date is a Thursday), which catches typos. The date and time must be in the future.
- `/reminder add` with neither `weekday` nor `date` is refused with a message asking you to choose a repeat mode, so a reminder never silently becomes daily. `/maintenance_schedule` without a `date` is daily by design.
- A one-time reminder is switched off automatically after it is sent, and it disappears from `/reminder list`. If it was missed (for example the cron service was down past `CATCHUP_MINUTES`), it is switched off instead of lingering.
- Storage: `run_date` set = one-time, `weekday` NULL = daily, `weekday` 1-7 = weekly.
- `/maintenance_schedule` has no `timezone` option because maintenance times are always UTC. `/reminder add` keeps its `timezone` option.

## Maintenance Schedule feature

Three additional slash commands (registered together with `/reminder` by `npm run deploy-commands`):

| Command                        | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/find_schedule`               | Reads the Notices tab of The Seven Deadly Sins: Origin using `lib/maintenance_checker.js`, finds the latest **Maintenance Schedule** article, and **automatically creates two one-time reminders** in the announcement channel, both pinging **@everyone** (UTC): **(1) new schedule info**, sent right away (the cron job delivers it within about a minute) with the notice title, its ✦ sections (Maintenance Schedule, Compensation, ...) and a **link to the full notice** on the website (e.g. `https://7origin.netmarble.com/en/news/2/393`), and **(2) maintenance finished**, sent at the hour the maintenance **ends** (e.g. 10:00 UTC for `December 9 (Wed) 01:00 - 10:00`) with the window and the compensation section. **Both are deleted from the database automatically** once sent (a missed one is cleaned up too; a failed send is kept and retried). Running it again does not create duplicates (reminder 1 is only created together with a new reminder 2), and a maintenance that is already over is not scheduled. The reply is a "thinking..." message replaced by the result, because reading the site can take longer than Discord's 3-second limit. |
| `/maintenance_schedule`        | Adds a daily maintenance reminder, or one for a single date. No weekly option (use `/reminder add` for weekly). Options: `time` (**UTC**, e.g. `09:00`; `09:00 UTC` is also accepted), `channel`, then optional `date` (only that day; leave it out for every day), `message`, `role`, `mention`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/maintenance_schedule_update` | The maintenance time is only an estimate; use this when it changes. Options: `id` (required), `date` and/or `time` (UTC, at least one). **Postponed to another day:** `id:12 date:2026-12-10` (December 10 (Thu) 01:00 - 10:00 -> the finished message moves to 2026-12-10 10:00 UTC; the weekday is recalculated). A new hour: `id:12 time:11:00`. Both can be combined. The new moment must be in the future; an already sent schedule is gone, so it can't be changed. Only the "maintenance finished" schedule can be changed (not the 📢 info one).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/force_maintenance_update`    | The maintenance **ended earlier** than estimated: moves the "maintenance finished" schedule to **now + 1 minute** (UTC), e.g. now 09:30 with an estimate of 10:00 -> sent at 09:31. The cron job sends it, then the schedule is deleted. Option: `id` (optional; if left out and exactly one maintenance schedule is pending it is used, otherwise the bot lists the pending ids). If the schedule is already due, nothing changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/self_promote_live`           | Announces a livestream. Options: `name` (required, e.g. Cavalitionzs), `url` (required), `message` (default `is live over at`), `role` (default **@everyone**), `channel` (optional; defaults to `SELF_PROMOTE_CHANNEL_ID`). It is stored as a one-time reminder for the **next full minute (UTC)**, so it is posted about a minute after the command (12:00 -> 12:01). Result: `@everyone`, then a **red** embed card with `🔴 **Cavalitionzs** is live over at <url>`, the time, and the YouTube thumbnail. Deleted after it is sent; cancel it before then with `/reminder delete`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/self_promote_content`        | Announces a new video or post. Options: `name`, `title`, `url` (all required), `message` (default `just uploaded`), `role` (default **@everyone**), `channel` (optional; defaults to `SELF_PROMOTE_CHANNEL_ID`). Same timing and clean-up as above. Result: `@everyone`, then an **orange** embed card with `🎬 **Cavalitionzs** just uploaded **<title>** <url>`, the time, and the YouTube thumbnail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Notes:

- Maintenance schedules are stored in the `reminders` table with the column `kind = 'maintenance'` and timezone `UTC`, so they are delivered by the same `/api/cron`. Their IDs appear in `/reminder list` (marked with 🔧; the "new schedule info" reminder is marked with 📢) and they can be removed with `/reminder delete`.
- When the time is changed, the "already sent today" marker is reset so the new time can still fire on the same day.
- `/find_schedule` settings: `ANNOUNCEMENT_CHANNEL_ID` (required for maintenance announcements; set it to your private announcement channel ID) and `MAINTENANCE_REMIND_AT` (optional; `end` = default, send when the maintenance ends; `start` = send when it starts). The bot needs **View Channel**, **Send Messages** and **Mention Everyone** in that channel.
- `/self_promote_live` and `/self_promote_content` use `SELF_PROMOTE_CHANNEL_ID` as their default destination. The optional `channel` option overrides this default.
- Regular reminder embed colours can be configured by channel: `BOSS_SCHEDULE_CHANNEL_ID` uses light blue (`0x0077be`), while `SERVER_RESET_CHANNEL_ID` uses light purple (`0xc3a6ff`). Other channels use cyan (`0x00ffff`). These variables are optional; if unset, reminders use cyan.
- `/reminder delete` permission is based on the reminder destination channel: only Admin/Vice can delete in the designated admin-only channels; in the designated creator-managed channel, the creator can delete their own reminder while Admin/Vice can delete any reminder. Other channels remain Admin/Vice-only.
- The `created_by_user_id` migration tracks creators for reminders created after the update. Existing reminders with no creator recorded can still be deleted by Admin/Vice.
- The `@everyone` role has the same ID as the server; the cron job sends it as a real `@everyone` ping (also when you pick `@everyone` as `role` in `/reminder add`).
- `vercel.json` gives `api/interactions.js` a 60-second duration limit for `/find_schedule`.
- **After updating: run `npm install`, `npm run setup-db` (adds the `kind` and `run_date` columns and makes `weekday` nullable), then `npm run deploy-commands`, and redeploy.** Without `setup-db`, `/reminder list` and `/maintenance_schedule` will fail because the `kind` column does not exist yet, creating a **daily** reminder will fail because `weekday` is still `NOT NULL`, and creating a **one-time** reminder will fail because `run_date` does not exist.
- If `/find_schedule` returns `Access Denied`, the site's server is rejecting requests from Vercel's IPs; see the message in `lib/maintenance_checker.js`. The `DETAIL_URL_TEMPLATE` environment variable is still supported.

## Access control and `/reminder help`

| Command                                                                                                | Who can use it                                                                |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `/reminder help`                                                                                       | Everyone                                                                      |
| `/reminder list`                                                                                       | Everyone                                                                      |
| `/reminder add`, `/reminder timezone`                                                                  | **Vice** role only                                                            |
| `/reminder delete`                                                                                     | Admin/Vice, or the reminder creator in the designated creator-managed channel |
| `/find_schedule`, `/maintenance_schedule`, `/maintenance_schedule_update`, `/force_maintenance_update` | **Vice** role only                                                            |
| `/self_promote_live`, `/self_promote_content`                                                          | **Everyone**                                                                  |

- **Vice** = role ID `V1` (defined in `lib/permissions.js`).
- Anyone else who runs a restricted command gets a private "no permission" reply and nothing is changed.
- The check runs before any command logic, using the `member.roles` that Discord sends in the signed interaction payload, so it cannot be spoofed.
- To change the Vice role without editing code, set the optional environment variables `VICE_ROLE_ID` on Vercel.
- `/reminder help` explains every command and its options; its text is in `lib/help.js`.
- After updating, run `npm run deploy-commands` once so `/reminder help` appears in Discord, then redeploy.

## Setup steps

### 1. Prepare the database

On your computer (needs `.env`, see step 2):

```bash
npm install
npm run setup-db
```

This creates the `reminders` table (including `role_id`, `kind`, `run_date`, `created_by_user_id`, and a nullable `weekday`). It is safe to run again and upgrades older tables. Run it again after deploying this update so the creator-tracking column is added.

### 2. Fill in the local `.env`

Copy `.env.example` to `.env` and fill it in. Generate `CRON_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`DISCORD_PUBLIC_KEY` is in the Developer Portal under **General Information → Public Key**.

### 3. Deploy to Vercel

1. Put the whole contents of this folder in the GitHub repository connected to your Vercel project (replacing the old contents). **Do not commit `.env`.**
2. In Vercel: **Project → Settings → Environment Variables**, add:
   `DISCORD_TOKEN`, `DISCORD_PUBLIC_KEY`, `DATABASE_URL`, `CRON_SECRET`, `NEWS_CHANNEL_ID` (channel for automatic menuSeq=7 Version Special Livestream posts), `ANNOUNCEMENT_CHANNEL_ID` (required for `/find_schedule`), `SELF_PROMOTE_CHANNEL_ID` (required for self-promotion default), `BOSS_SCHEDULE_CHANNEL_ID` (optional; light-blue reminder cards), `SERVER_RESET_CHANNEL_ID` (optional; light-purple reminder cards), `CATCHUP_MINUTES` (optional), `DEFAULT_TIMEZONE`.
   (`CLIENT_ID` and `GUILD_ID` are only used locally to register commands.)
3. Make sure **Framework Preset = Other** and the Root Directory points to this folder.
4. Redeploy after saving the environment variables.

### 4. Connect Discord to Vercel

1. Developer Portal → your application → **General Information** → **Interactions Endpoint URL**.
2. Enter `https://YOUR-PROJECT.vercel.app/api/interactions` and click **Save Changes**.
3. Discord immediately sends a test (PING). If a success message appears, the endpoint is correct.

Register the commands (only once, or whenever `lib/commands.js` changes):

```bash
npm run deploy-commands
```

> Once the Interactions Endpoint URL is set, Discord no longer sends interactions through the Gateway. **Turn off the old bot** (PM2 or `npm start` on a PC) so there are not two processes.

### 5. Set up the external cron (free)

Example with https://cron-job.org (free, minimum interval of one minute, supports custom headers):

1. Create an account, then **Create cronjob**.
2. **URL:** `https://YOUR-PROJECT.vercel.app/api/cron`
3. **Schedule:** every 1 minute.
4. Tab **Advanced → Headers**, add: `Authorization` = `Bearer YOUR_CRON_SECRET`
5. Method **GET**, save, then click **Test run**. A correct result looks like:
   ```json
   { "checked": 9, "sent": [], "skipped": 0, "errors": [] }
   ```
   (`sent` is only filled when a reminder is due.)

If your service does not support custom headers, use `https://.../api/cron?secret=YOUR_CRON_SECRET`. The header is safer because URLs may be written to logs.

## Testing

```bash
npm test
```

Runs offline checks (no database and no Discord): signature verification, command parsing, schedule logic (including past midnight and timezones), cron authentication, anti-duplicate, retry, daily and one-time reminders, and the maintenance schedule commands.

Manual test of the cron endpoint from a terminal:

```bash
curl -H "Authorization: Bearer YOUR_CRON_SECRET" https://YOUR-PROJECT.vercel.app/api/cron
```

## Troubleshooting

| Symptom                                                     | Cause and solution                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discord rejects the Interactions Endpoint URL               | `DISCORD_PUBLIC_KEY` is not set or you have not redeployed. Or Vercel's **Deployment Protection** is blocking the request: open Settings → Deployment Protection and turn off Vercel Authentication for production. Check with `curl -X POST https://.../api/interactions`; the result must be `invalid request signature`, not an HTML login page. |
| `The application did not respond`                           | Discord needs a reply within 3 seconds. Check **Vercel → Logs**. Usually `DATABASE_URL` is wrong or the database is slow on a cold start. Try again; the second request is usually faster.                                                                                                                                                          |
| `/reminder` does not appear                                 | Run `npm run deploy-commands`, then restart Discord (Ctrl+R).                                                                                                                                                                                                                                                                                       |
| `/find_schedule` stays on "thinking..." or returns an error | Check **Vercel → Logs**. `Access Denied` means the notice site rejected the request. A timeout means the site was too slow (the lookup is cut off after 45 seconds).                                                                                                                                                                                |
| Cron test run returns 401                                   | The `Authorization` header is wrong or `CRON_SECRET` on Vercel is different. Redeploy after changing an environment variable.                                                                                                                                                                                                                       |
| Cron returns 500 `CRON_SECRET is not configured`            | The environment variable is not set on Vercel.                                                                                                                                                                                                                                                                                                      |
| `errors` contains `Discord API 403`                         | The bot lacks **View Channel** and **Send Messages** permission in that channel.                                                                                                                                                                                                                                                                    |
| `errors` contains `Discord API 404`                         | The channel was deleted or the ID is wrong.                                                                                                                                                                                                                                                                                                         |
| A role does not trigger a notification                      | Enable **Allow anyone to @mention this role** on that role, or give the bot's role the **Mention @everyone, @here, and All Roles** permission.                                                                                                                                                                                                      |
| Reminder is a few minutes late                              | Accuracy depends on the external cron service. The message still shows the correct scheduled time. Increase `CATCHUP_MINUTES` if reminders are often missed.                                                                                                                                                                                        |

## Notes

- Vercel Hobby is for non-commercial use only.
- cron-job.org limits each request to a 30-second timeout; this function finishes well within that.
- One thing remains outside our control: if the external cron service is down for longer than `CATCHUP_MINUTES`, reminders in that period are missed and are not sent afterwards.
- **Security:** do not commit `.env`. If the bot token or connection string was ever shared (for example uploaded to a chat or a public repo), reset it immediately.

# Discord Reminder Bot, Serverless version (Vercel + external cron)

A weekly, daily, or one-time reminder bot that runs **entirely on Vercel**, with no server or always-on process.

## How it works

| Part              | Endpoint                              | Purpose                                                                                                                                                |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Slash commands    | `POST /api/interactions`              | Discord sends a webhook for every `/reminder ...` command. The signature is verified with the **Public Key**.                                          |
| Reminder delivery | `GET /api/cron`                       | Called **every minute** by a free external cron service (cron-job.org). It checks which reminders are due and sends them through the Discord REST API. |
| Database          | PostgreSQL (Vercel/Prisma/Neon, etc.) | Same as before.                                                                                                                                        |

There is no Gateway connection, so the bot shows as **offline** in the member list, but slash commands and reminders work normally.

Why an external cron: the built-in Vercel cron on the Hobby plan may only run once a day, which is not suitable for precisely timed reminders.

## Differences from the old version

- No `client.login()`, `node-cron`, or PM2.
- **Catch-up window (`CATCHUP_MINUTES`, default 5):** if a cron call is late or skipped for a minute, the reminder is still sent as long as it is within the window. A 23:59 reminder is still sent if the call only arrives after midnight.
- **Atomic anti-duplicate:** a reminder is "claimed" in the database before it is sent, so two overlapping cron calls can never send it twice. If sending fails, the claim is released and retried on the next minute.
- The timestamp in the message uses the **actual scheduled time**, not the time the message was sent.
- `/reminder list` now also shows the mentioned role.
- **Weekly, daily, or one-time:** see [Repeat modes](#repeat-modes).

## Repeat modes

Weekly repeats belong to **`/reminder add`** only. `/maintenance_schedule` has no `weekday` option and never repeats weekly.

**`/reminder add`** supports three modes, chosen with the optional `weekday` and `date` options (give at least one of them):

| Mode         | How to enter it                                     | Example                                                                                                                                                                     |
| ------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Weekly**   | `weekday` = a weekday, no `date`                    | `/reminder add weekday:Friday time:07:35 channel:#boss-schedule message:testing timezone:UTC` fires **every Friday**                                                        |
| **Daily**    | `weekday` = **Every day (daily)**, no `date`        | `/reminder add weekday:Every day time:09:00 channel:#announcements message:hello` fires **every day**                                                                       |
| **One-time** | `date` only (`weekday` is worked out from the date) | `/reminder add date:2026-11-19 time:09:00 channel:#announcements message:hello` fires **once**, on Thursday 19 November 2026 at 09:00, and not again the following Thursday |

**`/maintenance_schedule`** (time is always UTC) supports two modes, chosen with the optional `date` option:

| Mode             | How to enter it | Example                                                                                                                                                         |
| ---------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Daily**        | no `date`       | `/maintenance_schedule time:09:00 channel:#announcements` fires **every day** at 09:00 UTC                                                                      |
| **One day only** | `date`          | `/maintenance_schedule date:2026-11-19 time:09:00 channel:#announcements message:Maintenance Update Complete!` fires **once**, on 19 November 2026 at 09:00 UTC |

Details:

- `date` accepts `YYYY-MM-DD` or `19 November 2026`. It is interpreted in the reminder's timezone (always UTC for `/maintenance_schedule`).
- With a `date`, `weekday` is not needed. If you set one anyway it must match the date (e.g. `Friday` + `2026-11-19` is refused, because that date is a Thursday), which catches typos. The date and time must be in the future.
- `/reminder add` with neither `weekday` nor `date` is refused with a message asking you to choose a repeat mode, so a reminder never silently becomes daily. `/maintenance_schedule` without a `date` is daily by design.
- A one-time reminder is switched off automatically after it is sent, and it disappears from `/reminder list`. If it was missed (for example the cron service was down past `CATCHUP_MINUTES`), it is switched off instead of lingering.
- Storage: `run_date` set = one-time, `weekday` NULL = daily, `weekday` 1-7 = weekly.
- `/maintenance_schedule` has no `timezone` option because maintenance times are always UTC. `/reminder add` keeps its `timezone` option.

## Maintenance Schedule feature

Three additional slash commands (registered together with `/reminder` by `npm run deploy-commands`):

| Command                        | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/find_schedule`               | Reads the Notices tab of The Seven Deadly Sins: Origin using `lib/maintenance_checker.js`, finds the latest **Maintenance Schedule** article, and **automatically creates two one-time reminders** in the announcement channel, both pinging **@everyone** (UTC): **(1) new schedule info**, sent right away (the cron job delivers it within about a minute) with the notice title, its ✦ sections (Maintenance Schedule, Compensation, ...) and a **link to the full notice** on the website (e.g. `https://7origin.netmarble.com/en/news/2/393`), and **(2) maintenance finished**, sent at the hour the maintenance **ends** (e.g. 10:00 UTC for `December 9 (Wed) 01:00 - 10:00`) with the window and the compensation section. **Both are deleted from the database automatically** once sent (a missed one is cleaned up too; a failed send is kept and retried). Running it again does not create duplicates (reminder 1 is only created together with a new reminder 2), and a maintenance that is already over is not scheduled. The reply is a "thinking..." message replaced by the result, because reading the site can take longer than Discord's 3-second limit. |
| `/maintenance_schedule`        | Adds a daily maintenance reminder, or one for a single date. No weekly option (use `/reminder add` for weekly). Options: `time` (**UTC**, e.g. `09:00`; `09:00 UTC` is also accepted), `channel`, then optional `date` (only that day; leave it out for every day), `message`, `role`, `mention`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/maintenance_schedule_update` | The maintenance time is only an estimate; use this when it changes. Options: `id` (required), `date` and/or `time` (UTC, at least one). **Postponed to another day:** `id:12 date:2026-12-10` (December 10 (Thu) 01:00 - 10:00 -> the finished message moves to 2026-12-10 10:00 UTC; the weekday is recalculated). A new hour: `id:12 time:11:00`. Both can be combined. The new moment must be in the future; an already sent schedule is gone, so it can't be changed. Only the "maintenance finished" schedule can be changed (not the 📢 info one).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/force_maintenance_update`    | The maintenance **ended earlier** than estimated: moves the "maintenance finished" schedule to **now + 1 minute** (UTC), e.g. now 09:30 with an estimate of 10:00 -> sent at 09:31. The cron job sends it, then the schedule is deleted. Option: `id` (optional; if left out and exactly one maintenance schedule is pending it is used, otherwise the bot lists the pending ids). If the schedule is already due, nothing changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/self_promote_live`           | Announces a livestream. Options: `name` (required, e.g. Cavalitionzs), `url` (required), `message` (default `is live over at`), `role` (default **@everyone**), `channel` (optional; defaults to `SELF_PROMOTE_CHANNEL_ID`). It is stored as a one-time reminder for the **next full minute (UTC)**, so it is posted about a minute after the command (12:00 -> 12:01). Result: `@everyone`, then a **red** embed card with `🔴 **Cavalitionzs** is live over at <url>`, the time, and the YouTube thumbnail. Deleted after it is sent; cancel it before then with `/reminder delete`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/self_promote_content`        | Announces a new video or post. Options: `name`, `title`, `url` (all required), `message` (default `just uploaded`), `role` (default **@everyone**), `channel` (optional; defaults to `SELF_PROMOTE_CHANNEL_ID`). Same timing and clean-up as above. Result: `@everyone`, then an **orange** embed card with `🎬 **Cavalitionzs** just uploaded **<title>** <url>`, the time, and the YouTube thumbnail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Notes:

- Maintenance schedules are stored in the `reminders` table with the column `kind = 'maintenance'` and timezone `UTC`, so they are delivered by the same `/api/cron`. Their IDs appear in `/reminder list` (marked with 🔧; the "new schedule info" reminder is marked with 📢) and they can be removed with `/reminder delete`.
- When the time is changed, the "already sent today" marker is reset so the new time can still fire on the same day.
- `/find_schedule` settings: `ANNOUNCEMENT_CHANNEL_ID` (required for maintenance announcements; set it to your private announcement channel ID) and `MAINTENANCE_REMIND_AT` (optional; `end` = default, send when the maintenance ends; `start` = send when it starts). The bot needs **View Channel**, **Send Messages** and **Mention Everyone** in that channel.
- `/self_promote_live` and `/self_promote_content` use `SELF_PROMOTE_CHANNEL_ID` as their default destination. The optional `channel` option overrides this default.
- Regular reminder embed colours can be configured by channel: `BOSS_SCHEDULE_CHANNEL_ID` uses light blue (`0x0077be`), while `SERVER_RESET_CHANNEL_ID` uses light purple (`0xc3a6ff`). Other channels use cyan (`0x00ffff`). These variables are optional; if unset, reminders use cyan.
- `/reminder delete` permission is based on the reminder destination channel: only Admin/Vice can delete in the designated admin-only channels; in the designated creator-managed channel, the creator can delete their own reminder while Admin/Vice can delete any reminder. Other channels remain Admin/Vice-only.
- The `created_by_user_id` migration tracks creators for reminders created after the update. Existing reminders with no creator recorded can still be deleted by Admin/Vice.
- The `@everyone` role has the same ID as the server; the cron job sends it as a real `@everyone` ping (also when you pick `@everyone` as `role` in `/reminder add`).
- `vercel.json` gives `api/interactions.js` a 60-second duration limit for `/find_schedule`.
- **After updating: run `npm install`, `npm run setup-db` (adds the `kind` and `run_date` columns and makes `weekday` nullable), then `npm run deploy-commands`, and redeploy.** Without `setup-db`, `/reminder list` and `/maintenance_schedule` will fail because the `kind` column does not exist yet, creating a **daily** reminder will fail because `weekday` is still `NOT NULL`, and creating a **one-time** reminder will fail because `run_date` does not exist.
- If `/find_schedule` returns `Access Denied`, the site's server is rejecting requests from Vercel's IPs; see the message in `lib/maintenance_checker.js`. The `DETAIL_URL_TEMPLATE` environment variable is still supported.

## Access control and `/reminder help`

| Command                                                                                                | Who can use it                                                                |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `/reminder help`                                                                                       | Everyone                                                                      |
| `/reminder list`                                                                                       | Everyone                                                                      |
| `/reminder add`, `/reminder timezone`                                                                  | **Vice** role only                                                            |
| `/reminder delete`                                                                                     | Admin/Vice, or the reminder creator in the designated creator-managed channel |
| `/find_schedule`, `/maintenance_schedule`, `/maintenance_schedule_update`, `/force_maintenance_update` | **Vice** role only                                                            |
| `/self_promote_live`, `/self_promote_content`                                                          | **Everyone**                                                                  |

- **Vice** = role ID `V1` (defined in `lib/permissions.js`).
- Anyone else who runs a restricted command gets a private "no permission" reply and nothing is changed.
- The check runs before any command logic, using the `member.roles` that Discord sends in the signed interaction payload, so it cannot be spoofed.
- To change the Vice role without editing code, set the optional environment variables `VICE_ROLE_ID` on Vercel.
- `/reminder help` explains every command and its options; its text is in `lib/help.js`.
- After updating, run `npm run deploy-commands` once so `/reminder help` appears in Discord, then redeploy.

## Setup steps

### 1. Prepare the database

On your computer (needs `.env`, see step 2):

```bash
npm install
npm run setup-db
```

This creates the `reminders` table (including `role_id`, `kind`, `run_date`, `created_by_user_id`, and a nullable `weekday`). It is safe to run again and upgrades older tables. Run it again after deploying this update so the creator-tracking column is added.

### 2. Fill in the local `.env`

Copy `.env.example` to `.env` and fill it in. Generate `CRON_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`DISCORD_PUBLIC_KEY` is in the Developer Portal under **General Information → Public Key**.

### 3. Deploy to Vercel

1. Put the whole contents of this folder in the GitHub repository connected to your Vercel project (replacing the old contents). **Do not commit `.env`.**
2. In Vercel: **Project → Settings → Environment Variables**, add:
   `DISCORD_TOKEN`, `DISCORD_PUBLIC_KEY`, `DATABASE_URL`, `CRON_SECRET`, `NEWS_CHANNEL_ID` (channel for automatic menuSeq=7 Version Special Livestream posts), `ANNOUNCEMENT_CHANNEL_ID` (required for `/find_schedule`), `SELF_PROMOTE_CHANNEL_ID` (required for self-promotion default), `BOSS_SCHEDULE_CHANNEL_ID` (optional; light-blue reminder cards), `SERVER_RESET_CHANNEL_ID` (optional; light-purple reminder cards), `CATCHUP_MINUTES` (optional), `DEFAULT_TIMEZONE`.
   (`CLIENT_ID` and `GUILD_ID` are only used locally to register commands.)
3. Make sure **Framework Preset = Other** and the Root Directory points to this folder.
4. Redeploy after saving the environment variables.

### 4. Connect Discord to Vercel

1. Developer Portal → your application → **General Information** → **Interactions Endpoint URL**.
2. Enter `https://YOUR-PROJECT.vercel.app/api/interactions` and click **Save Changes**.
3. Discord immediately sends a test (PING). If a success message appears, the endpoint is correct.

Register the commands (only once, or whenever `lib/commands.js` changes):

```bash
npm run deploy-commands
```

> Once the Interactions Endpoint URL is set, Discord no longer sends interactions through the Gateway. **Turn off the old bot** (PM2 or `npm start` on a PC) so there are not two processes.

### 5. Set up the external cron (free)

Example with https://cron-job.org (free, minimum interval of one minute, supports custom headers):

1. Create an account, then **Create cronjob**.
2. **URL:** `https://YOUR-PROJECT.vercel.app/api/cron`
3. **Schedule:** every 1 minute.
4. Tab **Advanced → Headers**, add: `Authorization` = `Bearer YOUR_CRON_SECRET`
5. Method **GET**, save, then click **Test run**. A correct result looks like:
   ```json
   { "checked": 9, "sent": [], "skipped": 0, "errors": [] }
   ```
   (`sent` is only filled when a reminder is due.)

If your service does not support custom headers, use `https://.../api/cron?secret=YOUR_CRON_SECRET`. The header is safer because URLs may be written to logs.

## Testing

```bash
npm test
```

Runs offline checks (no database and no Discord): signature verification, command parsing, schedule logic (including past midnight and timezones), cron authentication, anti-duplicate, retry, daily and one-time reminders, and the maintenance schedule commands.

Manual test of the cron endpoint from a terminal:

```bash
curl -H "Authorization: Bearer YOUR_CRON_SECRET" https://YOUR-PROJECT.vercel.app/api/cron
```

## Troubleshooting

| Symptom                                                     | Cause and solution                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discord rejects the Interactions Endpoint URL               | `DISCORD_PUBLIC_KEY` is not set or you have not redeployed. Or Vercel's **Deployment Protection** is blocking the request: open Settings → Deployment Protection and turn off Vercel Authentication for production. Check with `curl -X POST https://.../api/interactions`; the result must be `invalid request signature`, not an HTML login page. |
| `The application did not respond`                           | Discord needs a reply within 3 seconds. Check **Vercel → Logs**. Usually `DATABASE_URL` is wrong or the database is slow on a cold start. Try again; the second request is usually faster.                                                                                                                                                          |
| `/reminder` does not appear                                 | Run `npm run deploy-commands`, then restart Discord (Ctrl+R).                                                                                                                                                                                                                                                                                       |
| `/find_schedule` stays on "thinking..." or returns an error | Check **Vercel → Logs**. `Access Denied` means the notice site rejected the request. A timeout means the site was too slow (the lookup is cut off after 45 seconds).                                                                                                                                                                                |
| Cron test run returns 401                                   | The `Authorization` header is wrong or `CRON_SECRET` on Vercel is different. Redeploy after changing an environment variable.                                                                                                                                                                                                                       |
| Cron returns 500 `CRON_SECRET is not configured`            | The environment variable is not set on Vercel.                                                                                                                                                                                                                                                                                                      |
| `errors` contains `Discord API 403`                         | The bot lacks **View Channel** and **Send Messages** permission in that channel.                                                                                                                                                                                                                                                                    |
| `errors` contains `Discord API 404`                         | The channel was deleted or the ID is wrong.                                                                                                                                                                                                                                                                                                         |
| A role does not trigger a notification                      | Enable **Allow anyone to @mention this role** on that role, or give the bot's role the **Mention @everyone, @here, and All Roles** permission.                                                                                                                                                                                                      |
| Reminder is a few minutes late                              | Accuracy depends on the external cron service. The message still shows the correct scheduled time. Increase `CATCHUP_MINUTES` if reminders are often missed.                                                                                                                                                                                        |

## Notes

- Vercel Hobby is for non-commercial use only.
- cron-job.org limits each request to a 30-second timeout; this function finishes well within that.
- One thing remains outside our control: if the external cron service is down for longer than `CATCHUP_MINUTES`, reminders in that period are missed and are not sent afterwards.
- **Security:** do not commit `.env`. If the bot token or connection string was ever shared (for example uploaded to a chat or a public repo), reset it immediately.
