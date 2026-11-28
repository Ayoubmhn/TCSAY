// Test de bout en bout : qui voit un match (tout le club / les concernés), lien de suivi sans compte, joueurs extérieurs
// (pas de doublon, fusion, rattachement au club), lien public d'un tournoi, historique d'un joueur.
// Base de DÉMONSTRATION uniquement (voir paiement.e2e.mjs).
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { anon, as, ok, refused, uid } from './helpers.mjs';

const fmt = { setsToWin: 2, games: 4, tiebreak: true, superTB: false, noAd: false };
const today = () => new Date().toISOString().slice(0, 10);

describe('Matchs : visibilité, lien de suivi, joueurs extérieurs, lien public, historique', () => {
  let admin, dt, parent, parent2, coach, kid, ext, mid;
  const club = `Club ${uid()}`;

  before(async () => {
    admin = await as('admin');
    dt = await as('dt');
    parent = await as('parent');
    parent2 = await as('parent2');
    coach = await as('coach');
    kid = ok(await parent('GET', '/auth/me')).players.find((p) => !p.self);
  });

  test('match créé par une famille : réservé aux concernés par défaut', async () => {
    const m = ok(await parent('POST', '/matches', { kind: 'FRIENDLY', date: today(), playerAId: kid.id, playerBName: `Sara ${club} (${club})`, ...fmt }));
    mid = m.id;
    const d = ok(await parent('GET', `/matches/${mid}`));
    assert.equal(d.visibility, 'CONCERNED');
    assert.equal(d.playerB.name, `Sara ${club} (${club})`);
    // Une autre famille ne le voit pas (ni dans la liste, ni en détail).
    refused(await parent2('GET', `/matches/${mid}`), 403);
    assert.ok(!ok(await parent2('GET', '/matches')).some((x) => x.id === mid));
    // La direction le voit.
    ok(await admin('GET', `/matches/${mid}`));
  });

  test('passer le match à « Tout le club » : visible des autres familles ; seul celui qui saisit le règle', async () => {
    refused(await parent2('POST', `/matches/${mid}/visibility`, { visibility: 'CLUB' }), 403);
    refused(await parent('POST', `/matches/${mid}/visibility`, { visibility: 'TOUS' }), 400);
    ok(await parent('POST', `/matches/${mid}/visibility`, { visibility: 'CLUB' }));
    ok(await parent2('GET', `/matches/${mid}`));
    assert.ok(ok(await parent2('GET', '/matches')).some((x) => x.id === mid));
  });

  test('lien de suivi : lisible sans compte, coupé → plus de lecture ; jeton invalide refusé', async () => {
    refused(await parent2('POST', `/matches/${mid}/share`), 403);
    const { token } = ok(await parent('POST', `/matches/${mid}/share`));
    const pub = ok(await anon('GET', `/public/matches/${token}`));
    assert.equal(pub.playerB.club, club);
    assert.equal(pub.playerA.club, 'TCSAY');
    assert.equal(pub.stats, undefined, 'aucune statistique sur la page publique');
    ok(await parent('DELETE', `/matches/${mid}/share`));
    refused(await anon('GET', `/public/matches/${token}`), 404);
    refused(await anon('GET', '/public/matches/pas-un-jeton'), 404);
  });

  test('adversaire extérieur : fiche créée une fois, retrouvée au match suivant (pas de doublon)', async () => {
    const found = ok(await parent('GET', `/external-players?q=${encodeURIComponent(club)}`));
    assert.equal(found.length, 1);
    ext = found[0];
    assert.equal(ext.club, club);
    const m2 = ok(await parent('POST', '/matches', { kind: 'FRIENDLY', date: today(), playerAId: kid.id, playerBExternalId: ext.id, ...fmt }));
    assert.equal(ok(await parent('GET', `/matches/${m2.id}`)).playerB.name, `Sara ${club} (${club})`);
    const again = ok(await parent('GET', `/external-players?q=${encodeURIComponent(club)}`));
    assert.equal(again.length, 1);
    assert.equal(again[0].matches, 2);
  });

  test('joueurs extérieurs : correction, fusion et archivage par la direction seulement', async () => {
    refused(await parent('PATCH', `/external-players/${ext.id}`, { name: 'X' }), 403);
    refused(await coach('POST', `/external-players/${ext.id}/merge`, { intoId: ext.id }), 403);
    // Doublon « Sarah » du même club, puis fusion dans la fiche d'origine.
    const dup = ok(await parent('POST', '/external-players', { name: `Sarah ${club}`, club }));
    const pairs = ok(await admin('GET', '/external-players/duplicates', undefined, { 'X-Espace': 'admin' }));
    assert.ok(pairs.some((p) => [p.a.id, p.b.id].includes(dup.id)), 'doublon signalé');
    ok(await admin('POST', `/external-players/${dup.id}/merge`, { intoId: ext.id }));
    assert.ok(!ok(await parent('GET', `/external-players?q=${encodeURIComponent(club)}`)).some((x) => x.id === dup.id));
    // R13 : version périmée refusée.
    refused(await admin('PATCH', `/external-players/${ext.id}`, { name: `Sara ${club}`, club, version: ext.version + 5 }), 409);
    ok(await admin('PATCH', `/external-players/${ext.id}`, { name: `Sara ${club}`, club, birthYear: 2014, version: ext.version }));
    const other = ok(await parent('POST', '/external-players', { name: `Archive ${club}` }));
    ok(await admin('DELETE', `/external-players/${other.id}`));
    refused(await admin('DELETE', `/external-players/${other.id}`), 404);
  });

  test('rattacher un joueur extérieur au club : ses matchs passent sur la fiche du joueur', async () => {
    const someone = ok(await admin('GET', '/matches/players')).find((p) => p.id !== kid.id);
    // Un joueur qui a joué contre lui ne peut pas être la même personne.
    refused(await admin('POST', `/external-players/${ext.id}/attach`, { playerId: kid.id }, { 'X-Espace': 'admin' }), 400);
    const before = ok(await admin('GET', `/matches/player/history?playerId=${someone.id}`, undefined, { 'X-Espace': 'admin' }));
    // Matchs terminés seulement dans l'historique : on termine un des deux matchs par abandon.
    ok(await parent('POST', `/matches/${mid}/abandon`, { reason: 'Test E2E' }));
    ok(await admin('POST', `/external-players/${ext.id}/attach`, { playerId: someone.id }, { 'X-Espace': 'admin' }));
    const after = ok(await admin('GET', `/matches/player/history?playerId=${someone.id}`, undefined, { 'X-Espace': 'admin' }));
    assert.equal(after.matches.length, before.matches.length + 1);
    assert.ok(!ok(await parent('GET', `/external-players?q=${encodeURIComponent(club)}`)).some((x) => x.id === ext.id), 'fiche archivée');
  });

  test('historique : la famille voit son enfant, pas celui d’une autre famille ; le coach seulement ses groupes', async () => {
    const h = ok(await parent('GET', `/matches/player/history?playerId=${kid.id}`));
    assert.ok(h.matches.length >= 1);
    assert.ok(['PUBLIC', 'CLUB', 'CONCERNED'].includes(h.matches[0].visibility));
    refused(await parent2('GET', `/matches/player/history?playerId=${kid.id}`), 403);
    refused(await coach('GET', '/matches/player/history'), 400);
  });

  test('lien public d’un tournoi : direction seulement, noms abrégés, coupé → introuvable', async () => {
    const courts = ok(await admin('GET', '/courts')).filter((c) => c.active && !c.maintenance && !c.physicalOnly).map((c) => c.id);
    const day = new Date(Date.now() + (60 + Math.floor(Math.random() * 600)) * 86_400_000).toISOString().slice(0, 10);
    const t = ok(
      await dt('POST', '/tournaments', {
        name: `Public ${uid()}`,
        kind: 'INTERNAL',
        startDate: day,
        endDate: day,
        eligibility: { mode: 'open' },
        format: 'KNOCKOUT',
        maxPlayers: 4,
        familyRequest: false,
        ...fmt,
        games: 6,
        courtIds: courts.slice(0, 2),
        dayStart: '08:00',
        dayEnd: '13:00',
        matchMinutes: 60,
        restMinutes: 0,
      }),
    );
    ok(await dt('POST', `/tournaments/${t.id}/entries`, { playerId: kid.id }));
    ok(await dt('POST', `/tournaments/${t.id}/entries`, { name: `Karim Test (${club})` }));
    refused(await dt('POST', `/tournaments/${t.id}/entries`, { name: `Karim Test (${club})` }), 400);
    ok(await dt('POST', `/tournaments/${t.id}/draw`));
    refused(await parent('POST', `/tournaments/${t.id}/public-link`, { enabled: true }), 403);
    const { slug } = ok(await dt('POST', `/tournaments/${t.id}/public-link`, { enabled: true }));
    assert.match(slug, /^public-/);
    // Tableau pas encore publié : la page publique ne montre aucun match.
    assert.equal(ok(await anon('GET', `/public/tournaments/${slug}`)).matches.length, 0);
    ok(await dt('POST', `/tournaments/${t.id}/publish`, { published: true }));
    const pub = ok(await anon('GET', `/public/tournaments/${slug}`));
    const names = pub.matches.flatMap((m) => [m.playerA, m.playerB]);
    assert.ok(names.some((n) => n.name === `${kid.firstName} ${kid.lastName[0]}.` && n.club === 'TCSAY'), 'joueur du club : prénom et initiale');
    assert.ok(names.some((n) => n.name === 'Karim T.' && n.club === club), 'joueur extérieur : prénom, initiale et club');
    ok(await dt('POST', `/tournaments/${t.id}/public-link`, { enabled: false }));
    refused(await anon('GET', `/public/tournaments/${slug}`), 404);
    ok(await dt('POST', `/tournaments/${t.id}/cancel`, { reason: 'Test E2E' }));
  });
});
