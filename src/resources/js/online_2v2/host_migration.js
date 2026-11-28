const clone = (value) => JSON.parse(JSON.stringify(value));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LIMIT = 140 * 1024 * 1024;

// One designated backup. Recovery payloads use reliable WebRTC; only ownership
// and the small backup roster live in Firestore. No Firestore heartbeat.
export class HostMigration {
  constructor(room) {
    this.room = room;
    this.tail = Promise.resolve();
    this.serial = 0;
    this.buffers = new Map();
  }
  enabled() {
    return (
      this.room.data?.layout === 'four' && !!this.room.transport.watchOwner
    );
  }
  sync() {
    const r = this.room;
    if (!this.enabled() || r.closed) return;
    if (!this.unwatch) {
      this.failure = false;
      const roomId = r.id,
        token = Symbol('ownership watch');
      this.watchToken = token;
      this.unwatch = r.transport.watchOwner(
        r.id,
        (entry) => {
          if (r.closed || r.id !== roomId || this.watchToken !== token) return;
          const previous = this.owner;
          this.owner = entry;
          if (!entry || r.closed || this.leaving || (r.handoff && !r.migrating))
            return;
          if (
            entry.hostId !== r.data.hostId &&
            (!previous || entry.term > (previous.term || 0))
          )
            this.recover(entry).catch((error) => {
              if (r.id === roomId && this.watchToken === token)
                this.failed(error);
            });
        },
        (error) => r.fail(error)
      );
    }
    if (r.migrating || !r.isHost || r.handoff) return;
    const members = Object.keys(r.data.members).sort();
    const backupId = members.find((id) => id !== r.selfId) || '';
    const signature = JSON.stringify([members, backupId]);
    if (signature !== this.roster) {
      this.roster = signature;
      const roomId = r.id;
      this.tail = this.tail
        .catch(() => {})
        .then(() => {
          if (
            !r.closed &&
            r.id === roomId &&
            r.isHost &&
            !r.migrating &&
            this.roster === signature
          )
            return r.transport.configureBackup(roomId, members, backupId);
        })
        .catch((error) => {
          this.roster = null;
          r.fail(error);
        });
    }
    const metadata = JSON.stringify({
      ...r.data,
      members: Object.fromEntries(
        Object.entries(r.data.members).map(([id, member]) => [
          id,
          { ...member, connected: false },
        ])
      ),
    });
    if (metadata !== this.metadata) {
      this.metadata = metadata;
      queueMicrotask(() => this.checkpoint(true));
    }
  }
  async sendDocument(id, kind, value) {
    const r = this.room,
      peer = r.peers.get(id);
    const text = JSON.stringify(value),
      token = crypto.randomUUID();
    if (text.length > LIMIT) throw new Error('Recovery data is too large.');
    const count = Math.ceil(text.length / 12000);
    for (let index = 0; index < count; index++) {
      const deadline = Date.now() + 15000;
      while (peer?.channel?.bufferedAmount > 262144) {
        if (Date.now() > deadline || r.closed || r.peers.get(id) !== peer)
          throw new Error('Recovery transfer timed out.');
        await wait(10);
      }
      if (
        r.closed ||
        r.peers.get(id) !== peer ||
        !r.send(id, {
          type: 'migration-chunk',
          kind,
          token,
          index,
          count,
          text: text.slice(index * 12000, (index + 1) * 12000),
        })
      )
        throw new Error('The host connection is unavailable.');
    }
  }
  checkpoint(force = false) {
    const r = this.room;
    if (!this.enabled() || r.closed || !r.isHost || r.migrating || this.sending)
      return this.sending;
    const target = Object.keys(r.data.members)
      .sort()
      .find((id) => id !== r.selfId);
    if (!target || !r.connected(target)) return;
    // Avoid serializing the full game on the four frames between checkpoints.
    if (!force && (r.callbacks.migrationFrame?.() ?? 1) % 5 !== 0) return;
    const state = r.callbacks.migrationCapture?.();
    if (!force && (!state || state.frame % 5 !== 0)) return;
    const stamp = JSON.stringify([
      state?.epoch,
      state?.frame,
      state?.visual?.phase,
      target,
      r.data.stateVersion,
    ]);
    if (!force && stamp === this.stamp) return;
    this.stamp = stamp;
    const pack = r.replay?.pack;
    const reset =
      this.replayTarget !== target ||
      this.replayCreated !== pack?.createdAt ||
      !this.replayCursor;
    const from = reset ? 0 : this.replayCursor;
    const payload = {
      serial: ++this.serial,
      room: clone(r.data),
      state,
      replay: pack
        ? {
            from,
            header: { ...pack, events: [] },
            events: clone(pack.events.slice(from)),
          }
        : null,
    };
    const cursor = pack?.events.length || 0;
    this.backupTarget = target;
    this.sending = this.sendDocument(target, 'backup', payload)
      .then(async () => {
        const deadline = Date.now() + 10000;
        while (
          this.acked !== payload.serial &&
          Date.now() < deadline &&
          !r.closed &&
          r.connected(target)
        )
          await wait(10);
        if (this.acked !== payload.serial)
          throw new Error('Recovery transfer timed out.');
        this.replayTarget = target;
        this.replayCreated = pack?.createdAt;
        this.replayCursor = cursor;
        return payload.serial;
      })
      .catch((error) => {
        this.replayCursor = 0;
        if (this.leaving) throw error;
      })
      .finally(() => {
        this.sending = null;
      });
    return this.sending;
  }
  hold() {
    const r = this.room;
    if (r.migrating) return;
    r.migrating = true;
    r.handoff = { stage: 'recovering', migration: true };
    r.callbacks.migrationHold?.();
    r.emit('change', r.data);
    this.timeout = setTimeout(
      () => this.failed(new Error('Host migration failed. Rejoin the room.')),
      45000
    );
  }
  lost() {
    const r = this.room;
    if (!this.enabled() || r.closed || this.leaving) return false;
    if (r.migrating) return true;
    this.hold();
    const roomId = r.id,
      token = this.watchToken;
    (async () => {
      const expected = this.owner || (await r.transport.peek(roomId));
      if (r.closed || r.id !== roomId || this.watchToken !== token) return;
      if (expected?.hostId !== r.data.hostId) return this.recover(expected);
      if (expected?.backupId === r.selfId) {
        if (r.data.status === 'playing' && !this.backup?.state)
          throw new Error('No recovery checkpoint is available.');
        const entry = await r.transport.claimHost(roomId, expected);
        if (!r.closed && r.id === roomId && this.watchToken === token)
          await this.recover(entry);
      }
    })().catch((error) => {
      if (r.id === roomId && this.watchToken === token) this.failed(error);
    });
    return true;
  }
  async leave() {
    if (this.leaveTask) return this.leaveTask;
    this.leaveTask = this.performLeave().finally(() => {
      this.leaveTask = null;
    });
    return this.leaveTask;
  }
  async performLeave() {
    const r = this.room;
    if (!this.enabled() || !r.isHost || Object.keys(r.data.members).length < 2)
      return false;
    if (r.migrating) throw new Error('Wait for host migration to finish.');
    await this.tail;
    if (this.sending) await this.sending;
    const target = Object.keys(r.data.members)
      .sort()
      .find((id) => id !== r.selfId);
    if (!r.connected(target))
      throw new Error('Wait for the backup host to connect.');
    if (!target) throw new Error('Wait for a connected player before leaving.');
    // Deliver an acknowledged final checkpoint before changing ownership.
    const sent = this.checkpoint(true);
    const serial = await sent;
    const deadline = Date.now() + 15000;
    while (this.acked !== serial && Date.now() < deadline) await wait(20);
    if (this.acked !== serial) throw new Error('Recovery transfer timed out.');
    this.leaving = true;
    try {
      await r.transport.transferHost(r.id, target);
      r.shutdown();
      return true;
    } catch (error) {
      this.leaving = false;
      throw error;
    }
  }
  async recover(entry) {
    const r = this.room;
    if (!entry || r.closed || entry.hostId === r.data.hostId || this.recovering)
      return;
    const roomId = r.id,
      token = this.watchToken;
    this.recovering = true;
    this.owner = entry;
    this.hold();
    if (
      entry.hostId === r.selfId &&
      this.backup?.state &&
      r.callbacks.migrationEpoch?.() &&
      this.backup.state.epoch !== r.callbacks.migrationEpoch()
    )
      throw new Error('No current recovery checkpoint is available.');
    const oldHost = r.data.hostId;
    const host = entry.hostId === r.selfId;
    let data = clone(r.data);
    if (host && this.backup?.room) data = clone(this.backup.room);
    const allowed = new Set(entry.members || Object.keys(data.members));
    delete data.members[oldHost];
    for (const id of Object.keys(data.members))
      if (!allowed.has(id)) delete data.members[id];
    if (!data.members[r.selfId])
      throw new Error('The room owner changed. Rejoin the lobby.');
    const expectedMembers = [...allowed].filter((id) => id !== oldHost).sort();
    if (
      JSON.stringify(Object.keys(data.members).sort()) !==
      JSON.stringify(expectedMembers)
    )
      throw new Error('Recovery membership is incomplete.');
    data.hostId = entry.hostId;
    data.networkRevision =
      Math.max(data.networkRevision, r.data.networkRevision) + 1;
    data.stateVersion =
      Math.max(data.stateVersion || 0, r.data.stateVersion || 0) + 1;
    data.seats = data.seats.map((id) => (data.members[id] ? id : ''));
    if (
      Object.keys(data.members).length < 2 ||
      !Object.values(data.members).some((member) => member.slots.length)
    )
      data.status = 'lobby';
    for (const [id, member] of Object.entries(data.members))
      member.connected = id === entry.hostId;
    if (host && data.status === 'playing' && !this.backup?.state)
      throw new Error('No recovery checkpoint is available.');
    this.resume = host
      ? {
          state: data.status === 'playing' ? this.backup.state : null,
          epoch: crypto.randomUUID(),
        }
      : null;
    if (host && this.backup?.replay && r.replay) {
      r.replay.pendingTakeover = clone(this.backup.replay);
      r.replay.commitTakeover(true);
    }
    clearInterval(r.reportTimer);
    r.unsubscribe?.();
    r.unsubscribe = null;
    r.store.shutdown();
    r.peers.forEach((peer, id) => r.dropPeer(id));
    r.readyReports.clear();
    r.readyWrites.clear();
    r.readyTasks.clear();
    r.relay.clear();
    r.departed.clear();
    r.diagnostics?.clear();
    r.rebuildingTarget = null;
    r.networkFault = false;
    r.isHost = host;
    r.data = data;
    r.handoff = { stage: 'reconnecting', migration: true };
    if (!host) {
      await r.transport.clearSignal(roomId, r.selfId).catch(() => {});
      if (r.closed || r.id !== roomId || this.watchToken !== token) return;
      await r.transport.requestJoin(roomId, r.selfId, data.hostId);
    }
    if (r.closed || r.id !== roomId || this.watchToken !== token) return;
    r.acceptData(data);
    if (host) r.subscribe();
    else r.startReports();
    r.reportReady();
    this.maybeReady();
  }
  maybeReady() {
    const r = this.room;
    if (
      !r.migrating ||
      !r.isHost ||
      !this.resume ||
      this.resuming ||
      !r.ready() ||
      !Object.values(r.data.members).every((m) => m.connected)
    )
      return;
    this.resuming = true;
    const state = this.resume.state;
    const epoch = this.resume.epoch;
    this.waiting = new Set(
      Object.keys(r.data.members).filter((id) => id !== r.selfId)
    );
    try {
      r.callbacks.migrationRestore?.(state, epoch);
    } catch (error) {
      this.failed(error);
      return;
    }
    Promise.all(
      [...this.waiting].map((id) =>
        this.sendDocument(id, 'resume', { data: r.data, state, epoch })
      )
    )
      .then(() => this.finishIfReady())
      .catch((error) => {
        if (r.migrating && this.resume?.epoch === epoch) this.failed(error);
      });
  }
  finishIfReady() {
    const r = this.room;
    if (!this.waiting || this.waiting.size) return;
    r.broadcast({ type: 'migration-go', term: this.owner?.term });
    this.done();
  }
  done() {
    const r = this.room;
    clearTimeout(this.timeout);
    r.migrating = false;
    r.handoff = null;
    this.recovering = this.resuming = false;
    this.resume = this.waiting = null;
    this.roster = this.metadata = this.stamp = null;
    this.replayCursor = 0;
    r.callbacks.migrationDone?.();
    r.emit('hostTransferred');
    this.sync();
  }
  receive(id, packet) {
    if (!packet?.type?.startsWith('migration-')) return false;
    const r = this.room;
    if (!this.enabled() || !r.data.members[id]) return true;
    if (
      packet.type === 'migration-ack' &&
      r.isHost &&
      id === this.backupTarget &&
      Number.isSafeInteger(packet.serial) &&
      packet.serial <= this.serial
    ) {
      this.acked = packet.serial;
      return true;
    }
    if (
      packet.type === 'migration-ready' &&
      r.isHost &&
      r.migrating &&
      packet.epoch === this.resume?.epoch
    ) {
      this.waiting?.delete(id);
      this.finishIfReady();
      return true;
    }
    if (
      packet.type === 'migration-go' &&
      !r.isHost &&
      id === r.data.hostId &&
      r.migrating &&
      packet.term === this.owner?.term
    ) {
      this.done();
      return true;
    }
    if (
      packet.type !== 'migration-chunk' ||
      id !== r.data.hostId ||
      !['backup', 'resume'].includes(packet.kind)
    )
      return true;
    if (
      typeof packet.token !== 'string' ||
      packet.token.length > 64 ||
      !Number.isSafeInteger(packet.count) ||
      packet.count < 1 ||
      packet.count > Math.ceil(LIMIT / 12000) ||
      !Number.isSafeInteger(packet.index) ||
      packet.index < 0 ||
      packet.index >= packet.count ||
      typeof packet.text !== 'string' ||
      packet.text.length > 12000
    )
      return true;
    let buffer = this.buffers.get(packet.kind);
    if (!buffer || buffer.token !== packet.token) {
      if (packet.index !== 0) return true;
      buffer = { token: packet.token, count: packet.count, parts: [] };
      this.buffers.set(packet.kind, buffer);
    }
    if (buffer.count !== packet.count || buffer.parts.length !== packet.index)
      return true;
    buffer.parts.push(packet.text);
    if (buffer.parts.length !== buffer.count) return true;
    this.buffers.delete(packet.kind);
    try {
      const value = JSON.parse(buffer.parts.join(''));
      if (packet.kind === 'backup') {
        if (
          r.isHost ||
          value.room?.hostId !== id ||
          value.room?.schema !== r.data.schema ||
          !Number.isSafeInteger(value.serial)
        )
          return true;
        if (value.state && !r.callbacks.migrationValid?.(value.state))
          return true;
        if (this.backup?.source === id && this.backup.serial >= value.serial) {
          r.send(id, { type: 'migration-ack', serial: value.serial });
          return true;
        }
        let replay = this.backup?.replay || null;
        if (value.replay) {
          const delta = value.replay;
          if (!Array.isArray(delta.events) || !Number.isSafeInteger(delta.from))
            return true;
          if (delta.from === 0)
            replay = { ...delta.header, events: delta.events };
          else if (
            replay &&
            replay.createdAt === delta.header?.createdAt &&
            replay.events.length === delta.from
          )
            replay.events.push(...delta.events);
          else return true;
        }
        this.backup = {
          source: id,
          serial: value.serial,
          room: value.room,
          state: value.state,
          replay,
        };
        r.send(id, { type: 'migration-ack', serial: value.serial });
      } else if (
        r.migrating &&
        !r.isHost &&
        value.data?.hostId === id &&
        typeof value.epoch === 'string'
      ) {
        if (value.state && !r.callbacks.migrationValid?.(value.state))
          return true;
        r.acceptData(value.data);
        r.callbacks.migrationRestore?.(value.state, value.epoch);
        r.send(id, { type: 'migration-ready', epoch: value.epoch });
      }
    } catch (error) {
      this.failed(error);
    }
    return true;
  }
  failed(error) {
    const r = this.room;
    if (r.closed) return;
    this.failure = true;
    r.fail(
      new Error('Host migration failed. Rejoin the room.', { cause: error })
    );
    r.shutdown();
    r.emit('ended');
  }
  close() {
    clearTimeout(this.timeout);
    this.unwatch?.();
    this.unwatch = null;
    this.watchToken = null;
    this.buffers.clear();
    this.owner = this.backup = null;
    this.roster = this.metadata = null;
    this.recovering = this.resuming = this.leaving = false;
    this.room.migrating = false;
  }
}
