/* Development-only signaling double. No Firebase requests or hosted service are used. */
class BrowserTestStore {
  constructor() {
    this.uid = 'test' + crypto.randomUUID().replace(/-/g, '');
    if (!window.__PIKA_TEST_MIGRATION__) this.watchOwner = undefined;
  }
  async token() {
    return this.uid;
  }
  async identity() {
    return this.uid;
  }
  async request(action, value) {
    const result = await fetch('/__test_signaling', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...value }),
    });
    const data = await result.json();
    if (!result.ok) throw new Error(data.error);
    return data;
  }
  publish(id, data) {
    return this.request('publish', { id, data });
  }
  watchOwner(id, receive, error) {
    let last;
    return this.poll(
      'get',
      { id },
      (entry) => {
        const signature = JSON.stringify(entry);
        if (signature !== last) {
          last = signature;
          receive(entry);
        }
      },
      error
    );
  }
  configureBackup(id, members, backupId) {
    return this.request('configureBackup', {
      id,
      members,
      backupId,
      actor: this.uid,
    });
  }
  claimHost(id, expected) {
    return this.request('claimHost', { id, expected, actor: this.uid });
  }
  transferHost(id, targetId) {
    return this.request('transferHost', { id, targetId, actor: this.uid });
  }
  unpublish(id) {
    return this.request('unpublish', { id });
  }
  requestJoin(id, guestId, hostId) {
    return this.request('requestJoin', { id, guestId, hostId });
  }
  watchRequests(id, receive, error) {
    const seen = new Set();
    return this.poll(
      'requests',
      { id, hostId: this.uid },
      (values) => {
        for (const [guestId, data] of values)
          if (!seen.has(guestId)) {
            seen.add(guestId);
            receive(guestId, data);
          }
        for (const guestId of seen)
          if (!values.some(([uid]) => uid === guestId)) seen.delete(guestId);
      },
      error
    );
  }
  clearSignal(id, peerId) {
    return this.request('clearSignal', { id, peerId });
  }
  create(id, hostId, name, layout, slots, settings) {
    return this.request('create', {
      id,
      hostId,
      name,
      layout,
      slots,
      settings,
    });
  }
  claim(id, clientId, name, slots) {
    return this.request('claim', { id, clientId, name, slots });
  }
  selectSlots(id, clientId, slots) {
    return this.request('selectSlots', { id, clientId, slots });
  }
  randomizeSlots(id, hostId) {
    return this.request('randomizeSlots', { id, hostId });
  }
  rename(id, clientId, names) {
    return this.request('rename', { id, clientId, names });
  }
  rebuildNetwork(id, hostId, settings) {
    return this.request('rebuildNetwork', { id, hostId, settings });
  }
  networkReady(id, clientId, revision, value) {
    return this.request('networkReady', { id, clientId, revision, value });
  }
  beginMatch(id, hostId, settings) {
    return this.request('beginMatch', { id, hostId, settings });
  }
  peek(id) {
    return this.request('get', { id });
  }
  update(id, value) {
    return this.request('update', { id, value });
  }
  remove(id, clientId) {
    return this.request('remove', { id, clientId });
  }
  connected(id, clientId) {
    return this.update(id, { ['members.' + clientId + '.connected']: true });
  }
  poll(action, value, receive, error, candidates = false) {
    let active = true,
      previous = '',
      seen = 0;
    const tick = async () => {
      try {
        const data = await this.request(action, value);
        if (!active) return;
        if (candidates) {
          for (const candidate of data.slice(seen)) receive(candidate);
          seen = data.length;
        } else {
          const key = JSON.stringify(data);
          if (key !== previous) {
            previous = key;
            receive(data);
          }
        }
      } catch (failure) {
        if (active) error(failure);
      }
      if (active) setTimeout(tick, 80);
    };
    tick();
    return () => {
      active = false;
    };
  }
  watch(id, receive, error) {
    return this.poll('get', { id }, receive, error);
  }
  watchSignal(id, peerId, receive, error) {
    return this.poll(
      'signal',
      { id, peerId },
      (value) => {
        if (value) receive(value);
      },
      error
    );
  }
  offer(id, peerId, offer, endpoints) {
    return this.request('offer', { id, peerId, offer, endpoints });
  }
  answer(id, peerId, answer) {
    return this.request('answer', { id, peerId, answer });
  }
  candidate(id, peerId, side, candidate) {
    return this.request('candidate', { id, peerId, side, candidate });
  }
  watchCandidates(id, peerId, side, receive, error) {
    return this.poll('candidates', { id, peerId, side }, receive, error, true);
  }
  close(id) {
    return this.request('close', { id });
  }
}
window.__PIKA_TEST_STORE__ = new BrowserTestStore();
