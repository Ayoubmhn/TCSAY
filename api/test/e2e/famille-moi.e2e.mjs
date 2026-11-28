import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { as, ok, refused } from './helpers.mjs';

const CODE = '482917';
const H = { 'x-code-autorisations': CODE };

/** Parent qui joue aussi au club : ses séances (« Moi ») avec celles de ses enfants, dans l'espace parent. */
describe('Famille : parent qui est aussi joueur', () => {
  test('rôle joueur ajouté : « Moi » dans la liste des joueurs du parent et accès à ses séances ; retiré : plus d’accès', async () => {
    const admin = await as('admin');
    ok(await admin('POST', '/permissions/code', { password: 'admin1234', code: CODE }));
    const [u] = ok(await admin('GET', '/permissions/users?q=omar.trabelsi%40exemple.tn', undefined, H));
    const before = u.roles;
    const withPlayer = before.includes('PLAYER') ? before : [...before, 'PLAYER'];
    const body = { version: u.version, roles: withPlayer };
    let r = await admin('PUT', `/permissions/users/${u.id}`, body, H);
    if (r.status === 400) r = await admin('PUT', `/permissions/users/${u.id}`, { ...body, player: { gender: 'M', birthDate: '1985-03-12' } }, H);
    const saved = ok(r);
    try {
      const parent = await as('parent2');
      const me = ok(await parent('GET', '/auth/me'));
      const self = me.players.find((p) => p.self);
      assert.ok(self, 'le parent joueur se voit dans la liste (« Moi »)');
      const s = ok(await parent('GET', `/sessions/player?playerId=${self.id}`));
      assert.ok(Array.isArray(s.sessions));
      // Retrait du rôle joueur : la fiche reste, mais le parent ne la voit plus dans son espace.
      ok(await admin('PUT', `/permissions/users/${u.id}`, { version: saved.version, roles: before.filter((x) => x !== 'PLAYER').length ? before.filter((x) => x !== 'PLAYER') : ['PARENT'] }, H));
      const again = await as('parent2');
      const me2 = ok(await again('GET', '/auth/me'));
      assert.ok(!me2.players.some((p) => p.self));
      refused(await again('GET', `/sessions/player?playerId=${self.id}`), 403);
    } finally {
      const [now] = ok(await admin('GET', '/permissions/users?q=omar.trabelsi%40exemple.tn', undefined, H));
      if (now.roles.join() !== before.join()) ok(await admin('PUT', `/permissions/users/${u.id}`, { version: now.version, roles: before }, H));
    }
  });
});
