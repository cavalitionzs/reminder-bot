// Access control for slash commands.
//
// Allowed to run restricted commands:
//   - the Admin (user id below), or
//   - any member who has the "Vice" role (role id below).
// Everyone else may only use /reminder help and /reminder list.
//
// The IDs can be overridden with the ADMIN_USER_ID and VICE_ROLE_ID
// environment variables; the defaults are the real values for this bot.
const DEFAULT_ADMIN_USER_ID = '396725978761789451';
const DEFAULT_VICE_ROLE_ID = '1568599993021890591';

// Subcommands of /reminder that anyone may use.
const PUBLIC_REMINDER_SUBCOMMANDS = new Set(['help', 'list']);

function getAdminUserId() {
  return process.env.ADMIN_USER_ID || DEFAULT_ADMIN_USER_ID;
}
function getViceRoleId() {
  return process.env.VICE_ROLE_ID || DEFAULT_VICE_ROLE_ID;
}

function getUserId(interaction) {
  return (
    (interaction.member && interaction.member.user && interaction.member.user.id) ||
    (interaction.user && interaction.user.id) ||
    null
  );
}

// Discord includes the member's role IDs in interaction.member.roles.
// The payload is signed by Discord, so it cannot be forged by the user.
function isAuthorized(interaction) {
  const userId = getUserId(interaction);
  if (userId && String(userId) === String(getAdminUserId())) return true;
  const roles = (interaction.member && interaction.member.roles) || [];
  return roles.map(String).includes(String(getViceRoleId()));
}

// Is this interaction a command that everyone may use?
function isPublicCommand(interaction) {
  const data = interaction.data || {};
  if (data.name !== 'reminder') return false;
  const sub = data.options && data.options[0];
  return Boolean(sub && PUBLIC_REMINDER_SUBCOMMANDS.has(sub.name));
}

function canUse(interaction) {
  return isPublicCommand(interaction) || isAuthorized(interaction);
}

const DENIED_MESSAGE =
  '⛔ You don\'t have permission to use this command. ' +
  'It is limited to the Admin and members with the **Vice** role.\n' +
  'You can still use `/reminder list` and `/reminder help`.';

module.exports = {
  DEFAULT_ADMIN_USER_ID,
  DEFAULT_VICE_ROLE_ID,
  isAuthorized,
  isPublicCommand,
  canUse,
  getUserId,
  DENIED_MESSAGE,
};
