const fs = require('fs');
// Offline self-test: no database, no Discord. Run with `npm test`.
const assert = require('assert');
const crypto = require('crypto');
const path = require('path');
const { Readable } = require('stream');
const { DateTime } = require('luxon');

// ---- Ed25519 keypair standing in for Discord's key ----
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubHex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
process.env.DISCORD_PUBLIC_KEY = pubHex;
process.env.CRON_SECRET = 'test-secret';
process.env.DISABLE_AUTO_DEVELOPER_NOTE = 'true';
process.env.DISABLE_AUTO_SPECIAL_LIVESTREAM = 'true';
process.env.NEWS_CHANNEL_ID = 'NEWS1';
process.env.GUILD_ID = 'G1';
process.env.DISCORD_TOKEN = 'fake-token';
process.env.ANNOUNCEMENT_CHANNEL_ID = 'ACI1';
process.env.SELF_PROMOTE_CHANNEL_ID = 'SF1';
process.env.BOSS_SCHEDULE_CHANNEL_ID = 'BOSS1';
process.env.SERVER_RESET_CHANNEL_ID = 'RESET1';
process.env.ADMIN_USER_ID = 'ADMIN1';
process.env.VICE_ROLE_ID = 'VICE1';

// ---- In-memory fake of lib/db.js ----
const store = { reminders: [], nextId: 1, developerNotePosts: new Set(), specialLivestreamPosts: new Set() };
const dbPath = require.resolve('../lib/db');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    getActiveReminders: async () => store.reminders.filter((r) => r.is_active !== false).map((r) => ({ ...r })),
    addAutomatedReminder: async (r) => {
      if (store.reminders.some((x) => x.source_key === r.source_key)) return [];
      const row = { id: String(store.nextId++), user_id: null, role_id: null, last_sent_date: null, kind: r.kind, is_active: true, ...r, reminder_time: r.time };
      store.reminders.push(row);
      return [{ id: row.id }];
    },
    addReminder: async (r) => {
      if (r.source_key && store.reminders.some((x) => x.source_key === r.source_key)) return [];
      const row = { id: String(store.nextId++), user_id: null, role_id: null, last_sent_date: null, kind: 'reminder', run_date: null, is_active: true, ...r, reminder_time: r.time };
      store.reminders.push(row);
      return [{ id: row.id }];
    },
    hasReminderSourceKey: async (key) => store.reminders.some((r) => r.source_key === key),
    listReminders: async (g) => store.reminders.filter((r) => r.guild_id === g && r.is_active !== false),
    deleteReminder: async (id, g) => {
      const n = store.reminders.length;
      store.reminders = store.reminders.filter((r) => !(r.id === String(id) && r.guild_id === g));
      return n - store.reminders.length;
    },
    getReminder: async (id, g) => store.reminders.filter((r) => r.id === String(id) && r.guild_id === g).map((r) => ({ ...r })),
    updateMaintenanceTime: async (id, g, time, { run_date = null, weekday = null } = {}) => {
      const r = store.reminders.find((x) => x.id === String(id) && x.guild_id === g && x.kind === 'maintenance' && x.is_active !== false);
      if (!r) return 0;
      r.reminder_time = time; r.timezone = 'UTC'; r.last_sent_date = null;
      if (run_date) r.run_date = run_date;
      if (weekday) r.weekday = weekday;
      return 1;
    },
    removeReminder: async (id) => {
      const n = store.reminders.length;
      store.reminders = store.reminders.filter((r) => r.id !== String(id));
      return n - store.reminders.length;
    },
    deactivateReminder: async (id) => { store.reminders.find((x) => x.id === String(id)).is_active = false; },
    hasDeveloperNoteBeenProcessed: async (id) => store.developerNotePosts.has(String(id)),
    claimDeveloperNote: async (id) => { if (store.developerNotePosts.has(String(id))) return false; store.developerNotePosts.add(String(id)); return true; },
    markDeveloperNoteSent: async () => {},
    releaseDeveloperNoteClaim: async (id) => store.developerNotePosts.delete(String(id)),
    hasSpecialLivestreamBeenProcessed: async (id) => store.specialLivestreamPosts.has(String(id)),
    claimSpecialLivestream: async (id) => { if (store.specialLivestreamPosts.has(String(id))) return false; store.specialLivestreamPosts.add(String(id)); return true; },
    markSpecialLivestreamSent: async () => {},
    releaseSpecialLivestreamClaim: async (id) => store.specialLivestreamPosts.delete(String(id)),
    claimReminder: async (id, d) => {
      const r = store.reminders.find((x) => x.id === String(id));
      if (!r || r.last_sent_date === d) return false;
      r.last_sent_date = d; return true;
    },
    releaseClaim: async (id, prev) => {
      store.reminders.find((x) => x.id === String(id)).last_sent_date = prev;
    },
  },
};

// ---- Fake Discord REST ----
const sentMessages = [];
let failNextSend = false;
const netmarbleRequests = [];
let specialLivestreamArticleId = '777';
global.fetch = async (url, init = {}) => {
  const requestUrl = String(url);
  if (requestUrl.includes('7origin.netmarble.com/api/data-list')) {
    netmarbleRequests.push(requestUrl);
    return {
      ok: true,
      text: async () => JSON.stringify({ resultData: { articleList: [{
        id: specialLivestreamArticleId, menuSeq: 7,
        title: 'Version 3.0 Special Livestream', regDate: '1790000000000',
      }] } }),
    };
  }
  if (requestUrl.includes('7origin.netmarble.com/api/data-article')) {
    netmarbleRequests.push(requestUrl);
    return {
      ok: true,
      text: async () => JSON.stringify({ resultData: { article: {
        id: specialLivestreamArticleId, menuSeq: 7,
        title: 'Version 3.0 Special Livestream', content: '<p>Greetings, Star Guardians!</p><p>✦ Official Livestream Schedule</p><ul><li>December 23 (Wed) 11:00 (UTC)</li><li>The livestream will take place simultaneously across the Korean, Japanese, and Global channels.</li></ul><p>✦ Key Highlights</p><ul><li>New Main Story</li><li>New Content</li></ul><p>✦ Special Livestream Guests</p><ul><li>Special guests will join the broadcast.</li></ul>', regDate: '1790000000000',
      } } }),
    };
  }
  if (failNextSend) { failNextSend = false; return { ok: false, status: 500, text: async () => 'boom' }; }
  sentMessages.push({ url, body: JSON.parse(init.body) });
  return { ok: true, status: 200, json: async () => ({ id: '1' }) };
};

let lookup = async () => ({ found: false });
const maintPath = require.resolve('../lib/maintenance');
const realMaint = require('../lib/maintenance');
require.cache[maintPath].exports = { ...realMaint, findSchedule: (...a) => lookup(...a) };
const background = require('../lib/background');

const { verifySignature } = require('../lib/discord');
const { dueOccurrence, isExpiredOnce, parseDateInput } = require('../lib/schedule');
const { buildPlan, occurrences } = require('../lib/cronplan');
const interactions = require('../api/interactions');
const cron = require('../api/cron');

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(b) { this.body = b || ''; this.done = true; },
  };
}
function signed(body, { tamper = false } = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const raw = JSON.stringify(body);
  const sig = crypto.sign(null, Buffer.from(ts + raw), privateKey).toString('hex');
  const req = Readable.from([Buffer.from(tamper ? raw + ' ' : raw)]);
  req.method = 'POST';
  req.headers = { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts };
  return req;
}
const ADMIN_ID = process.env.ADMIN_USER_ID;
const VICE_ROLE = process.env.VICE_ROLE_ID;
const cmd = (name, options, member = { user: { id: ADMIN_ID }, roles: [] }) => ({
  type: 2, guild_id: 'G1', member,
  data: { name: 'reminder', options: [{ name, type: 1, options }] },
});

let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log('  ok  -', name); }

(async () => {
  console.log('Developer Note card parsing');
  await t('extracts compact highlights and gift items from article text', async () => {
    const { extractCardContent } = require('../lib/developer_note');
    const parsed = extractCardContent([
      'Greetings, Star Guardians!',
      'Version 3.0 Update Key Details',
      '1. Burst System Revamp: Burst Life and Burst Daze',
      '2. New Heroes Focused on a Single Weapon',
      '2026 Year-End Developer Notes Special Gift',
      '• Star Fragment x1,000',
      '• SSR Crafted Weapon Selection Chest x1',
    ].join('\n'));
    assert.deepStrictEqual(parsed.highlights, [
      'Burst System Revamp: Burst Life and Burst Daze',
      'New Heroes Focused on a Single Weapon',
    ]);
    assert.deepStrictEqual(parsed.gifts, [
      'Star Fragment x1,000',
      'SSR Crafted Weapon Selection Chest x1',
    ]);
  });

  console.log('Special Livestream schedule extraction');
  await t('extracts UTC date/time from Official Livestream Schedule section', async () => {
    const { extractLivestreamSchedule } = require('../lib/special_livestream');
    const schedule = extractLivestreamSchedule(
      'Greetings\\n✦ Official Livestream Schedule\\n• December 23 (Wed) 11:00 (UTC)\\n✦ Key Highlights\\nNew story',
      '1790000000000',
    );
    assert.strictEqual(schedule.length, 1);
    assert.strictEqual(schedule[0].runDate, '2026-12-23');
    assert.strictEqual(schedule[0].time, '11:00');
    assert.strictEqual(schedule[0].scheduledAt, '2026-12-23T11:00:00.000Z');
  });

  console.log('Signature');
  await t('valid signature accepted', async () => {
    const ts = '123'; const raw = '{"a":1}';
    const sig = crypto.sign(null, Buffer.from(ts + raw), privateKey).toString('hex');
    assert.ok(verifySignature(Buffer.from(raw), sig, ts, pubHex));
  });
  await t('tampered body rejected', async () => {
    const ts = '123';
    const sig = crypto.sign(null, Buffer.from(ts + '{"a":1}'), privateKey).toString('hex');
    assert.ok(!verifySignature(Buffer.from('{"a":2}'), sig, ts, pubHex));
  });
  await t('garbage input rejected (no throw)', async () => {
    assert.ok(!verifySignature(Buffer.from('x'), 'zz', '1', pubHex));
    assert.ok(!verifySignature(Buffer.from('x'), undefined, undefined, undefined));
  });

  console.log('Interactions endpoint');
  await t('PING answered with type 1', async () => {
    const res = mockRes(); await interactions(signed({ type: 1 }), res);
    assert.strictEqual(res.statusCode, 200); assert.deepStrictEqual(JSON.parse(res.body), { type: 1 });
  });
  await t('bad signature gets 401', async () => {
    const res = mockRes(); await interactions(signed({ type: 1 }, { tamper: true }), res);
    assert.strictEqual(res.statusCode, 401);
  });
  await t('/reminder add stores role + timezone', async () => {
    const res = mockRes();
    await interactions(signed(cmd('add', [
      { name: 'weekday', type: 3, value: '1' }, { name: 'time', type: 3, value: '02:00' },
      { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: "Don't forget the raid!" },
      { name: 'timezone', type: 3, value: 'UTC' }, { name: 'role', type: 8, value: 'R1' },
    ])), res);
    const out = JSON.parse(res.body);
    assert.ok(out.data.content.includes('created'), out.data.content);
    assert.strictEqual(store.reminders[0].role_id, 'R1');
    assert.strictEqual(store.reminders[0].timezone, 'UTC');
  });
  await t('/reminder add displays @everyone exactly once in confirmation', async () => {
    const res = mockRes();
    await interactions(signed(cmd('add', [
      { name: 'weekday', type: 3, value: '1' }, { name: 'time', type: 3, value: '07:00' },
      { name: 'channel', type: 7, value: 'C-EVERYONE' }, { name: 'message', type: 3, value: 'Weekly reset' },
      { name: 'timezone', type: 3, value: 'UTC' }, { name: 'role', type: 8, value: 'G1' },
    ])), res);
    const content = JSON.parse(res.body).data.content;
    assert.ok(content.includes('mentioning @everyone'), content);
    assert.ok(!content.includes('@@everyone'), content);
    assert.ok(!content.includes('<@&G1>'), content);
    assert.strictEqual((content.match(/@/g) || []).length, 1, content);
  });
  await t('/reminder list displays @everyone exactly once', async () => {
    const res = mockRes();
    await interactions(signed(cmd('list', [])), res);
    const data = JSON.parse(res.body).data;
    const description = data.embeds[0].description;
    assert.ok(description.includes('role @everyone'), description);
    assert.ok(!description.includes('@@everyone'), description);
    assert.ok(!description.includes('<@&G1>'), description);
  });
  await t('invalid time rejected', async () => {
    const res = mockRes();
    await interactions(signed(cmd('add', [
      { name: 'weekday', type: 3, value: '1' }, { name: 'time', type: 3, value: '25:99' },
      { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: 'x' },
    ])), res);
    assert.ok(JSON.parse(res.body).data.content.startsWith('Invalid time'));
  });
  await t('invalid timezone rejected', async () => {
    const res = mockRes();
    await interactions(signed(cmd('add', [
      { name: 'weekday', type: 3, value: '1' }, { name: 'time', type: 3, value: '02:00' },
      { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: 'x' },
      { name: 'timezone', type: 3, value: 'Mars/Base' },
    ])), res);
    assert.ok(JSON.parse(res.body).data.content.startsWith('Invalid timezone'));
  });
  await t('/reminder list returns an embed', async () => {
    const res = mockRes(); await interactions(signed(cmd('list', [])), res);
    const out = JSON.parse(res.body);
    assert.strictEqual(out.data.embeds[0].title, 'Reminders');
    assert.ok(out.data.embeds[0].description.includes('Mon 02:00'));
  });
  await t('/reminder list uses a separate colour-coded embed for each destination channel', async () => {
    store.reminders = [
      { id: '901', guild_id: 'G1', channel_id: 'BOSS1', message: 'Boss schedule', weekday: 1, reminder_time: '10:00', timezone: 'UTC', kind: 'reminder', is_active: true },
      { id: '902', guild_id: 'G1', channel_id: 'RESET1', message: 'Server reset', weekday: 1, reminder_time: '07:00', timezone: 'UTC', kind: 'reminder', is_active: true },
    ];
    const res = mockRes(); await interactions(signed(cmd('list', [])), res);
    const out = JSON.parse(res.body);
    assert.strictEqual(out.data.embeds.length, 2);
    const byDescription = Object.fromEntries(out.data.embeds.map((e) => [e.description, e.color]));
    assert.ok(out.data.embeds.some((e) => e.description.includes('Boss schedule') && e.color === 0x0077be));
    assert.ok(out.data.embeds.some((e) => e.description.includes('Server reset') && e.color === 0xc3a6ff));
  });

  console.log('Command definitions (Discord limits)');
  await t('command names <= 32 chars, descriptions <= 100 chars, valid name characters', async () => {
    const src = fs.readFileSync(require('path').join(__dirname, '../lib/commands.js'), 'utf8');
    const names = [...src.matchAll(/\.setName\(\s*"([^"]*)"/g)].map((m) => m[1]);
    const descs = [...src.matchAll(/\.setDescription\(\s*"([^"]*)"/g)].map((m) => m[1]);
    assert.ok(names.length >= 15 && descs.length >= 15, `${names.length} names, ${descs.length} descriptions found`);
    for (const n of names) {
      assert.ok(n.length >= 1 && n.length <= 32, `name too long (${n.length}): ${n}`);
      assert.ok(/^[-_a-z0-9]+$/.test(n), `invalid name: ${n}`);
    }
    for (const d of descs) assert.ok([...d].length >= 1 && [...d].length <= 100, `description too long (${[...d].length}): ${d}`);
  });

  console.log('Permissions and /reminder help');
  const stranger = { user: { id: 'U-RANDOM' }, roles: ['some-other-role'] };
  const vice = { user: { id: 'U-VICE' }, roles: ['x', VICE_ROLE] };
  const mc = (name, member) => ({ type: 2, guild_id: 'G1', application_id: 'APP1', token: 'TOK1', member, data: { name, options: [] } });
  const call = async (body) => { const res = mockRes(); await interactions(signed(body), res); return JSON.parse(res.body); };
  const permAddOpts = [
    { name: 'weekday', type: 3, value: '1' }, { name: 'time', type: 3, value: '03:00' },
    { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: 'perm test' },
  ];
  await t('/reminder help works for everyone and lists every command', async () => {
    const out = await call(cmd('help', [], stranger));
    const e = out.data.embeds[0];
    const text = JSON.stringify(e);
    for (const c of ['/reminder help', '/reminder list', '/reminder add', '/reminder delete', '/reminder timezone', '/find schedule', '/maintenance-schedule', '/maintenance-schedule-update', '/force-maintenance-update', '/self-promote-live', '/self-promote-content']) {
      assert.ok(text.includes(c), c);
    }
    assert.ok(e.fields.every((f) => f.value.length <= 1024 && f.name.length <= 256));
    assert.ok(text.length < 6000, String(text.length));
  });
  await t('/reminder list works for a normal member', async () => {
    const out = await call(cmd('list', [], stranger));
    assert.ok(out.data.embeds || out.data.content.includes('No active'));
  });
  await t('normal member cannot /reminder add or timezone', async () => {
    const before = store.reminders.length;
    let out = await call(cmd('add', permAddOpts, stranger));
    assert.ok(out.data.content.toLowerCase().includes('permission'), out.data.content);
    assert.strictEqual(store.reminders.length, before);
    out = await call(cmd('timezone', [], stranger));
    assert.ok(out.data.content.toLowerCase().includes('permission'), out.data.content);
  });
  await t('normal member cannot delete reminders in privileged-only channels', async () => {
    const before = store.reminders.length;
    const out = await call(cmd('delete', [{ name: 'id', type: 4, value: 1 }], stranger));
    assert.ok(out.data.content.includes('Admin or Vice'), out.data.content);
    assert.strictEqual(store.reminders.length, before);
  });
  await t('creator can delete own reminder in the creator-managed channel, but not another user reminder', async () => {
    const creatorId = 'U-CREATOR';
    const otherId = 'U-OTHER';
    const channelId = '1580501750865989642';
    const own = await require('../lib/db').addReminder({ guild_id: 'G1', channel_id: channelId, created_by_user_id: creatorId,
      message: 'creator-owned', weekday: 1, time: '03:00', timezone: 'UTC' });
    const ownId = Number(own[0].id);
    const other = await require('../lib/db').addReminder({ guild_id: 'G1', channel_id: channelId, created_by_user_id: otherId,
      message: 'other-owned', weekday: 1, time: '03:00', timezone: 'UTC' });
    const otherIdNum = Number(other[0].id);

    let out = await call(cmd('delete', [{ name: 'id', type: 4, value: otherIdNum }],
      { user: { id: creatorId }, roles: [] }));
    assert.ok(out.data.content.includes('only delete your own'), out.data.content);
    assert.ok(store.reminders.some((r) => r.id === String(otherIdNum)));

    out = await call(cmd('delete', [{ name: 'id', type: 4, value: ownId }],
      { user: { id: creatorId }, roles: [] }));
    assert.ok(out.data.content.includes('deleted'), out.data.content);
    assert.ok(!store.reminders.some((r) => r.id === String(ownId)));
  });
  await t('normal member cannot use the maintenance commands', async () => {
    for (const name of ['find schedule', 'maintenance-schedule', 'maintenance-schedule-update', 'force-maintenance-update']) {
      const out = await call(mc(name, stranger));
      assert.strictEqual(out.type, 4, name);
      assert.ok(out.data.content.includes('permission'), name);
    }
  });
  await t('member without roles field / DM user is denied', async () => {
    let out = await call(cmd('add', permAddOpts, { user: { id: 'U-RANDOM' } }));
    assert.ok(out.data.content.includes('permission'));
    const dm = { type: 2, user: { id: 'U-RANDOM' }, data: { name: 'reminder', options: [{ name: 'add', type: 1, options: permAddOpts }] } };
    out = await call(dm);
    assert.ok(out.data.content.includes('permission'));
  });
  await t('Vice role can add and delete', async () => {
    const out = await call(cmd('add', permAddOpts, vice));
    assert.ok(out.data.content.includes('created'), out.data.content);
    const id = Number(out.data.content.match(/#(\d+)/)[1]);
    const del = await call(cmd('delete', [{ name: 'id', type: 4, value: id }], vice));
    assert.ok(del.data.content.includes('deleted'));
  });
  await t('Admin user id is allowed even without the Vice role', async () => {
    const out = await call(cmd('timezone', [], { user: { id: ADMIN_ID }, roles: [] }));
    assert.ok(out.data.content.includes('Default timezone'));
  });
  await t('Vice role can use /find schedule (deferred)', async () => {
    lookup = async () => ({ found: false });
    const out = await call(mc('find schedule', vice));
    assert.strictEqual(out.type, 5); await background.idle();
  });
  await t('a similar-but-wrong user id or role id is denied', async () => {
    let out = await call(cmd('add', permAddOpts, { user: { id: '396725978761789452' }, roles: ['1568599993021890590'] }));
    assert.ok(out.data.content.includes('permission'));
  });

  sentMessages.length = 0; // the permission tests above must not leave messages behind

  console.log('Schedule logic');
  const base = { weekday: 1, reminder_time: '02:00', timezone: 'UTC' };
  await t('due exactly on the minute', async () => {
    assert.ok(dueOccurrence(base, DateTime.fromISO('2026-11-09T02:00:00Z'), 5));
  });
  await t('still due 3 minutes late (cron delay)', async () => {
    assert.ok(dueOccurrence(base, DateTime.fromISO('2026-11-09T02:03:30Z'), 5));
  });
  await t('not due before, or after the window', async () => {
    assert.strictEqual(dueOccurrence(base, DateTime.fromISO('2026-11-09T01:59:59Z'), 5), null);
    assert.strictEqual(dueOccurrence(base, DateTime.fromISO('2026-11-09T02:05:00Z'), 5), null);
  });
  await t('wrong weekday not due', async () => {
    assert.strictEqual(dueOccurrence(base, DateTime.fromISO('2026-11-10T02:00:00Z'), 5), null);
  });
  await t('late-night reminder caught after midnight', async () => {
    const r = { weekday: 7, reminder_time: '23:59', timezone: 'UTC' }; // Sunday 23:59
    const due = dueOccurrence(r, DateTime.fromISO('2026-11-09T00:01:00Z'), 5); // Monday 00:01
    assert.ok(due); assert.strictEqual(due.localDate, '2026-11-08');
  });
  await t('timezone respected (Mon 02:00 UTC = Mon 09:00 WIB)', async () => {
    const wib = { weekday: 1, reminder_time: '09:00', timezone: 'Asia/Jakarta' };
    assert.ok(dueOccurrence(wib, DateTime.fromISO('2026-11-09T02:00:00Z'), 5));
  });

  console.log('Cron endpoint');
  const cronReq = (headers = {}, url = '/api/cron') => ({ method: 'GET', headers, url });
  RealDate = Date;
  const freeze = (iso) => { const t0 = new RealDate(iso).getTime(); Date.now = () => t0; };
  freeze('2026-11-09T02:00:20Z'); // Monday 02:00:20 UTC
  await t('no secret -> 401, nothing sent', async () => {
    const res = mockRes(); await cron(cronReq(), res);
    assert.strictEqual(res.statusCode, 401); assert.strictEqual(sentMessages.length, 0);
  });
  await t('wrong secret -> 401', async () => {
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer nope' }), res);
    assert.strictEqual(res.statusCode, 401);
  });
  await t('failed send releases claim, next call retries', async () => {
    failNextSend = true;
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(JSON.parse(res.body).errors.length, 1);
    assert.strictEqual(store.reminders[0].last_sent_date, null);
  });
  await t('correct secret sends once with role mention + timestamp', async () => {
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.deepStrictEqual(JSON.parse(res.body).sent, ['1']);
    const m = sentMessages[0];
    assert.ok(m.url.endsWith('/channels/C1/messages'));
    assert.strictEqual(m.body.content, '<@&R1>'); // mention alone, text goes in the embed
    const expected = Date.parse('2026-11-09T02:00:00Z') / 1000;
    const e = m.body.embeds[0];
    assert.strictEqual(e.description, `Don't forget the raid!\n🕒 <t:${expected}:F> (<t:${expected}:R>)`, e.description);
    assert.strictEqual(e.color, 0x00ffff); // other channels: cyan default
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: [], roles: ['R1'], users: [] });
  });
  await t('second call in same window does NOT send again', async () => {
    const res = mockRes(); await cron(cronReq({}, '/api/cron?secret=test-secret'), res);
    assert.strictEqual(res.statusCode, 200); assert.strictEqual(sentMessages.length, 1);
  });
  console.log('Automatic Maintenance Schedule polling');
  await t('automatically creates the same info and maintenance-finish reminders as /find schedule without duplicates', async () => {
    store.reminders = [];
    sentMessages.length = 0;
    freeze('2026-11-18T04:00:00Z');
    lookup = async () => ({
      found: true,
      item: {
        article_id: 'MAINT-AUTO-1',
        title: 'Version 2.5 Maintenance Schedule',
        status: 'upcoming',
        start_utc: '2026-11-19T01:00:00.000Z',
        end_utc: '2026-11-19T09:00:00.000Z',
        content_text: '✦ Maintenance Schedule\\nNovember 19 01:00 - 09:00 UTC',
        url: 'https://7origin.netmarble.com/en/news/2/MAINT-AUTO-1',
      },
    });
    let res = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    let body = JSON.parse(res.body);
    assert.strictEqual(body.maintenanceSchedule, 'scheduled:MAINT-AUTO-1');
    assert.strictEqual(body.maintenanceUpdate, 'skipped-schedule-only');
    assert.strictEqual(sentMessages.length, 0, 'discovery only queues the schedule reminder; it must not publish a second full-article announcement');
    assert.strictEqual(store.reminders.filter((r) => r.kind === 'maintenance').length, 1);
    assert.strictEqual(store.reminders.filter((r) => r.kind === 'maintenance_info').length, 1);
    assert.ok(store.reminders.every((r) => r.channel_id === 'ACI1' && r.role_id === 'G1'));

    res = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    body = JSON.parse(res.body);
    assert.strictEqual(body.maintenanceSchedule, 'already-scheduled:MAINT-AUTO-1');
    assert.strictEqual(store.reminders.length, 2, 'source keys prevent duplicate maintenance reminders');
    store.reminders = [];
    lookup = async () => ({ found: false });
    freeze('2026-11-09T02:00:20Z');
  });

  console.log('Automatic Special Livestream polling');
  await t('uses NEWS_CHANNEL_ID, reads existing article details for reminder backfill, and skips reposting', async () => {
    process.env.DISABLE_AUTO_SPECIAL_LIVESTREAM = 'false';
    store.specialLivestreamPosts.add(specialLivestreamArticleId);
    netmarbleRequests.length = 0;
    sentMessages.length = 0;
    const res = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.specialLivestream, 'already-posted');
    assert.strictEqual(netmarbleRequests.length, 2, 'data-list and detail are read to backfill schedule reminders');
    assert.ok(netmarbleRequests[0].includes('menuSeq=7'));
    assert.strictEqual(sentMessages.length, 0);
    store.reminders = store.reminders.filter((reminder) => reminder.kind !== 'auto_livestream');
  });
  await t('fetches detail and posts a newly discovered article to NEWS_CHANNEL_ID', async () => {
    store.specialLivestreamPosts.clear();
    specialLivestreamArticleId = '778';
    netmarbleRequests.length = 0;
    sentMessages.length = 0;
    const res = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.specialLivestream, 'posted:778');
    assert.strictEqual(netmarbleRequests.length, 2, 'data-list and data-article should be requested');
    assert.ok(netmarbleRequests[1].includes('menuSeq=7'));
    assert.ok(sentMessages[0].url.endsWith('/channels/NEWS1/messages'));
    assert.strictEqual(sentMessages[0].body.embeds[0].title, 'Version 3.0 Special Livestream');
    const livestreamEmbed = sentMessages[0].body.embeds[0];
    assert.strictEqual(livestreamEmbed.color, 0x2b8ac6);
    assert.ok(livestreamEmbed.description.includes('Greetings, Star Guardians!'));
    assert.ok(livestreamEmbed.fields.some((field) => field.name.includes('Official Livestream Schedule')));
    assert.ok(livestreamEmbed.fields.some((field) => field.name.includes('Key Highlights')));
    assert.ok(livestreamEmbed.fields.some((field) => field.name.includes('Read the full Special Livestream')));
    assert.ok(store.reminders.some((reminder) =>
      reminder.kind === 'auto_livestream' &&
      reminder.source_key === 'special-livestream:778:2026-12-23T11:00'
    ), 'livestream reminder should be stored once');
    const matchingReminders = store.reminders.filter((reminder) =>
      reminder.source_key === 'special-livestream:778:2026-12-23T11:00'
    );
    assert.strictEqual(matchingReminders.length, 1, 'unique source key prevents duplicate reminders');
    store.reminders = store.reminders.filter((reminder) => reminder.kind !== 'auto_livestream');

    process.env.DISABLE_AUTO_SPECIAL_LIVESTREAM = 'true';
  });
  await t('/reminder delete removes it', async () => {
    const res = mockRes();
    await interactions(signed(cmd('delete', [{ name: 'id', type: 4, value: 1 }])), res);
    assert.ok(JSON.parse(res.body).data.content.includes('deleted'));
  });

  console.log('Maintenance schedule feature');
  sentMessages.length = 0;
  const mcmd = (name, options, extra = {}) => ({
    type: 2, guild_id: 'G1', application_id: 'APP1', token: 'TOK1', member: { user: { id: ADMIN_ID }, roles: [] },
    data: { name, options }, ...extra,
  });
  const run = async (body) => { const res = mockRes(); await interactions(signed(body), res); return JSON.parse(res.body); };

  await t('checker parses article text into end hour "09:00 UTC"', async () => {
    const checker = require('../lib/maintenance_checker');
    const text = checker.htmlToText('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 01:00 - 09:00 (UTC) (8 hours)</p>');
    const parsed = checker.parseSchedule(text, new Date('2026-11-18T05:00:00Z'));
    assert.strictEqual(parsed.end.toISOString(), '2026-11-19T09:00:00.000Z');
    assert.strictEqual(realMaint.formatUtcHour(parsed.end.toISOString()), '09:00 UTC');
  });
  await t('checker reads a schedule WITHOUT a zone label as UTC (Version 2.5 notice)', async () => {
    const checker = require('../lib/maintenance_checker');
    const text = checker.htmlToText('<p><b>✦ Maintenance Schedule</b></p><p>- December 9 (Wed) 01:00 - 10:00 (9 hours)</p><p style="color:red">* The schedule may change depending on circumstances.</p><p>✦ Maintenance Compensation</p><p>- Star Fragment x300</p>');
    const parsed = checker.parseSchedule(text, new Date('2026-12-08T10:00:00Z'));
    assert.ok(parsed, 'should parse');
    assert.strictEqual(parsed.start.toISOString(), '2026-12-09T01:00:00.000Z');
    assert.strictEqual(parsed.end.toISOString(), '2026-12-09T10:00:00.000Z');
    assert.strictEqual(parsed.durationInText, 9);
  });
  await t('checker still reads the (UTC) forms, and refuses another explicit zone', async () => {
    const checker = require('../lib/maintenance_checker');
    const ref = new Date('2026-11-18T05:00:00Z');
    const a = checker.parseSchedule(checker.htmlToText('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 01:00 - 09:30 (UTC)</p>'), ref);
    assert.strictEqual(a.end.toISOString(), '2026-11-19T09:30:00.000Z');
    const b = checker.parseSchedule(checker.htmlToText('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 23:00 - November 20 (Fri) 05:00 (UTC) (6 hours)</p>'), ref);
    assert.strictEqual(b.end.toISOString(), '2026-11-20T05:00:00.000Z');
    assert.strictEqual(checker.parseSchedule(checker.htmlToText('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 10:00 - 18:00 (KST)</p>'), ref), null);
  });
  await t('checker parses explicit-year schedule in Version 3.0 notice', async () => {
    const checker = require('../lib/maintenance_checker');
    const text = checker.htmlToText(
      '<p>✦ Maintenance Schedule</p>' +
      '<p>- December 30, 2026 (Wed) 00:00 - 08:00 (UTC) (8 hours)</p>'
    );
    const parsed = checker.parseSchedule(text, new Date('2026-12-28T10:00:00Z'));
    assert.ok(parsed, 'explicit-year schedule should be recognized');
    assert.strictEqual(parsed.start.toISOString(), '2026-12-30T00:00:00.000Z');
    assert.strictEqual(parsed.end.toISOString(), '2026-12-30T08:00:00.000Z');
    assert.strictEqual(parsed.durationInText, 8);
  });
  await t('parseUtcTime accepts 9:00, "09:00 UTC", ISO; rejects junk', async () => {
    assert.strictEqual(realMaint.parseUtcTime('9:00'), '09:00');
    assert.strictEqual(realMaint.parseUtcTime('09:00 UTC'), '09:00');
    assert.strictEqual(realMaint.parseUtcTime('2026-11-19T09:00:00.000Z'), '09:00');
    assert.strictEqual(realMaint.parseUtcTime('24:00'), null);
    assert.strictEqual(realMaint.parseUtcTime('abc'), null);
  });
  // ---- /find schedule: read the notice, then create the @everyone reminder ----
  const ANN_CHANNEL = 'ACI1';
  const article = '<p>Hello Travelers,</p><p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 01:00 - 09:00 (UTC) (8 hours)</p>'
    + '<p>✦ Maintenance Details</p><p>- Bug fixes</p><p>✦ Maintenance Compensation</p><p>- 300 Diamonds</p>';
  const makeItem = (html = article, status = 'upcoming') => {
    const checker = require('../lib/maintenance_checker');
    const text = checker.htmlToText(html);
    const parsed = checker.parseSchedule(text, new Date('2026-11-17T05:00:00Z'));
    return {
      title: '[Maintenance] Version 1.2 Update Notice', status, content_text: text,
      url: 'https://7origin.netmarble.com/en/news/2/393',
      start_utc: parsed.start.toISOString(), end_utc: parsed.end.toISOString(),
    };
  };
  const findRun = async () => { const out = await run(mcmd('find schedule', [])); await background.idle(); return out; };
  const lastEdit = () => sentMessages[sentMessages.length - 1];

  await t('buildAnnouncement: bold title + ✦ sections, greeting dropped', async () => {
    const msg = realMaint.buildAnnouncement(makeItem());
    assert.ok(msg.startsWith('**[Maintenance] Version 1.2 Update Notice**\n\n✦ Maintenance Schedule'), msg);
    assert.ok(msg.includes('- November 19 (Thu) 01:00 - 09:00 (UTC) (8 hours)'));
    assert.ok(msg.includes('✦ Maintenance Compensation\n- 300 Diamonds'));
    assert.ok(!msg.includes('Hello Travelers'));
  });
  await t('buildAnnouncement: long notices are cut to fit one Discord message', async () => {
    const long = article + '<p>' + 'x'.repeat(5000) + '</p>';
    const msg = realMaint.buildAnnouncement(makeItem(long));
    assert.ok(msg.length <= realMaint.MAX_ANNOUNCEMENT_LENGTH, msg.length);
    assert.ok(msg.endsWith('…'));
    assert.ok(msg.includes('✦ Maintenance Schedule'));
  });
  await t('buildAnnouncement: falls back to the schedule when the article text is missing', async () => {
    const item = { ...makeItem(), content_text: '' };
    const msg = realMaint.buildAnnouncement(item);
    assert.ok(msg.includes('✦ Maintenance Schedule\n- 2026-11-19 01:00 - 09:00 UTC'), msg);
  });
  await t('momentFromItem: end (default) and start; describeWindow', async () => {
    const item = makeItem();
    assert.deepStrictEqual(realMaint.momentFromItem(item, 'end'), { date: '2026-11-19', time: '09:00' });
    assert.deepStrictEqual(realMaint.momentFromItem(item, 'start'), { date: '2026-11-19', time: '01:00' });
    assert.strictEqual(realMaint.describeWindow(item), '2026-11-19 01:00 - 09:00 UTC');
    const overnight = makeItem('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 23:00 - November 20 (Fri) 05:00 (UTC)</p>');
    assert.deepStrictEqual(realMaint.momentFromItem(overnight, 'end'), { date: '2026-11-20', time: '05:00' });
  });

  store.reminders = []; sentMessages.length = 0;
  freeze('2026-11-18T04:00:00Z'); // Wednesday, the day before the maintenance
  const byKind = (k) => store.reminders.filter((r) => r.kind === k);
  const runCron = async () => { const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res); return JSON.parse(res.body); };
  await t('/find schedule creates TWO reminders: new-schedule info (now) + maintenance finished (end time)', async () => {
    lookup = async () => ({ found: true, hour: '09:00 UTC', item: makeItem() });
    const out = await findRun();
    assert.strictEqual(out.type, 5);
    assert.strictEqual(store.reminders.length, 2);
    const fin = byKind('maintenance')[0];
    const info = byKind('maintenance_info')[0];
    assert.ok(fin && info);
    for (const r of [fin, info]) {
      assert.strictEqual(r.guild_id, 'G1');
      assert.strictEqual(r.channel_id, ANN_CHANNEL);
      assert.strictEqual(r.role_id, 'G1'); // @everyone role id == guild id
      assert.strictEqual(r.user_id, null);
      assert.strictEqual(r.timezone, 'UTC');
    }
    // reminder 2: at the end of the maintenance
    assert.strictEqual(fin.run_date, '2026-11-19'); assert.strictEqual(fin.reminder_time, '09:00'); assert.strictEqual(fin.weekday, 4);
    assert.ok(fin.message.startsWith('✅ **Maintenance complete** — [Maintenance] Version 1.2 Update Notice'), fin.message);
    assert.ok(fin.message.includes('The maintenance has ended.') && !fin.message.includes('01:00'), fin.message);
    assert.ok(fin.message.includes('✦ Maintenance Compensation\n- 300 Diamonds'));
    assert.ok(!fin.message.includes('Maintenance Details'));
    // reminder 1: next minute after "now" (frozen 2026-11-18 04:00:00 -> 04:01)
    assert.strictEqual(info.run_date, '2026-11-18'); assert.strictEqual(info.reminder_time, '04:01'); assert.strictEqual(info.weekday, 3);
    assert.ok(info.message.startsWith('📢 **[Maintenance] Version 1.2 Update Notice**'), info.message);
    assert.ok(!info.message.includes('✦ Maintenance Details'));
    assert.ok(info.message.includes('✦ Maintenance Schedule'));
    assert.ok(info.message.endsWith('🔗 Full details: <https://7origin.netmarble.com/en/news/2/393>'), info.message);
    assert.ok(!fin.message.includes('Full details'));
    const m = lastEdit();
    assert.ok(m.url.endsWith('/webhooks/APP1/TOK1/messages/@original'), m.url);
    assert.ok(m.body.content.includes(`**#${fin.id}**`) && m.body.content.includes(`**#${info.id}**`), m.body.content);
    assert.ok(m.body.content.includes(`<#${ANN_CHANNEL}>`));
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: [] });
  });
  await t('/find schedule and automatic cron share source keys and do not queue duplicates', async () => {
    store.reminders = [];
    lookup = async () => ({ found: true, hour: '09:00 UTC', item: makeItem() });
    await findRun();
    const before = store.reminders.length;
    const res = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(store.reminders.length, before, 'automatic polling must recognize reminders created manually');
    assert.strictEqual(JSON.parse(res.body).maintenanceSchedule, 'already-scheduled:393');
  });
  await t('/find schedule run again does not create duplicates (neither of the two)', async () => {
    await findRun();
    assert.strictEqual(store.reminders.length, 2);
    assert.ok(lastEdit().body.content.includes('Already scheduled'), lastEdit().body.content);
  });
  await t('/find schedule revised finish time does not resend the article info announcement', async () => {
    lookup = async () => ({ found: true, hour: '10:00 UTC', item: { ...makeItem(), end_utc: '2026-11-19T10:00:00.000Z' } });
    await findRun();
    assert.strictEqual(store.reminders.filter((r) => r.kind === 'maintenance_info').length, 1);
    assert.strictEqual(store.reminders.filter((r) => r.kind === 'maintenance').length, 2);
    assert.ok(lastEdit().body.content.includes('already queued or sent'), lastEdit().body.content);
  });
  await t('/find schedule refuses a maintenance that is already over (nothing created)', async () => {
    store.reminders = [];
    freeze('2026-11-19T12:00:00Z');
    await findRun();
    assert.strictEqual(store.reminders.length, 0);
    assert.ok(lastEdit().body.content.includes('Nothing was scheduled'), lastEdit().body.content);
    freeze('2026-11-18T04:00:00Z');
  });
  await t('cron: the info goes out within a minute with a real @everyone ping, then only IT is deleted', async () => {
    store.reminders = [];
    await findRun();
    sentMessages.length = 0;
    const infoId = byKind('maintenance_info')[0].id;
    freeze('2026-11-18T04:01:10Z');
    const body = await runCron();
    assert.deepStrictEqual(body.sent, [infoId]);
    const m = sentMessages[0];
    assert.ok(m.url.endsWith(`/channels/${ANN_CHANNEL}/messages`), m.url);
    assert.strictEqual(m.body.content, '@everyone');
    assert.ok(m.body.embeds[0].description.startsWith('📢 **[Maintenance] Version 1.2 Update Notice**'), m.body.embeds[0].description);
    assert.ok(m.body.embeds[0].description.length <= 4096);
    assert.strictEqual(m.body.embeds[0].color, 0x0077be); // upcoming: ocean blue
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: ['everyone'], roles: [], users: [] });
    assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 2);
    assert.strictEqual(store.reminders.find((r) => r.id === infoId).is_active, false, 'sent info row is retained inactive as a deduplication record');
    assert.strictEqual(store.reminders.find((r) => r.kind === 'maintenance').is_active, true); // finish reminder waits for its time
    const again = mockRes();
    await cron(cronReq({ authorization: 'Bearer test-secret' }), again);
    assert.strictEqual(JSON.parse(again.body).maintenanceSchedule, 'already-scheduled:MAINT-AUTO-1');
    assert.strictEqual(sentMessages.length, 1, 'later cron polls must not recreate or resend the schedule info');
  });
  await t('cron: at the end time the "maintenance complete" message goes out, then it is deleted too', async () => {
    sentMessages.length = 0;
    const finId = store.reminders[0].id;
    freeze('2026-11-19T08:59:00Z');
    assert.deepStrictEqual((await runCron()).sent, []); // not yet
    freeze('2026-11-19T09:00:10Z');
    const body = await runCron();
    assert.deepStrictEqual(body.sent, [finId]);
    const m = sentMessages[0];
    assert.strictEqual(m.body.content, '@everyone');
    assert.ok(m.body.embeds[0].description.startsWith('✅ **Maintenance complete** — [Maintenance] Version 1.2 Update Notice'), m.body.embeds[0].description);
    assert.ok(m.body.embeds[0].description.includes('has ended'));
    assert.strictEqual(m.body.embeds[0].color, 0x77dd77); // done: light green
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: ['everyone'], roles: [], users: [] });
    assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 2); // inactive rows remain as deduplication records
    assert.ok(store.reminders.every((r) => r.is_active === false));
  });
  await t('info message keeps the detail link even when the notice is cut short; link built from article_id if no url', async () => {
    const long = makeItem(article + '<p>' + 'x'.repeat(5000) + '</p>');
    const msg = realMaint.buildInfoAnnouncement(long);
    assert.ok(msg.length <= realMaint.MAX_ANNOUNCEMENT_LENGTH, msg.length);
    assert.ok(msg.includes('…') && msg.includes('https://7origin.netmarble.com/en/news/2/393'));
    assert.ok(msg.startsWith('[[MAINTENANCE_FULL]]')); 
    const noUrl = { ...makeItem(), url: undefined, article_id: 393 };
    assert.ok(realMaint.buildInfoAnnouncement(noUrl).includes('https://7origin.netmarble.com/en/news/2/393')); 
    assert.ok(!realMaint.buildInfoAnnouncement({ ...makeItem(), url: undefined }).includes('🔗 Source:')); 
  });
  await t('buildFinishAnnouncement without a compensation section is just header + window', async () => {
    const item = { ...makeItem('<p>✦ Maintenance Schedule</p><p>- November 19 (Thu) 01:00 - 09:00 (UTC)</p>') };
    const msg = realMaint.buildFinishAnnouncement(item);
    assert.ok(msg.startsWith('✅ **Maintenance complete**') && msg.includes('has ended') && !msg.includes('Compensation'), msg);
    assert.deepStrictEqual(realMaint.momentNextMinute(Date.UTC(2026, 10, 18, 23, 59, 30)), { date: '2026-11-19', time: '00:00' });
  });
  await t('/maintenance-schedule-update on the info announcement is refused with an explanation', async () => {
    store.reminders = [{ id: '95', guild_id: 'G1', channel_id: ANN_CHANNEL, role_id: 'G1', message: 'x', weekday: 3, run_date: '2026-11-18',
      reminder_time: '04:01', timezone: 'UTC', kind: 'maintenance_info', is_active: true, last_sent_date: null }];
    const out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: 95 }, { name: 'time', type: 3, value: '05:00' }]));
    assert.ok(out.data.content.includes('new schedule'), out.data.content);
  });
  const maintRow = (id, extra = {}) => ({ id, guild_id: 'G1', channel_id: ANN_CHANNEL, role_id: 'G1', message: 'm', weekday: 4,
    run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC', kind: 'maintenance', is_active: true, last_sent_date: null, ...extra });
  await t('a failed send keeps the maintenance row (so it is retried, not lost)', async () => {
    store.reminders = [maintRow('201')]; sentMessages.length = 0;
    freeze('2026-11-19T09:00:10Z'); failNextSend = true;
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.errors.length, 1); assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 1);
    const res2 = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res2); // retry
    assert.deepStrictEqual(JSON.parse(res2.body).deleted, []);
    assert.strictEqual(store.reminders.length, 1);
    assert.strictEqual(store.reminders[0].is_active, false);
  });
  await t('a maintenance schedule that was missed is retained inactive for deduplication', async () => {
    store.reminders = [maintRow('202')]; sentMessages.length = 0;
    freeze('2026-11-19T10:00:00Z'); // 1 hour late, past the catch-up window
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    const body = JSON.parse(res.body);
    assert.deepStrictEqual(body.sent, []); assert.deepStrictEqual(body.expired, ['202']); assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 1); assert.strictEqual(store.reminders[0].is_active, false);
  });
  await t('a regular one-time reminder is only switched off, not deleted', async () => {
    store.reminders = [maintRow('203', { kind: 'reminder', role_id: null })]; sentMessages.length = 0;
    freeze('2026-11-19T09:00:10Z');
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.deepStrictEqual(JSON.parse(res.body).sent, ['203']); assert.deepStrictEqual(JSON.parse(res.body).deleted, []);
    assert.strictEqual(store.reminders.length, 1); assert.strictEqual(store.reminders[0].is_active, false);
  });
  await t('cron: picking the @everyone role in /reminder add also pings everyone', async () => {
    store.reminders = []; sentMessages.length = 0;
    freeze('2026-11-18T04:00:00Z');
    await run(cmd('add', [
      { name: 'date', type: 3, value: '2026-11-19' }, { name: 'time', type: 3, value: '09:00' },
      { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: 'hi' },
      { name: 'timezone', type: 3, value: 'UTC' }, { name: 'role', type: 8, value: 'G1' },
    ]));
    freeze('2026-11-19T09:00:10Z');
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(sentMessages[0].body.content, '@everyone');
    assert.ok(sentMessages[0].body.embeds[0].description.startsWith('hi\n🕒'), sentMessages[0].body.embeds[0].description);
    assert.deepStrictEqual(sentMessages[0].body.allowed_mentions.parse, ['everyone']);
  });
  await t('/find schedule warns when a newer notice could not be read', async () => {
    store.reminders = [];
    freeze('2026-11-19T12:00:00Z'); // the (older) maintenance is already over
    lookup = async () => ({ found: true, item: { ...makeItem(), status: 'finished', newer_unparsed: ['Version 2.5 Maintenance Schedule'] } });
    await findRun();
    const c = lastEdit().body.content;
    assert.ok(c.includes('newer notice could not be read') && c.includes('Version 2.5 Maintenance Schedule'), c);
    freeze('2026-11-18T04:00:00Z');
  });
  await t('/find schedule reports when nothing is found', async () => {
    lookup = async () => ({ found: false });
    await findRun();
    assert.ok(lastEdit().body.content.includes('No article'));
  });
  await t('/find schedule reports lookup errors instead of hanging', async () => {
    lookup = async () => { throw new Error('Access Denied'); };
    const out = await findRun();
    assert.strictEqual(out.type, 5);
    assert.ok(lastEdit().body.content.includes('Access Denied'));
  });
  store.reminders = [];
  freeze('2026-11-09T02:00:20Z'); // back to the time used before this block
  await t('/maintenance-schedule creates a UTC maintenance row', async () => {
    store.reminders = [];
    const out = await run(mcmd('maintenance-schedule', [
      { name: 'date', type: 3, value: '2026-11-19' }, { name: 'time', type: 3, value: '9:00 UTC' },
      { name: 'channel', type: 7, value: 'C9' }, { name: 'role', type: 8, value: 'R9' },
    ]));
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time) 09:00 UTC'), out.data.content);
    const row = store.reminders[0];
    assert.strictEqual(row.run_date, '2026-11-19');
    assert.strictEqual(row.kind, 'maintenance'); assert.strictEqual(row.timezone, 'UTC');
    assert.strictEqual(row.reminder_time, '09:00'); assert.ok(row.message.length > 0);
  });
  await t('/maintenance-schedule rejects invalid time', async () => {
    const out = await run(mcmd('maintenance-schedule', [
      { name: 'date', type: 3, value: '2026-11-19' }, { name: 'time', type: 3, value: '99:00' },
      { name: 'channel', type: 7, value: 'C9' },
    ]));
    assert.ok(out.data.content.startsWith('Invalid time'));
  });
  await t('/maintenance-schedule-update changes the UTC time by id', async () => {
    const id = Number(store.reminders[0].id);
    store.reminders[0].last_sent_date = '2026-11-19';
    const out = await run(mcmd('maintenance-schedule-update', [
      { name: 'id', type: 4, value: id }, { name: 'time', type: 3, value: '10:30' },
    ]));
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time) 10:30 UTC') && out.data.content.includes('was 09:00'), out.data.content);
    assert.strictEqual(store.reminders[0].reminder_time, '10:30');
    assert.strictEqual(store.reminders[0].last_sent_date, null);
  });
  await t('update: unknown id, invalid time, and regular reminder are refused', async () => {
    let out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: 999 }, { name: 'time', type: 3, value: '10:00' }]));
    assert.ok(out.data.content.includes('not found'));
    out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: 1 }, { name: 'time', type: 3, value: 'xx' }]));
    assert.ok(out.data.content.startsWith('Invalid time'));
    store.reminders.push({ id: '50', guild_id: 'G1', kind: 'reminder', weekday: 1, reminder_time: '02:00', timezone: 'UTC' });
    out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: 50 }, { name: 'time', type: 3, value: '10:00' }]));
    assert.ok(out.data.content.includes('regular reminder'));
    assert.strictEqual(store.reminders.find((r) => r.id === '50').reminder_time, '02:00');
  });
  await t('update cannot touch another server\'s schedule', async () => {
    const id = Number(store.reminders[0].id);
    const body = mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: id }, { name: 'time', type: 3, value: '01:00' }], { guild_id: 'OTHER' });
    const out = await run(body);
    assert.ok(out.data.content.includes('not found'));
    assert.strictEqual(store.reminders[0].reminder_time, '10:30');
  });
  await t('cron fires the maintenance schedule at its UTC time', async () => {
    store.reminders = store.reminders.filter((r) => r.kind === 'maintenance');
    store.reminders[0].reminder_time = '09:00';
    sentMessages.length = 0;
    freeze('2026-11-19T09:00:10Z'); // Thursday
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(JSON.parse(res.body).sent.length, 1);
    assert.strictEqual(sentMessages[0].body.content, '<@&R9>');
    assert.ok(sentMessages[0].body.embeds[0].description.startsWith('🔧 Maintenance schedule reminder'), sentMessages[0].body.embeds[0].description);
  });

  console.log('Daily recurrence');
  await t('daily reminder (weekday null) is due on every weekday, not only one', async () => {
    const daily = { weekday: null, reminder_time: '09:00', timezone: 'UTC' };
    for (const day of ['09', '10', '11', '12', '13', '14', '15']) { // Mon..Sun
      assert.ok(dueOccurrence(daily, DateTime.fromISO(`2026-11-${day}T09:00:10Z`), 5), `day ${day}`);
    }
    assert.strictEqual(dueOccurrence(daily, DateTime.fromISO('2026-11-09T09:06:00Z'), 5), null);
  });
  await t('daily reminder at 23:59 is still caught after midnight', async () => {
    const daily = { weekday: null, reminder_time: '23:59', timezone: 'UTC' };
    const due = dueOccurrence(daily, DateTime.fromISO('2026-11-10T00:01:00Z'), 5);
    assert.ok(due); assert.strictEqual(due.localDate, '2026-11-09');
  });
  await t('weekly reminders are unchanged (still only their weekday)', async () => {
    const weekly = { weekday: 4, reminder_time: '09:00', timezone: 'UTC' }; // Thursday
    assert.ok(dueOccurrence(weekly, DateTime.fromISO('2026-11-19T09:00:10Z'), 5));
    assert.strictEqual(dueOccurrence(weekly, DateTime.fromISO('2026-11-20T09:00:10Z'), 5), null);
  });
  await t('/reminder add with "Every day" stores weekday null', async () => {
    store.reminders = [];
    const out = await run(mcmd('reminder', [{ name: 'add', type: 1, options: [
      { name: 'weekday', type: 3, value: 'daily' }, { name: 'time', type: 3, value: '08:00' },
      { name: 'channel', type: 7, value: 'C1' }, { name: 'message', type: 3, value: 'Standup' },
      { name: 'timezone', type: 3, value: 'UTC' },
    ] }]));
    assert.ok(out.data.content.includes('Every day 08:00'), out.data.content);
    assert.strictEqual(store.reminders[0].weekday, null);
  });
  await t('/reminder list shows daily reminders as "Daily"', async () => {
    const out = await run(mcmd('reminder', [{ name: 'list', type: 1, options: [] }]));
    assert.ok(out.data.embeds[0].description.includes('Daily 08:00'), out.data.embeds[0].description);
  });
  await t('a daily maintenance row from an older version can still be updated and stays daily', async () => {
    // /maintenance-schedule no longer creates repeating rows, but old ones may exist in the database.
    store.reminders = [{ id: '80', guild_id: 'G1', channel_id: 'C9', user_id: null, role_id: 'R9', message: 'm',
      weekday: null, run_date: null, reminder_time: '09:00', timezone: 'UTC', kind: 'maintenance', is_active: true, last_sent_date: null }];
    let out = await run(mcmd('maintenance-schedule-update', [
      { name: 'id', type: 4, value: Number(store.reminders[0].id) }, { name: 'time', type: 3, value: '10:15' },
    ]));
    assert.ok(out.data.content.includes('Every day 10:15 UTC') && out.data.content.includes('was 09:00'), out.data.content);
    assert.strictEqual(store.reminders[0].weekday, null);
  });
  await t('cron sends such a daily row on two different weekdays, once each', async () => {
    store.reminders[0].reminder_time = '09:00'; store.reminders[0].last_sent_date = null;
    sentMessages.length = 0;
    for (const iso of ['2026-11-17T09:00:10Z', '2026-11-17T09:01:10Z', '2026-11-20T09:00:10Z']) { // Tue, Tue again, Fri
      freeze(iso);
      const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    }
    assert.strictEqual(sentMessages.length, 2); // Tue once (no duplicate), Fri once
  });

  console.log('One-time reminders');
  const addOpts = (o) => Object.entries(o).map(([name, value]) => ({ name, type: 3, value }));
  const remAdd = (o) => run(mcmd('reminder', [{ name: 'add', type: 1, options: addOpts(o) }]));
  freeze('2026-11-18T10:00:00Z'); // Wednesday

  await t('parseDateInput accepts ISO and "19 November 2026"; rejects junk', async () => {
    assert.strictEqual(parseDateInput('2026-11-19'), '2026-11-19');
    assert.strictEqual(parseDateInput('19 November 2026'), '2026-11-19');
    assert.strictEqual(parseDateInput('19 Nov 2026'), '2026-11-19');
    assert.strictEqual(parseDateInput('2026-02-30'), null);
    assert.strictEqual(parseDateInput('soon'), null);
  });
  await t('one-time reminder is due on its date only, not the next week', async () => {
    const once = { weekday: 4, run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC' };
    assert.ok(dueOccurrence(once, DateTime.fromISO('2026-11-19T09:00:10Z'), 5));
    assert.strictEqual(dueOccurrence(once, DateTime.fromISO('2026-11-26T09:00:10Z'), 5), null);
    assert.strictEqual(dueOccurrence(once, DateTime.fromISO('2026-11-12T09:00:10Z'), 5), null);
  });
  await t('isExpiredOnce: only for one-time reminders past their window', async () => {
    const once = { weekday: 4, run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC' };
    assert.ok(!isExpiredOnce(once, DateTime.fromISO('2026-11-19T09:03:00Z'), 5));
    assert.ok(isExpiredOnce(once, DateTime.fromISO('2026-11-19T09:06:00Z'), 5));
    assert.ok(!isExpiredOnce({ weekday: 4, run_date: null, reminder_time: '09:00', timezone: 'UTC' }, DateTime.fromISO('2030-01-01T00:00:00Z'), 5));
  });
  await t('/reminder add weekday:Friday (no date) stays weekly', async () => {
    store.reminders = [];
    const out = await remAdd({ weekday: '5', time: '07:35', channel: 'C1', message: 'testing', timezone: 'UTC' });
    assert.ok(out.data.content.includes('Every Friday 07:35'), out.data.content);
    assert.strictEqual(store.reminders[0].weekday, 5); assert.strictEqual(store.reminders[0].run_date, null);
  });
  await t('/reminder add with a date is one-time', async () => {
    const out = await remAdd({ weekday: '4', time: '09:00', channel: 'C1', message: 'once', timezone: 'UTC', date: '2026-11-19' });
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time) 09:00'), out.data.content);
    const row = store.reminders[1];
    assert.strictEqual(row.run_date, '2026-11-19'); assert.strictEqual(row.weekday, 4);
  });
  await t('date with the wrong weekday / Every day / past date / bad date are refused', async () => {
    const base = { time: '09:00', channel: 'C1', message: 'x', timezone: 'UTC' };
    let out = await remAdd({ ...base, weekday: '5', date: '2026-11-19' });
    assert.ok(out.data.content.includes('is a Thursday'), out.data.content);
    out = await remAdd({ ...base, weekday: 'daily', date: '2026-11-19' });
    assert.ok(out.data.content.includes('is a Thursday'), out.data.content);
    out = await remAdd({ ...base, weekday: '2', date: '2026-11-10' });
    assert.ok(out.data.content.includes('already passed'), out.data.content);
    out = await remAdd({ ...base, weekday: '4', date: 'soon' });
    assert.ok(out.data.content.startsWith('Invalid date'), out.data.content);
    assert.strictEqual(store.reminders.length, 2); // nothing extra was stored
  });
  await t('/reminder list labels weekly, and one-time entries', async () => {
    const out = await run(mcmd('reminder', [{ name: 'list', type: 1, options: [] }]));
    const d = out.data.embeds[0].description;
    assert.ok(d.includes('Every Fri 07:35') && d.includes('Thu 2026-11-19 (once) 09:00'), d);
  });
  await t('/maintenance-schedule one-time (user example: Thursday 19 November 2026 09:00 UTC)', async () => {
    store.reminders = [];
    const out = await run(mcmd('maintenance-schedule', addOpts({
      date: '19 November 2026', time: '09:00', channel: 'C9', message: 'Maintenance Update Complete!',
    })));
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time) 09:00 UTC'), out.data.content);
    const row = store.reminders[0];
    assert.strictEqual(row.run_date, '2026-11-19'); assert.strictEqual(row.timezone, 'UTC');
    assert.strictEqual(row.kind, 'maintenance'); assert.strictEqual(row.message, 'Maintenance Update Complete!');
  });
  await t('update of a one-time schedule: time changes, a past moment is refused', async () => {
    const id = Number(store.reminders[0].id);
    let out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: id }, { name: 'time', type: 3, value: '10:00' }]));
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time) 10:00 UTC'), out.data.content);
    freeze('2026-11-19T09:30:00Z');
    out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: id }, { name: 'time', type: 3, value: '08:00' }]));
    assert.ok(out.data.content.includes('already passed'), out.data.content);
    assert.strictEqual(store.reminders[0].reminder_time, '10:00');
    store.reminders[0].reminder_time = '09:00';
  });
  let sentMaintId;
  await t('cron sends the one-time maintenance reminder once, DELETES it, and never repeats next Thursday', async () => {
    sentMessages.length = 0;
    sentMaintId = Number(store.reminders[0].id);
    freeze('2026-11-19T09:00:10Z');
    let res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(JSON.parse(res.body).sent.length, 1);
    assert.strictEqual(sentMessages[0].body.content, undefined); // no mention
    assert.ok(sentMessages[0].body.embeds[0].description.startsWith('Maintenance Update Complete!'));
    assert.strictEqual(store.reminders.length, 0);
    freeze('2026-11-26T09:00:10Z'); // next Thursday
    res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(JSON.parse(res.body).sent.length, 0); assert.strictEqual(sentMessages.length, 1);
    const list = await run(mcmd('reminder', [{ name: 'list', type: 1, options: [] }]));
    assert.ok(list.data.content.startsWith('No active'), JSON.stringify(list));
  });
  await t('update of a maintenance schedule that was already sent+deactivated is refused', async () => {
    const out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: sentMaintId }, { name: 'time', type: 3, value: '11:00' }]));
    assert.ok(out.data.content.includes('was not found'), out.data.content);
  });
  await t('update refuses a one-time schedule that is switched off (delete fallback)', async () => {
    store.reminders = [{ id: '90', guild_id: 'G1', channel_id: 'C1', user_id: null, role_id: null, message: 'm', weekday: 4,
      run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC', kind: 'maintenance', is_active: false, last_sent_date: null }];
    const out = await run(mcmd('maintenance-schedule-update', [{ name: 'id', type: 4, value: 90 }, { name: 'time', type: 3, value: '11:00' }]));
    assert.ok(out.data.content.includes('already sent'), out.data.content);
  });
  // ---- postponed (date) and ended early (force) ----
  const upd = (opts) => run(mcmd('maintenance-schedule-update', opts));
  const frc = (opts = []) => run(mcmd('force-maintenance-update', opts));
  const pend = (id, extra = {}) => maintRow(String(id), { run_date: '2026-12-09', reminder_time: '10:00', weekday: 3, ...extra });
  await t('update: postponed to the next day (date only) keeps the time, fixes the weekday', async () => {
    freeze('2026-12-08T04:00:00Z'); store.reminders = [pend(301)];
    const out = await upd([{ name: 'id', type: 4, value: 301 }, { name: 'date', type: 3, value: '2026-12-10' }]);
    assert.ok(out.data.content.includes('Thursday 2026-12-10 (one-time) 10:00 UTC') && out.data.content.includes('was 2026-12-09 10:00'), out.data.content);
    assert.strictEqual(store.reminders[0].run_date, '2026-12-10'); assert.strictEqual(store.reminders[0].reminder_time, '10:00');
    assert.strictEqual(store.reminders[0].weekday, 4);
  });
  await t('update: the postponed schedule fires on the NEW day only', async () => {
    sentMessages.length = 0;
    freeze('2026-12-09T10:00:10Z'); assert.deepStrictEqual((await runCron()).sent, []);
    freeze('2026-12-10T10:00:10Z'); const body = await runCron();
    assert.deepStrictEqual(body.sent, ['301']); assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 1); assert.strictEqual(store.reminders[0].is_active, false);
  });
  await t('update: date and time together ("10 December 2026" + 11:00)', async () => {
    freeze('2026-12-08T04:00:00Z'); store.reminders = [pend(302)];
    const out = await upd([{ name: 'id', type: 4, value: 302 }, { name: 'date', type: 3, value: '10 December 2026' }, { name: 'time', type: 3, value: '11:00' }]);
    assert.ok(out.data.content.includes('Thursday 2026-12-10 (one-time) 11:00 UTC'), out.data.content);
    assert.strictEqual(store.reminders[0].run_date, '2026-12-10'); assert.strictEqual(store.reminders[0].reminder_time, '11:00');
  });
  await t('update: needs a date or a time; a past date, a bad date and a repeating schedule are refused', async () => {
    freeze('2026-12-08T04:00:00Z'); store.reminders = [pend(303)];
    let out = await upd([{ name: 'id', type: 4, value: 303 }]);
    assert.ok(out.data.content.includes('Give a new'), out.data.content);
    out = await upd([{ name: 'id', type: 4, value: 303 }, { name: 'date', type: 3, value: '2026-12-01' }]);
    assert.ok(out.data.content.includes('already passed'), out.data.content);
    out = await upd([{ name: 'id', type: 4, value: 303 }, { name: 'date', type: 3, value: 'tomorrow' }]);
    assert.ok(out.data.content.includes('Invalid date'), out.data.content);
    assert.strictEqual(store.reminders[0].run_date, '2026-12-09');
    store.reminders = [pend(304, { run_date: null, weekday: null })];
    out = await upd([{ name: 'id', type: 4, value: 304 }, { name: 'date', type: 3, value: '2026-12-10' }]);
    assert.ok(out.data.content.includes('repeats'), out.data.content);
  });
  await t('force: the finished message moves to now + 1 minute (09:30 -> 09:31), is sent, then retained inactive', async () => {
    freeze('2026-12-09T09:30:20Z'); store.reminders = [pend(310)]; sentMessages.length = 0;
    const out = await frc([{ name: 'id', type: 4, value: 310 }]);
    assert.ok(out.data.content.includes('2026-12-09 10:00 UTC → **2026-12-09 09:31 UTC**'), out.data.content);
    assert.strictEqual(store.reminders[0].run_date, '2026-12-09'); assert.strictEqual(store.reminders[0].reminder_time, '09:31');
    freeze('2026-12-09T09:30:40Z'); assert.deepStrictEqual((await runCron()).sent, []); // not yet
    freeze('2026-12-09T09:31:05Z'); const body = await runCron();
    assert.deepStrictEqual(body.sent, ['310']); assert.deepStrictEqual(body.deleted, []);
    assert.strictEqual(store.reminders.length, 1); assert.strictEqual(store.reminders[0].is_active, false);
  });
  await t('force: works across midnight and without id when exactly one schedule is pending', async () => {
    freeze('2026-12-09T23:59:30Z'); store.reminders = [pend(311, { run_date: '2026-12-10', reminder_time: '10:00', weekday: 4 })];
    const out = await frc();
    assert.ok(out.data.content.includes('**2026-12-10 00:00 UTC**'), out.data.content);
    assert.strictEqual(store.reminders[0].run_date, '2026-12-10'); assert.strictEqual(store.reminders[0].reminder_time, '00:00');
    assert.strictEqual(store.reminders[0].weekday, 4);
  });
  await t('force: no id with none / several pending, unknown id, regular reminder, info, repeating', async () => {
    freeze('2026-12-09T09:30:20Z'); store.reminders = [];
    let out = await frc(); assert.ok(out.data.content.includes('no pending'), out.data.content);
    store.reminders = [pend(320), pend(321, { reminder_time: '11:00' })];
    out = await frc(); assert.ok(out.data.content.includes('several') && out.data.content.includes('#320') && out.data.content.includes('#321'), out.data.content);
    assert.strictEqual(store.reminders[0].reminder_time, '10:00'); // nothing changed
    out = await frc([{ name: 'id', type: 4, value: 999 }]); assert.ok(out.data.content.includes('was not found'), out.data.content);
    store.reminders = [pend(322, { kind: 'reminder' }), pend(323, { kind: 'maintenance_info' }), pend(324, { run_date: null, weekday: null })];
    out = await frc([{ name: 'id', type: 4, value: 322 }]); assert.ok(out.data.content.includes('regular reminder'), out.data.content);
    out = await frc([{ name: 'id', type: 4, value: 323 }]); assert.ok(out.data.content.includes('new schedule'), out.data.content);
    out = await frc([{ name: 'id', type: 4, value: 324 }]); assert.ok(out.data.content.includes("can't be forced"), out.data.content);
  });
  await t('force: a schedule that is already due is left alone', async () => {
    freeze('2026-12-09T09:30:20Z'); store.reminders = [pend(330, { reminder_time: '09:31' })];
    const out = await frc([{ name: 'id', type: 4, value: 330 }]);
    assert.ok(out.data.content.includes('Nothing was changed'), out.data.content);
    assert.strictEqual(store.reminders[0].reminder_time, '09:31');
  });
  await t('force/update are only for Admin / Vice', async () => {
    store.reminders = [pend(340)];
    const stranger = { user: { id: 'U-RANDOM' }, roles: ['x'] };
    for (const n of ['force-maintenance-update', 'maintenance-schedule-update']) {
      const res = mockRes();
      await interactions(signed({ ...mcmd(n, [{ name: 'id', type: 4, value: 340 }, { name: 'time', type: 3, value: '09:31' }]), member: stranger }), res);
      assert.ok(JSON.parse(res.body).data.content.includes('permission'), n);
    }
    assert.strictEqual(store.reminders[0].reminder_time, '10:00');
  });
  store.reminders = []; freeze('2026-11-09T02:00:20Z');
  // ---- /self-promote-live and /self-promote-content ----
  const promote = require('../lib/promote');
  const sopt = (name, value, type = 3) => ({ name, type, value });
  const YT = 'https://www.youtube.com/watch?v=abc123';
  await t('promo text: live and content, default and custom wording, url validation', async () => {
    assert.strictEqual(promote.buildPromoMessage('live', { name: 'Cavalitionzs', url: YT }).message, `🔴 **Cavalitionzs** is live over at ${YT}`);
    assert.strictEqual(promote.buildPromoMessage('live', { name: 'Cavalitionzs', url: YT, message: 'is streaming   now at' }).message, `🔴 **Cavalitionzs** is streaming now at ${YT}`);
    assert.strictEqual(promote.buildPromoMessage('content', { name: 'Cavalitionzs', title: 'My New Video', url: YT }).message, `🎬 **Cavalitionzs** just uploaded **My New Video** ${YT}`);
    assert.ok(promote.buildPromoMessage('content', { name: 'C', url: YT }).error.includes('title'));
    for (const bad of ['youtube.com/watch?v=1', 'ftp://x.com/a', 'https://localhost/x', 'https://a b.com', 'javascript:alert(1)', '']) {
      assert.ok(promote.buildPromoMessage('live', { name: 'C', url: bad }).error, bad);
    }
    assert.ok(promote.buildPromoMessage('live', { name: 'C', url: YT, message: 'x'.repeat(2000) }).error.includes('too long'));
  });
  await t('/self-promote-live: posted at the next minute (12:00 -> 12:01) with @everyone, then deleted', async () => {
    freeze('2026-12-10T05:00:20Z'); store.reminders = []; sentMessages.length = 0;
    const out = await run(mcmd('self-promote-live', [sopt('name', 'Cavalitionzs'), sopt('url', YT)]));
    assert.ok(out.data.content.includes('2026-12-10 05:01 UTC') && out.data.content.includes('@everyone'), out.data.content);
    assert.deepStrictEqual(out.data.allowed_mentions, { parse: [] });
    assert.strictEqual(store.reminders.length, 1);
    const r = store.reminders[0];
    assert.strictEqual(r.kind, 'promo_live'); assert.strictEqual(r.role_id, 'G1'); assert.strictEqual(r.channel_id, 'SF1'); assert.strictEqual(r.created_by_user_id, ADMIN_ID);
    assert.strictEqual(r.run_date, '2026-12-10'); assert.strictEqual(r.reminder_time, '05:01'); assert.strictEqual(r.timezone, 'UTC'); assert.strictEqual(r.weekday, 4);
    freeze('2026-12-10T05:00:50Z'); assert.deepStrictEqual((await runCron()).sent, []); // not yet
    freeze('2026-12-10T05:01:05Z'); const body = await runCron();
    assert.deepStrictEqual(body.sent, [r.id]); assert.deepStrictEqual(body.deleted, [r.id]);
    const m = sentMessages[0];
    assert.ok(m.url.endsWith('/channels/SF1/messages'), m.url);
    assert.strictEqual(m.body.content, '@everyone');
    assert.ok(m.body.embeds[0].description.startsWith(`🔴 **Cavalitionzs** is live over at ${YT}\n🕒`), m.body.embeds[0].description);
    assert.strictEqual(m.body.embeds[0].color, 0xed4245); // live: red
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: ['everyone'], roles: [], users: [] });
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/self-promote-content with another role and channel mentions only that role', async () => {
    freeze('2026-12-10T05:00:20Z'); store.reminders = []; sentMessages.length = 0;
    const out = await run(mcmd('self-promote-content', [sopt('name', 'Cavalitionzs'), sopt('title', 'Boss Guide'), sopt('url', YT), sopt('role', 'R5', 8), sopt('channel', 'C77', 7), sopt('message', 'posted a new video:')]));
    assert.ok(out.data.content.includes('<@&R5>') && out.data.content.includes('<#C77>'), out.data.content);
    assert.strictEqual(store.reminders[0].kind, 'promo_content');
    freeze('2026-12-10T05:01:05Z'); await runCron();
    const m = sentMessages[0];
    assert.ok(m.url.endsWith('/channels/C77/messages'), m.url);
    assert.strictEqual(m.body.content, '<@&R5>');
    assert.ok(m.body.embeds[0].description.startsWith(`🎬 **Cavalitionzs** posted a new video: **Boss Guide** ${YT}`), m.body.embeds[0].description);
    assert.strictEqual(m.body.embeds[0].color, 0xf39c12); // content: orange
    assert.deepStrictEqual(m.body.allowed_mentions, { parse: [], roles: ['R5'], users: [] });
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/self_promote: bad url creates nothing; listed with 📣; can be cancelled; open to every member', async () => {
    freeze('2026-12-10T05:00:20Z'); store.reminders = [];
    let out = await run(mcmd('self-promote-live', [sopt('name', 'C'), sopt('url', 'not a link')]));
    assert.ok(out.data.content.includes('Invalid `url`') && store.reminders.length === 0, out.data.content);
    await run(mcmd('self-promote-live', [sopt('name', 'C'), sopt('url', YT)]));
    out = await run(cmd('list', []));
    assert.ok(JSON.stringify(out).includes('📣'), JSON.stringify(out).slice(0, 300));
    const id = Number(store.reminders[0].id);
    out = await run(cmd('delete', [sopt('id', id, 4)]));
    assert.strictEqual(store.reminders.length, 0);
    const stranger = { user: { id: 'U-RANDOM' }, roles: ['x'] };
    for (const n of ['self-promote-live', 'self-promote-content']) {
      const res = mockRes();
      await interactions(signed({ ...mcmd(n, [sopt('name', 'C'), sopt('url', YT), sopt('title', 'T')]), member: stranger }), res);
      assert.ok(JSON.parse(res.body).data.content.includes('will be posted'), n);
    }
    assert.strictEqual(store.reminders.length, 2);
    store.reminders = [];
  });
  await t('/reminder delete: creator-managed channel owner can delete, another member cannot, Admin/Vice override', async () => {
    process.env.SELF_PROMOTE_CHANNEL_ID = 'SF1';
process.env.BOSS_SCHEDULE_CHANNEL_ID = 'BOSS1';
process.env.SERVER_RESET_CHANNEL_ID = 'RESET1';
    store.reminders = [];
    const creator = { user: { id: 'USER1' }, roles: [] };
    const other = { user: { id: 'USER2' }, roles: [] };
    const makePromo = async () => {
      const res = await run({ ...mcmd('self-promote-live', [sopt('name', 'Creator'), sopt('url', YT), sopt('channel', '1580501750865989642', 7)], { member: creator }) });
      assert.ok(res.data.content.includes('will be posted'));
      return store.reminders[0].id;
    };
    let id = await makePromo();
    let res = await run({ ...cmd('delete', [sopt('id', Number(id), 4)], other) });
    assert.ok(res.data.content.includes('only delete your own'));
    assert.strictEqual(store.reminders.length, 1);
    res = await run({ ...cmd('delete', [sopt('id', Number(id), 4)], creator) });
    assert.ok(res.data.content.includes('deleted'));
    assert.strictEqual(store.reminders.length, 0);

    id = await makePromo();
    res = await run({ ...cmd('delete', [sopt('id', Number(id), 4)], { user: { id: 'ADMIN1' }, roles: [] }) });
    assert.ok(res.data.content.includes('deleted'));
    assert.strictEqual(store.reminders.length, 0);

    id = await makePromo();
    res = await run({ ...cmd('delete', [sopt('id', Number(id), 4)], { user: { id: 'USER3' }, roles: ['VICE1'] }) });
    assert.ok(res.data.content.includes('deleted'));
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/reminder delete: configured admin-only channels reject regular users', async () => {
    store.reminders = [{ id: '800', guild_id: 'G1', channel_id: '1568092313077682276', created_by_user_id: 'USER1', is_active: true }];
    const res = await run({ ...cmd('delete', [sopt('id', 800, 4)], { user: { id: 'USER1' }, roles: [] }) });
    assert.ok(res.data.content.includes('Admin or Vice'));
    assert.strictEqual(store.reminders.length, 1);
    const admin = await run({ ...cmd('delete', [sopt('id', 800, 4)], { user: { id: 'ADMIN1' }, roles: [] }) });
    assert.ok(admin.data.content.includes('deleted'));
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('announcement embed: colours per kind, YouTube thumbnail, /reminder add mention on its own line', () => {
    const { buildAnnouncementPayload, youtubeId } = require('../lib/announce');
    assert.strictEqual(youtubeId('https://www.youtube.com/watch?v=iwKHvnZ5Afw'), 'iwKHvnZ5Afw');
    assert.strictEqual(youtubeId('https://youtu.be/iwKHvnZ5Afw?t=3'), 'iwKHvnZ5Afw');
    assert.strictEqual(youtubeId('https://www.youtube.com/live/iwKHvnZ5Afw?si=x'), 'iwKHvnZ5Afw');
    assert.strictEqual(youtubeId('https://twitch.tv/someone'), null);
    const live = buildAnnouncementPayload({ guild_id: 'G', role_id: 'G', kind: 'promo_live', message: '🔴 **C** is live over at https://youtu.be/iwKHvnZ5Afw' }, 100);
    assert.strictEqual(live.content, '@everyone');
    assert.strictEqual((live.content.match(/@/g) || []).length, 1, 'the @everyone mention must contain exactly one @');
    const weeklyReset = buildAnnouncementPayload({
      guild_id: '1567909767056461895',
      role_id: '1567909767056461895',
      user_id: null,
      kind: 'reminder',
      message: "Weekly reset, don't forget to claim weekly resources!",
    }, 100);
    assert.strictEqual(weeklyReset.content, '@everyone');
    assert.strictEqual((weeklyReset.content.match(/@/g) || []).length, 1);
    assert.deepStrictEqual(weeklyReset.allowed_mentions.parse, ['everyone']);
    assert.strictEqual(live.embeds[0].image.url, 'https://i.ytimg.com/vi/iwKHvnZ5Afw/hqdefault.jpg');
    const rem = buildAnnouncementPayload({ guild_id: 'G', user_id: 'U1', kind: 'reminder', message: 'testing' }, 100);
    assert.strictEqual(rem.content, '<@U1>');
    assert.strictEqual(rem.embeds[0].description, 'testing\n🕒 <t:100:F> (<t:100:R>)');
    assert.strictEqual(rem.embeds[0].image, undefined);
    const colors = ['maintenance_info', 'maintenance', 'promo_live', 'promo_content', 'reminder', undefined]
      .map((kind) => buildAnnouncementPayload({ guild_id: 'G', kind, message: 'x' }, 1).embeds[0].color);
    assert.deepStrictEqual(colors, [0x0077be, 0x77dd77, 0xed4245, 0xf39c12, 0x00ffff, 0x00ffff]);
    const boss = buildAnnouncementPayload({ guild_id: 'G', channel_id: 'BOSS1', kind: 'reminder', message: 'boss' }, 1);
    const reset = buildAnnouncementPayload({ guild_id: 'G', channel_id: 'RESET1', kind: 'reminder', message: 'reset' }, 1);
    assert.strictEqual(boss.embeds[0].color, 0x0077be);
    assert.strictEqual(reset.embeds[0].color, 0xc3a6ff);
  });
  store.reminders = []; freeze('2026-11-09T02:00:20Z');
  await t('a missed one-time reminder is deactivated by cron instead of lingering', async () => {
    store.reminders = [{ id: '70', guild_id: 'G1', channel_id: 'C1', user_id: null, role_id: null, message: 'm', weekday: 4,
      run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC', kind: 'reminder', is_active: true, last_sent_date: null }];
    sentMessages.length = 0;
    freeze('2026-11-19T12:00:00Z');
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    const body = JSON.parse(res.body);
    assert.deepStrictEqual(body.sent, []); assert.deepStrictEqual(body.expired, ['70']);
    assert.strictEqual(store.reminders[0].is_active, false); assert.strictEqual(sentMessages.length, 0);
  });

  console.log('Date without weekday');
  freeze('2026-11-18T04:00:00Z'); // Wednesday
  await t('/maintenance-schedule date:2026-11-18 time:04:17 mention:True (user example)', async () => {
    store.reminders = []; sentMessages.length = 0;
    const out = await run(mcmd('maintenance-schedule', [
      { name: 'date', type: 3, value: '2026-11-18' }, { name: 'time', type: 3, value: '04:17' },
      { name: 'channel', type: 7, value: 'C9' }, { name: 'message', type: 3, value: 'Testing' },
      { name: 'mention', type: 5, value: true },
    ]));
    assert.ok(out.data.content.includes('Wednesday 2026-11-18 (one-time) 04:17 UTC'), out.data.content);
    const row = store.reminders[0];
    assert.strictEqual(row.weekday, 3); assert.strictEqual(row.run_date, '2026-11-18');
    assert.strictEqual(row.user_id, ADMIN_ID); assert.strictEqual(row.timezone, 'UTC');
  });
  await t('cron sends it at 04:17 UTC with the mention, then deletes it', async () => {
    freeze('2026-11-18T04:17:10Z');
    const res = mockRes(); await cron(cronReq({ authorization: 'Bearer test-secret' }), res);
    assert.strictEqual(JSON.parse(res.body).sent.length, 1);
    assert.strictEqual(sentMessages[0].body.content, `<@${ADMIN_ID}>`);
    assert.ok(sentMessages[0].body.embeds[0].description.startsWith('Testing\n🕒'), sentMessages[0].body.embeds[0].description);
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/reminder add also works with a date and no weekday', async () => {
    freeze('2026-11-18T04:00:00Z'); store.reminders = [];
    const out = await run(mcmd('reminder', [{ name: 'add', type: 1, options: addOpts({
      date: '2026-11-19', time: '09:00', channel: 'C1', message: 'x', timezone: 'UTC' }) }]));
    assert.ok(out.data.content.includes('Thursday 2026-11-19 (one-time)'), out.data.content);
    assert.strictEqual(store.reminders[0].weekday, 4);
  });
  await t('neither weekday nor date is refused with a clear message (/reminder add)', async () => {
    store.reminders = [];
    let out = await run(mcmd('reminder', [{ name: 'add', type: 1, options: addOpts({ time: '09:00', channel: 'C1', message: 'x' }) }]));
    assert.ok(out.data.content.startsWith('Choose how this repeats'), out.data.content);
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/reminder add: date + a wrong weekday is refused; date + the right weekday works', async () => {
    const base = { date: '2026-11-19', time: '09:00', channel: 'C1', message: 'x', timezone: 'UTC' };
    let out = await run(mcmd('reminder', [{ name: 'add', type: 1, options: addOpts({ ...base, weekday: '5' }) }]));
    assert.ok(out.data.content.includes('is a Thursday'), out.data.content);
    out = await run(mcmd('reminder', [{ name: 'add', type: 1, options: addOpts({ ...base, weekday: '4' }) }]));
    assert.ok(out.data.content.includes('created'), out.data.content);
  });

  console.log('/maintenance-schedule is one-time only');
  await t('/maintenance-schedule without a date is refused and stores nothing', async () => {
    store.reminders = [];
    const out = await run(mcmd('maintenance-schedule', addOpts({ time: '09:00', channel: 'C9' })));
    assert.ok(out.data.content.startsWith('A date is required'), out.data.content);
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('/maintenance-schedule refuses a past date and a bad date', async () => {
    let out = await run(mcmd('maintenance-schedule', addOpts({ date: '2026-11-10', time: '09:00', channel: 'C9' })));
    assert.ok(out.data.content.includes('already passed'), out.data.content);
    out = await run(mcmd('maintenance-schedule', addOpts({ date: 'soon', time: '09:00', channel: 'C9' })));
    assert.ok(out.data.content.startsWith('Invalid date'), out.data.content);
    assert.strictEqual(store.reminders.length, 0);
  });
  await t('every /maintenance-schedule row is one-time (run_date set), never repeating', async () => {
    await run(mcmd('maintenance-schedule', addOpts({ date: '2026-11-19', time: '09:00', channel: 'C9' })));
    assert.strictEqual(store.reminders.length, 1);
    assert.strictEqual(store.reminders[0].run_date, '2026-11-19');
    assert.strictEqual(store.reminders[0].kind, 'maintenance');
  });

  console.log('Cron plan (reduced schedule)');
  const bossRows = [];
  for (const [weekday, hours] of [[5, [10, 18]], [6, [2, 10, 18]], [7, [2, 10, 18]], [1, [2]]]) {
    for (const h of hours) bossRows.push({ weekday, run_date: null, reminder_time: `${String(h).padStart(2, '0')}:00`, timezone: 'UTC' });
  }
  // Must be an explicit UTC DateTime: .set({ hour }) below would otherwise use the computer's own timezone.
  const PLAN_NOW = DateTime.fromISO('2026-11-23T00:00:00Z', { zone: 'utc' }); // a Monday

  // Replays every call of the plan over three weeks and checks that each reminder
  // occurrence has a call inside its delivery window (the same rule cron.js uses).
  const assertCovered = (reminders, windowMinutes) => {
    const plan = buildPlan(reminders, PLAN_NOW, windowMinutes);
    const calls = [];
    for (const j of plan.jobs) for (const d of j.days) for (const h of j.hours) for (const m of j.minutes) {
      for (const w of [-1, 0, 1]) calls.push(PLAN_NOW.plus({ days: d - 1 + 7 * w }).set({ hour: h, minute: m, second: 10 }));
    }
    let checked = 0;
    for (const r of reminders) {
      for (const occ of occurrences(r, PLAN_NOW, windowMinutes)) {
        const hit = calls.find((c) => c >= occ && c < occ.plus({ minutes: windowMinutes }) && dueOccurrence(r, c, windowMinutes));
        assert.ok(hit, `no call covers ${r.reminder_time} ${r.timezone} at ${occ.toISO()} (window ${windowMinutes})`);
        checked++;
      }
    }
    return { plan, checked };
  };

  await t('boss schedule (Fri 10/18, Sat+Sun 2/10/18, Mon 2 UTC) needs only 3 jobs / 18 calls a week', async () => {
    const plan = buildPlan(bossRows, PLAN_NOW, 5);
    assert.deepStrictEqual(plan.offsets, [0, 2]);
    assert.deepStrictEqual(plan.jobs, [
      { days: [1], hours: [2], minutes: [0, 2] },
      { days: [5], hours: [10, 18], minutes: [0, 2] },
      { days: [6, 7], hours: [2, 10, 18], minutes: [0, 2] },
    ]);
    assert.strictEqual(plan.exactCalls, 18);
    assert.ok(plan.exactCalls < 10080 / 500);
  });
  await t('simple option: one job = Mon/Fri/Sat/Sun x 2/10/18 x :00/:02', async () => {
    const plan = buildPlan(bossRows, PLAN_NOW, 5);
    assert.deepStrictEqual(plan.single, { days: [1, 5, 6, 7], hours: [2, 10, 18], minutes: [0, 2] });
    assert.strictEqual(plan.singleCalls, 24);
  });
  await t('every boss reminder is covered by the planned calls', async () => {
    assert.strictEqual(assertCovered(bossRows, 5).checked, 9);
  });
  await t('coverage also holds for other timezones, daily, one-time and odd minutes', async () => {
    const mixed = [
      { weekday: 5, run_date: null, reminder_time: '07:35', timezone: 'Asia/Jakarta' },
      { weekday: null, run_date: null, reminder_time: '12:00', timezone: 'UTC' },
      { weekday: 4, run_date: '2026-11-26', reminder_time: '09:00', timezone: 'UTC' },
      { weekday: 6, run_date: null, reminder_time: '20:15', timezone: 'America/New_York' },
      ...bossRows,
    ];
    for (const w of [3, 5, 10]) assertCovered(mixed, w);
  });
  await t('a tiny catch-up window falls back to a single call per slot', async () => {
    assert.deepStrictEqual(buildPlan(bossRows, PLAN_NOW, 2).offsets, [0]);
    assertCovered(bossRows, 2);
  });
  await t('no reminders / an expired one-time reminder -> no calls needed', async () => {
    assert.deepStrictEqual(buildPlan([], PLAN_NOW, 5).jobs, []);
    const old = [{ weekday: 4, run_date: '2026-11-19', reminder_time: '09:00', timezone: 'UTC' }];
    assert.deepStrictEqual(buildPlan(old, PLAN_NOW, 5).jobs, []);
  });

  console.log(`\nAll ${passed} checks passed.`);
})().catch((e) => { console.error('\nFAILED:', e.message); process.exit(1); });
