// Observe membership identities, not transient WebRTC connection readiness.
export class MembershipLog {
  constructor() {
    this.reset();
  }
  reset() {
    this.roomId = null;
    this.members = new Map();
  }
  observe(room) {
    if (
      room.closed ||
      !room.data ||
      room.joinDetails ||
      !room.data.members[room.selfId]
    )
      return [];
    const fresh = this.roomId !== room.id;
    if (fresh) {
      this.reset();
      this.roomId = room.id;
    }
    const next = new Map(Object.entries(room.data.members));
    const events = [];
    for (const [id, member] of this.members)
      if (!next.has(id)) events.push({ action: 'left', member });
    for (const [id, member] of next)
      if (!this.members.has(id) && (!fresh || id === room.selfId))
        events.push({ action: 'joined', member });
    this.members = new Map(
      [...next].map(([id, member]) => [id, JSON.parse(JSON.stringify(member))])
    );
    return events;
  }
}
