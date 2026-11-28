const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = (file, name) =>
  Function(
    fs
      .readFileSync(
        path.join(__dirname, '../src/resources/js/online_2v2', file),
        'utf8'
      )
      .replace(/export /g, '') +
      ';return ' +
      name
  )();
const HostMigration = load('host_migration.js', 'HostMigration');
const MembershipLog = load('membership_log.js', 'MembershipLog');
function fixture() {
  const calls = [];
  const room = {
    id: 'room',
    selfId: 'host',
    isHost: true,
    closed: false,
    peers: new Map(),
    data: {
      schema: 'test',
      hostId: 'host',
      layout: 'four',
      status: 'lobby',
      members: {
        host: { name: 'Host', slots: [] },
        z: { name: 'Z', slots: [], connected: true },
      },
    },
    transport: {
      watchOwner(id, receive) {
        receive({ hostId: 'host', term: 0, backupId: 'z' });
        return () => {};
      },
      async configureBackup(...args) {
        calls.push(args);
      },
    },
    callbacks: {},
    connected: () => false,
    emit() {},
    fail(error) {
      throw error;
    },
  };
  return { room, calls, migration: new HostMigration(room) };
}
test('backup roster writes follow membership changes, never readiness heartbeats', async () => {
  const { room, calls, migration } = fixture();
  migration.sync();
  await migration.tail;
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], 'z');
  room.data.members.z.connected = false;
  migration.sync();
  await migration.tail;
  assert.equal(calls.length, 1);
  room.data.members.a = { name: 'A', slots: [] };
  migration.sync();
  await migration.tail;
  assert.equal(calls.length, 2);
  assert.equal(calls[1][2], 'a');
  migration.close();
});
test('only current host chunks are accepted and replay deltas require an exact cursor', () => {
  const { room, migration } = fixture();
  room.selfId = 'z';
  room.isHost = false;
  room.callbacks.migrationValid = () => true;
  room.send = () => true;
  const packet = (value, token = 'one') => ({
    type: 'migration-chunk',
    kind: 'backup',
    token,
    index: 0,
    count: 1,
    text: JSON.stringify(value),
  });
  const value = {
    serial: 1,
    room: room.data,
    state: null,
    replay: {
      from: 0,
      header: { createdAt: 'now' },
      events: [{ type: 'lobby' }],
    },
  };
  migration.receive('z', packet(value));
  assert.equal(migration.backup, undefined);
  migration.receive('host', packet(value));
  assert.equal(migration.backup.replay.events.length, 1);
  migration.receive(
    'host',
    packet({ ...value, serial: 2, replay: { ...value.replay, from: 8 } }, 'two')
  );
  assert.equal(migration.backup.serial, 1);
  migration.receive(
    'host',
    packet(
      { ...value, serial: 2, replay: { ...value.replay, from: 1 } },
      'three'
    )
  );
  assert.equal(migration.backup.replay.events.length, 2);
  migration.close();
});
test('only the designated backup attempts an abrupt ownership claim', async () => {
  for (const selfId of ['z', 'other']) {
    const { room, migration } = fixture();
    room.selfId = selfId;
    room.isHost = false;
    migration.owner = { hostId: 'host', term: 2, backupId: 'z' };
    let claimed = 0;
    room.transport.claimHost = async () => {
      claimed++;
      return { hostId: 'z', term: 3 };
    };
    migration.recover = async () => {};
    assert.equal(migration.lost(), true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(claimed, selfId === 'z' ? 1 : 0);
    migration.close();
  }
});
test('membership notices distinguish admission/removal from readiness, renames, and slot changes', () => {
  const { room } = fixture();
  const log = new MembershipLog();
  assert.deepEqual(
    log.observe(room).map((e) => e.member.name),
    ['Host']
  );
  room.data.members.z.connected = false;
  room.data.members.z.name = 'Renamed';
  room.data.members.z.slots = [1];
  assert.deepEqual(log.observe(room), []);
  room.data.members.pair = { names: ['<A>', 'B'], slots: [], spectator: true };
  assert.deepEqual(
    log.observe(room).map((e) => e.action),
    ['joined']
  );
  delete room.data.members.z;
  const exit = log.observe(room);
  assert.equal(exit[0].action, 'left');
  assert.equal(exit[0].member.name, 'Renamed');
  assert.deepEqual(log.observe(room), []);
});

test('an obsolete ownership listener cannot migrate a newly opened room', async () => {
  const { room, migration } = fixture();
  const callbacks = [];
  room.transport.watchOwner = (id, callback) => {
    callbacks.push(callback);
    return () => {};
  };
  let recovered = 0;
  migration.recover = async () => {
    recovered++;
  };
  migration.sync();
  await migration.tail;
  migration.close();
  room.id = 'another-room';
  migration.sync();
  await migration.tail;
  callbacks[0]({ hostId: 'z', term: 99 });
  assert.equal(recovered, 0);
  migration.close();
});

test('unseeded checkpoints are accepted only when explicitly requested for host physics', () => {
  const source = fs
    .readFileSync(
      path.join(__dirname, '../src/resources/js/online_2v2/checkpoint.js'),
      'utf8'
    )
    .replace(/^import[^;]+;\r?\n/gm, '')
    .replace(/export /g, '');
  const valid = Function(source + ';return validCheckpoint;')();
  const value = {
    values: {},
    state: 'round',
    scores: [0, 0],
    nextServer: [0, 0],
    players: Array(4).fill({}),
    inputs: Array(4).fill({}),
    clouds: Array(10).fill({}),
    wave: {},
    ball: {},
    rng: null,
  };
  const game = { round() {} };
  assert.equal(!!valid(value, game), false);
  assert.equal(!!valid(value, game, { allowUnseeded: true }), true);
});

test('a host change cannot suppress new chat behind an old host sequence', () => {
  const RoomChat = load('chat.js', 'RoomChat');
  const shown = [];
  const room = {
    id: 'r',
    closed: false,
    isHost: false,
    data: { hostId: 'old' },
  };
  const chat = new RoomChat(room, (p) => shown.push(p));
  const packet = {
    type: 'chat-message',
    roomId: 'r',
    seq: 100,
    sender: 'player',
    name: 'Player',
    slots: [],
    text: 'Hello',
    position: { top: 25, offset: 60, side: 'unassigned' },
  };
  chat.receive('old', packet);
  room.data.hostId = 'new';
  chat.receive('new', { ...packet, seq: 1 });
  chat.receive('new', { ...packet, seq: 1 });
  chat.receive('old', { ...packet, seq: 101 });
  assert.equal(shown.length, 2);
});

test('a lost connection during migration fails recovery instead of silently changing its membership barrier', () => {
  const source = fs
    .readFileSync(
      path.join(__dirname, '../src/resources/js/online_2v2/room.js'),
      'utf8'
    )
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
    .replace(/export /g, '');
  const OnlineRoom = Function(source + ';return OnlineRoom;')();
  let failures = 0;
  const room = Object.assign(Object.create(OnlineRoom.prototype), {
    closed: false,
    migrating: true,
    peers: new Map([['guest', { notifiedClosed: false }]]),
    migration: {
      failed() {
        failures++;
      },
    },
    hostTransfer: {
      peerClosed() {
        throw Error('Must not remove the recovery barrier');
      },
    },
  });
  room.peerClosed('guest');
  assert.equal(failures, 1);
});

test('recovery serialization runs every fifth frame without sampling physics between checkpoints', async () => {
  const { room, migration } = fixture();
  room.connected = () => true;
  let frame = 0,
    captures = 0;
  room.callbacks.migrationFrame = () => frame;
  room.callbacks.migrationCapture = () => {
    captures++;
    return { epoch: 'match', frame, visual: { phase: 'playing' } };
  };
  migration.sendDocument = async (target, kind, payload) => {
    migration.acked = payload.serial;
  };
  for (frame = 1; frame <= 5; frame++) {
    await migration.checkpoint();
  }
  assert.equal(captures, 1);
  migration.close();
});
