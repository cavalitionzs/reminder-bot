// Content of /reminder help.
function buildHelpEmbed() {
  return {
    title: '📖 Reminder Bot Help',
    description:
      'Weekly, daily, or one-time reminders, plus automatically discovered game schedules and news.\n\n' +
      '📢 **Notice for members**\n' +
      'Use **`/reminder help`**, **`/reminder list`**, **`/self-promote-live`** and **`/self-promote-content`** to view help, reminders, or create promotions. ' +
      'Use `/reminder list` to see active reminders in this server, including automatically created maintenance and livestream reminders. ' +
      'Reminder and maintenance management commands are limited to members with the **Vice** role unless stated otherwise.\n\n' +
      '✅ = everyone can use it · 🔒 = **Vice** role only · 🤖 = automatic (no command required)',
    color: 0x7652d4,
    fields: [
      {
        name: '✅ `/reminder help`',
        value: 'Shows this help message.',
      },
      {
        name: '✅ `/reminder list`',
        value:
          'Lists active reminders in this server, including ID, repeat mode, date, time, timezone, channel and role. ' +
          'Markers: 🔧 maintenance finished · 📢 maintenance notice · 🔴 automatic livestream · 📣 promotion.',
      },
      {
        name: '🔒 `/reminder add`',
        value:
          'Creates a reminder.\n' +
          '**Required:** `time` (24-hour, e.g. `18:00`), `channel`, `message`\n' +
          '**Repeat (provide `weekday` and/or `date`):**\n' +
          '• Weekly: `weekday:Friday`\n' +
          '• Daily: `weekday:Every day (daily)`\n' +
          '• One-time: `date:2026-12-23`\n' +
          '**Optional:** `timezone` (default Asia/Jakarta), `role` (role to mention), `mention` (mention you)\n' +
          'Example: `/reminder add weekday:Friday time:07:35 channel:#boss-schedule message:Boss time!`',
      },
      {
        name: '🔒 `/reminder delete`',
        value:
          'Deletes a scheduled reminder by `id` (see `/reminder list`). In the configured self-promotion channel, only the creator of that scheduled post, Admin, or Vice can delete it. In other channels, only Admin or Vice can delete reminders.',
      },
      {
        name: '🔒 `/reminder timezone`',
        value: 'Shows the default timezone used for new reminders.',
      },
      {
        name: '🤖 Automatic Maintenance Schedule',
        value:
          'The cron job automatically checks the latest **Maintenance Schedule** article. No one needs to run `/find schedule` for routine discovery.\n' +
          'When a new upcoming schedule is found, the bot creates two reminders in `ANNOUNCEMENT CHANNEL` (UTC, with @everyone):\n' +
          '1️⃣ **Maintenance notice:** posts the schedule details and article link shortly after discovery.\n' +
          '2️⃣ **Maintenance finished:** posts the finish/compensation information at the scheduled maintenance end time.\n' +
          'Repeated checks do not create duplicate reminders. One-time reminders are removed after they are sent.',
      },
      {
        name: '🔒 `/find schedule`',
        value:
          'Manually checks the latest **Maintenance Schedule** article and schedules the same two announcements described above. This is available as a manual check; automatic discovery already runs through cron.',
      },
      {
        name: '🤖 Automatic Developer Note',
        value:
          'The cron job checks the latest **The Seven Deadly Sins: Origin Developer Note**. When a new article is found, the bot posts its announcement in `DEV NOTES CHANNEL`. No command is required, and processed articles are not announced repeatedly.',
      },
      {
        name: '🤖 Automatic Special Livestream / News',
        value:
          'The cron job checks the latest **Special Livestream** article and publishes a news announcement in `NEWS CHANNEL`. No command is required.\n' +
          'The bot also reads the **Official Livestream Schedule** section. For each valid future date and time (UTC), it automatically creates a one-time 🔴 reminder in the same news channel.\n' +
          'If the article or its livestream date/time has already been processed, the database uniqueness check prevents duplicate announcements and reminders. `/reminder list` shows these reminders with the 🔴 marker.',
      },
      {
        name: '🔒 `/maintenance-schedule`',
        value:
          'Manually adds a one-time maintenance reminder (UTC, no repeat).\n' +
          '**Required:** `date`, `time` (UTC, 24-hour, e.g. `09:00`), `channel`\n' +
          '**Optional:** `message`, `role`, `mention`',
      },
      {
        name: '🔒 `/maintenance-schedule-update`',
        value:
          'Changes the UTC date and/or time of a pending maintenance schedule (for example, when maintenance is postponed).\n' +
          '**Required:** `id` (see `/reminder list`)\n' +
          '**Optional:** `date`, `time` (provide at least one).\n' +
          'Examples: `id:12 date:2026-12-24` · `id:12 time:11:00`. Only the maintenance-finished reminder can be changed.',
      },
      {
        name: '🔒 `/force-maintenance-update`',
        value:
          'Use when maintenance finishes earlier than estimated. Moves the pending maintenance-finished announcement to about 1 minute from now.\n' +
          '**Optional:** `id` (can be omitted when only one maintenance schedule is pending).',
      },
      {
        name: '✅ `/self-promote-live`',
        value:
          'Schedules a livestream promotion to be posted about **1 minute** after the command.\n' +
          '**Required:** `name`, `url`\n' +
          '**Optional:** `message` (default: is live over at), `role` (default: @everyone), `channel` (default: announcement channel).',
      },
      {
        name: '✅ `/self-promote-content`',
        value:
          'Schedules a new video/post promotion to be posted about **1 minute** after the command.\n' +
          '**Required:** `name`, `title`, `url`\n' +
          '**Optional:** `message` (default: just uploaded), `role` (default: @everyone), `channel` (default: self-promotion channel).\n' +
          'Cancel a pending promotion with `/reminder delete`.',
      },
    ],
    footer: {
      text: 'Automatic discovery runs through cron. Restricted commands require the Vice role; deletion follows channel ownership rules and Admin/Vice override.',
    },
  };
}

module.exports = { buildHelpEmbed };
