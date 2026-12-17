import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSnapshots } from '../src/diff.js';

const u = (id, username) => ({ id: String(id), username, fullName: '' });

test('username rename with same pk is NOT an unfollower/new follower, but is reported as renamed', () => {
  const prev = [u(1, 'alice'), u(2, 'bob')];
  const curr = [u(1, 'alice'), u(2, 'bobby')]; // bob renamed, same pk 2
  const d = diffSnapshots(prev, [], curr, []);
  assert.deepEqual(d.unfollowers, []);
  assert.deepEqual(d.newFollowers, []);
  assert.deepEqual(d.renamedFollowers, [
    { id: '2', oldUsername: 'bob', newUsername: 'bobby', fullName: '' },
  ]);
});

test('true unfollower by pk is detected', () => {
  const prev = [u(1, 'alice'), u(2, 'bob')];
  const curr = [u(1, 'alice')];
  const d = diffSnapshots(prev, [], curr, []);
  assert.deepEqual(d.unfollowers.map((x) => x.username), ['bob']);
});

test('username fallback when id is not a stable pk (imported lists)', () => {
  const prev = [u('alice', 'alice'), u('bob', 'bob')];
  const curr = [u('alice', 'alice'), u('carol', 'carol')];
  const d = diffSnapshots(prev, [], curr, []);
  assert.deepEqual(d.unfollowers.map((x) => x.username), ['bob']);
  assert.deepEqual(d.newFollowers.map((x) => x.username), ['carol']);
});

test('cross-source match: imported prev (name ids) vs session curr (pk ids)', () => {
  const prev = [u('alice', 'alice'), u('bob', 'bob')];
  const curr = [u(111, 'alice'), u(222, 'bob')];
  const d = diffSnapshots(prev, [], curr, []);
  assert.deepEqual(d.unfollowers, []);
  assert.deepEqual(d.newFollowers, []);
});
