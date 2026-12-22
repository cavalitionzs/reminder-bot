// Access control for slash commands.
//
// Allowed to run restricted commands:
//   - the Admin (user id below), or
//   - any member who has the "Vice" role (role id below).
// Everyone else may only use /reminder help, /reminder list,
// /self-promote-live and /self-promote-content.
//

const config = require('./config');

// Subcommands of /reminder that anyone may use.
const PUBLIC_REMINDER_SUBCOMMANDS = new Set(['help', 'list', 'delete']);
// Top-level commands that any member may use.
const PUBLIC_COMMANDS = new Set(['self-promote-live', 'self-promote-content']);

function getAdminUserId() {
  return config.adminUserId;
}
function getViceRoleId() {
  return config.viceRoleId;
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
  if (PUBLIC_COMMANDS.has(data.name)) return true;
  if (data.name !== 'reminder') return false;
  const sub = data.options && data.options[0];
  return Boolean(sub && PUBLIC_REMINDER_SUBCOMMANDS.has(sub.name));
}

function canUse(interaction) {
  return isPublicCommand(interaction) || isAuthorized(interaction);
}

const DENIED_MESSAGE =
  '⛔ You don\'t have permission to use this command. ' +
  'It is limited to the **Vice** role.\n' +
  'You can still use `/reminder list`, `/reminder help`, `/self-promote-live` and `/self-promote-content`.';

module.exports = {
  isAuthorized,
  isPublicCommand,
  PUBLIC_COMMANDS,
  canUse,
  getUserId,
  DENIED_MESSAGE,
};
