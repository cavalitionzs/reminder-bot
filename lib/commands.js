const { SlashCommandBuilder, ChannelType } = require("discord.js");

const weekdays = [
  ["Monday", "1"],
  ["Tuesday", "2"],
  ["Wednesday", "3"],
  ["Thursday", "4"],
  ["Friday", "5"],
  ["Saturday", "6"],
  ["Sunday", "7"],
];

// Weekly choices plus "Every day" (stored as weekday NULL = daily).
const weekdayChoices = [...weekdays, ["Every day (daily)", "daily"]];

const reminderCommand = new SlashCommandBuilder()
  .setName("reminder")
  .setDescription("Manage reminders (weekly, daily, or one-time)")
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Add a weekly, daily, or one-time reminder")
      .addStringOption((option) =>
        option
          .setName("time")
          .setDescription("24-hour time, e.g. 18:00")
          .setRequired(true),
      )
      .addChannelOption((option) =>
        option
          .setName("channel")
          .setDescription("Where the reminder is sent")
          .setRequired(true)
          .addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
          ),
      )
      .addStringOption((option) =>
        option
          .setName("message")
          .setDescription("Reminder text")
          .setRequired(true)
          .setMaxLength(1500),
      )
      .addStringOption((option) =>
        option
          .setName("date")
          .setDescription("One-time: YYYY-MM-DD or 19 November 2026 (weekday is then optional)")
          .setRequired(false),
      )
      .addStringOption((option) =>
        option
          .setName("weekday")
          .setDescription("Repeat: a weekday (weekly) or Every day (daily). Not needed with a date")
          .setRequired(false)
          .addChoices(...weekdayChoices.map(([name, value]) => ({ name, value }))),
      )
      .addStringOption((option) =>
        option
          .setName("timezone")
          .setDescription("IANA timezone; defaults to Asia/Jakarta")
          .setRequired(false),
      )
      .addBooleanOption((option) =>
        option
          .setName("mention")
          .setDescription("Mention you when sending?")
          .setRequired(false),
      )
      .addRoleOption((option) =>
        option
          .setName("role")
          .setDescription("Role to mention")
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName("list").setDescription("List this server’s active reminders"),
  )
  .addSubcommand((sub) =>
    sub
      .setName("help")
      .setDescription("Show every available feature and how to use it"),
  )
  .addSubcommand((sub) =>
    sub
      .setName("delete")
      .setDescription("Delete a reminder by its ID")
      .addIntegerOption((option) =>
        option
          .setName("id")
          .setDescription("Reminder ID")
          .setRequired(true)
          .setMinValue(1),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName("timezone").setDescription("Show the default timezone"),
  );

const findScheduleCommand = new SlashCommandBuilder()
  .setName("find_schedule")
  .setDescription("Read the latest maintenance notice and schedule its @everyone reminder");

const maintenanceScheduleCommand = new SlashCommandBuilder()
  .setName("maintenance_schedule")
  .setDescription("Add a one-time maintenance reminder on a specific date (UTC, no repeat)")
  .addStringOption((option) =>
    option
      .setName("date")
      .setDescription("UTC date: YYYY-MM-DD or 19 November 2026")
      .setRequired(true),
  )
  .addStringOption((option) =>
    option
      .setName("time")
      .setDescription("UTC time, 24-hour, e.g. 09:00")
      .setRequired(true),
  )
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Where the reminder is sent")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  )
  .addStringOption((option) =>
    option
      .setName("message")
      .setDescription("Reminder text (optional)")
      .setRequired(false)
      .setMaxLength(1500),
  )
  .addBooleanOption((option) =>
    option
      .setName("mention")
      .setDescription("Mention you when sending?")
      .setRequired(false),
  )
  .addRoleOption((option) =>
    option
      .setName("role")
      .setDescription("Role to mention")
      .setRequired(false),
  );

const maintenanceScheduleUpdateCommand = new SlashCommandBuilder()
  .setName("maintenance_schedule_update")
  .setDescription("Change the UTC date and/or time of a maintenance schedule (e.g. postponed)")
  .addIntegerOption((option) =>
    option
      .setName("id")
      .setDescription("Maintenance schedule ID (see /reminder list)")
      .setRequired(true)
      .setMinValue(1),
  )
  .addStringOption((option) =>
    option
      .setName("date")
      .setDescription("New UTC date: YYYY-MM-DD or 10 December 2026 (optional)")
      .setRequired(false),
  )
  .addStringOption((option) =>
    option
      .setName("time")
      .setDescription("New UTC time, 24-hour, e.g. 10:00 (optional)")
      .setRequired(false),
  );

const forceMaintenanceScheduleUpdateCommand = new SlashCommandBuilder()
  .setName("force_maintenance_schedule_update")
  .setDescription("Maintenance ended early: send the finished message in 1 minute")
  .addIntegerOption((option) =>
    option
      .setName("id")
      .setDescription("Maintenance schedule ID (optional if only one is pending)")
      .setRequired(false)
      .setMinValue(1),
  );

module.exports = [
  reminderCommand.toJSON(),
  findScheduleCommand.toJSON(),
  maintenanceScheduleCommand.toJSON(),
  maintenanceScheduleUpdateCommand.toJSON(),
  forceMaintenanceScheduleUpdateCommand.toJSON(),
];
