import { FirebaseIdentity } from './firebase_identity.js';
import {
  doc,
  collection,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  getDocFromServer,
  getDocs,
  writeBatch,
  query,
  where,
  runTransaction,
} from 'firebase/firestore';
import { ROOM_SCHEMA } from './protocol.js';

// Only rendezvous and temporary host/guest signaling use Firestore.
// Lobby state and guest-to-guest signaling travel over WebRTC only.
export class SignalingStore extends FirebaseIdentity {
  constructor() {
    super();
    this.cleanups = new Map();
  }
  room(id) {
    return doc(this.db, 'rendezvous', id);
  }
  connection(id, guestId) {
    return doc(this.db, 'rendezvous', id, 'requests', guestId);
  }
  async peek(id) {
    const snapshot = await getDocFromServer(this.room(id));
    return snapshot.exists() ? snapshot.data() : null;
  }
  publish(id, data) {
    return setDoc(this.room(id), {
      schema: ROOM_SCHEMA,
      hostId: data.hostId,
      layout: data.layout,
      status: 'lobby',
      ...(data.layout === 'four'
        ? { term: 0, backupId: '', members: [data.hostId] }
        : {}),
    });
  }
  watchOwner(id, receive, error) {
    return onSnapshot(
      this.room(id),
      (snapshot) => receive(snapshot.exists() ? snapshot.data() : null),
      error
    );
  }
  configureBackup(id, members, backupId) {
    return runTransaction(this.db, async (transaction) => {
      const ref = this.room(id),
        snapshot = await transaction.get(ref);
      if (
        !snapshot.exists() ||
        snapshot.data().hostId !== this.auth.currentUser.uid
      )
        throw new Error('The room owner changed. Rejoin the lobby.');
      const data = snapshot.data();
      if (
        data.backupId === backupId &&
        JSON.stringify(data.members) === JSON.stringify(members)
      )
        return;
      transaction.update(ref, { members, backupId });
    });
  }
  claimHost(id, expected) {
    return runTransaction(this.db, async (transaction) => {
      const ref = this.room(id),
        snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw new Error('The room has closed.');
      const data = snapshot.data();
      if (data.hostId !== expected.hostId || data.term !== expected.term)
        return data;
      if (data.backupId !== this.auth.currentUser.uid)
        throw new Error('Only the designated backup may recover this room.');
      const members = data.members.filter((uid) => uid !== data.hostId);
      const next = {
        ...data,
        hostId: data.backupId,
        term: data.term + 1,
        members,
        backupId: '',
      };
      transaction.set(ref, next);
      return next;
    });
  }
  transferHost(id, targetId) {
    const ref = this.room(id);
    return runTransaction(this.db, async (transaction) => {
      const entry = await transaction.get(ref);
      if (!entry.exists() || entry.data().hostId !== this.auth.currentUser.uid)
        throw new Error('The room owner changed. Rejoin the lobby.');
      const data = entry.data();
      transaction.update(ref, {
        hostId: targetId,
        ...(data.layout === 'four'
          ? { term: (data.term || 0) + 1, backupId: '' }
          : {}),
      });
    }).catch((error) => {
      if (error.code === 'permission-denied')
        throw new Error(
          'Deploy the updated Firestore rules before transferring host.'
        );
      throw error;
    });
  }
  unpublish(id) {
    return deleteDoc(this.room(id));
  }
  requestJoin(id, guestId, hostId) {
    return setDoc(this.connection(id, guestId), { guestId, hostId });
  }
  watchRequests(id, receive, error) {
    return onSnapshot(
      query(
        collection(this.room(id), 'requests'),
        where('hostId', '==', this.auth.currentUser.uid)
      ),
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            receive(change.doc.id, change.doc.data());
          }
        });
      },
      error
    );
  }
  // The guest creates the request first; only its authenticated host adds the offer.
  offer(id, guestId, offer, endpoints) {
    return setDoc(
      this.connection(id, guestId),
      {
        hostId: endpoints.offererId,
        guestId: endpoints.answererId,
        offer: { type: offer.type, sdp: offer.sdp },
      },
      { merge: true }
    );
  }
  watchSignal(roomId, peerId, receive, error) {
    return onSnapshot(
      this.connection(roomId, peerId),
      (snapshot) => {
        if (snapshot.exists()) receive(snapshot.data());
      },
      error
    );
  }
  answer(roomId, peerId, answer) {
    return updateDoc(this.connection(roomId, peerId), {
      answer: { type: answer.type, sdp: answer.sdp },
    });
  }
  candidate(roomId, peerId, side, candidate) {
    return addDoc(collection(this.connection(roomId, peerId), side), candidate);
  }
  watchCandidates(roomId, peerId, side, receive, error) {
    return onSnapshot(
      collection(this.connection(roomId, peerId), side),
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') receive(change.doc.data());
        });
      },
      error
    );
  }
  clearSignal(id, guestId) {
    const key = id + '/' + guestId;
    if (!this.cleanups.has(key)) {
      const task = this.deleteSignal(id, guestId).finally(() => {
        if (this.cleanups.get(key) === task) this.cleanups.delete(key);
      });
      this.cleanups.set(key, task);
    }
    return this.cleanups.get(key);
  }
  async deleteSignal(id, guestId) {
    const existing = await getDocFromServer(this.connection(id, guestId));
    if (!existing.exists()) return;
    const refs = [];
    for (const side of ['hostCandidates', 'guestCandidates']) {
      const snapshot = await getDocs(
        collection(this.connection(id, guestId), side)
      );
      snapshot.forEach((candidate) => refs.push(candidate.ref));
    }
    refs.push(this.connection(id, guestId));
    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(this.db);
      refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
  }
  async close(id) {
    await this.unpublish(id);
    const requests = await getDocs(
      query(
        collection(this.room(id), 'requests'),
        where('hostId', '==', this.auth.currentUser.uid)
      )
    );
    for (const request of requests.docs) await this.clearSignal(id, request.id);
  }
}
