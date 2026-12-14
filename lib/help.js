// Content of /reminder help.
function buildHelpEmbed() {
  return {
    title: '📖 Reminder Bot Help',
    description:
      'Weekly, daily, or one-time reminders, plus maintenance schedule reminders.\n\n' +
      '📢 **Notice for members**\n' +
      'You can use **`/reminder help`**, **`/reminder list`**, **`/self-promote-live`** and **`/self-promote-content`**. ' +
      'Use `/reminder list` to see the full details of every active reminder in this server. ' +
      'Regular reminder and maintenance management commands are limited to members with the **Vice** role.\n\n' +
      '✅ = everyone can use it · 🔒 = **Vice** role only',
    color: 0x7652d4,
    fields: [
      {
        name: '✅ `/reminder help`',
        value: 'Shows this message.',
      },
      {
        name: '✅ `/reminder list`',
        value:
          'Lists all active reminders in this server (ID, repeat mode, time, timezone, channel, role). ' +
          'Maintenance schedules are marked 🔧.',
      },
      {
        name: '🔒 `/reminder add`',
        value:
          'Creates a reminder.\n' +
          '**Required:** `time` (24-hour, e.g. `18:00`), `channel`, `message`\n' +
          '**Repeat (give `weekday` and/or `date`):**\n' +
          '• Weekly: `weekday:Friday`\n' +
          '• Daily: `weekday:Every day (daily)`\n' +
          '• One-time: `date:2026-11-19` or `19 November 2026`\n' +
          '**Optional:** `timezone` (default Asia/Jakarta), `role` (role to mention), `mention` (mention you)\n' +
          'Example: `/reminder add weekday:Friday time:07:35 channel:#boss-schedule message:Boss time!`',
      },
      {
        name: '✅ `/reminder delete`',
        value:
          'Deletes a scheduled reminder by `id` (see `/reminder list`). In channel `1580501750865989642`, only the creator of that scheduled post, Admin, or Vice can delete it. In all other channels, only Admin or Vice can delete reminders.',
      },
      {
        name: '🔒 `/reminder timezone`',
        value: 'Shows the default timezone used for new reminders.',
      },
      {
        name: '🔒 `/find schedule`',
        value:
          'Reads the latest **Maintenance Schedule** notice from the game website and creates two reminders ' +
          'in the announcement channel (both mention @everyone, UTC):\n' +
          '1️⃣ **New schedule info**: sent right away (within about a minute) with the notice title, its ✦ sections and a link to the full notice.\n' +
          '2️⃣ **Maintenance finished**: sent when the maintenance ends (e.g. 10:00 UTC) with the compensation info.\n' +
          'Both are deleted automatically after they are sent. Running it again will not create duplicates.',
      },
      {
        name: '🔒 `/find dev-note`',
        value:
          'Finds the latest Developer Note from The Seven Deadly Sins: Origin using the game news API. ' +
          'Displays the article title, publication date, readable content (up to the Discord message limit), and a link to the full article.',
      },
      {
        name: '🔒 `/maintenance-schedule`',
        value:
          'Adds a one-time maintenance reminder (UTC, no repeat).\n' +
          '**Required:** `date`, `time` (UTC, e.g. `09:00`), `channel`\n' +
          '**Optional:** `message`, `role`, `mention`',
      },
      {
        name: '🔒 `/maintenance-schedule-update`',
        value:
          'The maintenance time is only an estimate. Use this when it changes.\n' +
          'Options: `id` (see `/reminder list`), `date` and/or `time` (UTC).\n' +
          'Postponed a day: `id:12 date:2026-12-10` · New hour: `id:12 time:11:00`.\n' +
          'Only the \"maintenance finished\" schedule can be changed.'
      },
      {
        name: '🔒 `/force-maintenance-update`',
        value:
          'The maintenance finished earlier than estimated: moves the \"maintenance finished\" message to now + 1 minute ' +
          '(e.g. now 09:30 UTC -> sent at 09:31 instead of 10:00), then the schedule is deleted.\n' +
          'Option: `id` (optional when only one maintenance schedule is pending).',
      },
      {
        name: '✅ `/self-promote-live`',
        value:
          'Announces a livestream. It is posted about **1 minute** after you run the command.\n' +
          '**Required:** `name` (e.g. Cavalitionzs), `url`\n' +
          '**Optional:** `message` (default: is live over at), `role` (default: @everyone), `channel` (default: announcement channel)\n' +
          'Result: `@everyone`, then a red card: `🔴 Cavalitionzs is live over at <url>`.',
      },
      {
        name: '✅ `/self-promote-content`',
        value:
          'Announces a new video or post, posted about **1 minute** after you run the command.\n' +
          '**Required:** `name`, `title`, `url`\n' +
          '**Optional:** `message` (default: just uploaded), `role` (default: @everyone), `channel` (default: self-promotion channel)\n' +
          'Result: `@everyone`, then an orange card: `🎬 Cavalitionzs just uploaded <title> <url>`.\n' +
          'Cancel before it is posted with `/reminder delete`.',
      },
    ],
    footer: { text: 'Restricted commands require the Vice role; reminder deletion follows channel ownership rules and Admin/Vice override.' },
  };
}

module.exports = { buildHelpEmbed };
