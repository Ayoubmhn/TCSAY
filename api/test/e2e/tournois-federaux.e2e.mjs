// Test de bout en bout : tournois fédéraux (calendrier importé, vérification, publication, demande d'une famille, avis de
// l'entraîneur, décision, inscription, convocation, résultat, changement de dates relevé, annulation).
// Base de DÉMONSTRATION uniquement (voir paiement.e2e.mjs). Page de calendrier fictive, intitulés uniques à chaque passage.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { as, ok, refused, uid } from './helpers.mjs';

const H = { 'X-Espace': 'admin' };
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const fr = (iso) => iso.split('-').reverse().join('-');

describe('Tournois fédéraux', () => {
  let admin, parent, parent2, coach, kid, tag, open, girls, entry;
  const page = (a, b) => `<table>
    <tr><th>Du</th><th>Au</th><th>Tournoi</th><th>Catégorie</th><th>Organisateur</th></tr>
    <tr><td>${fr(a)}</td><td>${fr(b)}</td><td>Open ${tag}</td><td>Benjamins / Benjamines</td><td>Tennis Club de Sousse</td></tr>
    <tr><td>${fr(day(40))}</td><td>${fr(day(41))}</td><td>Régional ${tag}</td><td>Minimes Filles</td><td>CT Monastir</td></tr>
    <tr><td>01-01-2020</td><td>02-01-2020</td><td>Ancien ${tag}</td><td>Cadets</td><td>TC Ancien</td></tr>
  </table>`;

  before(async () => {
    admin = await as('admin');
    parent = await as('parent');
    parent2 = await as('parent2');
    coach = await as('coach');
    kid = ok(await parent('GET', '/auth/me')).players.find((p) => p.firstName === 'Yassine');
    tag = uid();
  });

  test('importer le calendrier : direction seulement ; tournois passés ignorés ; pas de doublon', async () => {
    refused(await parent('POST', '/federal-tournaments/import/html', { html: page(day(30), day(31)) }), 403);
    refused(await coach('POST', '/federal-tournaments/import/html', { html: page(day(30), day(31)) }), 403);
    const r = ok(await admin('POST', '/federal-tournaments/import/html', { html: page(day(30), day(31)), url: 'http://www.ftt.tn/calendrierNational.php' }, H));
    assert.equal(r.created, 2, 'le tournoi de 2020 est laissé de côté');
    assert.equal(ok(await admin('POST', '/federal-tournaments/import/html', { html: page(day(30), day(31)) }, H)).created, 0);
    const list = ok(await admin('GET', '/federal-tournaments?status=TO_CHECK', undefined, H)).tournaments;
    open = list.find((t) => t.name === `Open ${tag}`);
    girls = list.find((t) => t.name === `Régional ${tag}`);
    assert.ok(open && girls);
    assert.equal(open.organizer, 'Tennis Club de Sousse');
    assert.ok(open.categories.some((c) => c.name.startsWith('Benjamins')) && open.categories.some((c) => c.name.startsWith('Benjamines')));
    assert.equal(girls.gender, 'F');
  });

  test('à vérifier : invisible des familles ; publier exige des catégories', async () => {
    assert.ok(!ok(await parent('GET', '/federal-tournaments')).tournaments.some((t) => t.id === open.id));
    refused(await parent('GET', `/federal-tournaments/${open.id}`), 404);
    const blank = ok(await admin('POST', '/federal-tournaments', { name: `Sans catégorie ${tag}`, startDate: day(50), endDate: day(50) }, H));
    refused(await admin('POST', `/federal-tournaments/${blank.id}/publish`, {}, H), 400);
    ok(await admin('POST', `/federal-tournaments/${blank.id}/ignore`, {}, H));
    refused(await admin('PATCH', `/federal-tournaments/${open.id}`, { name: open.name, startDate: day(31), endDate: day(30) }, H), 400);
    refused(await admin('PATCH', `/federal-tournaments/${open.id}`, { name: open.name, startDate: open.startDate, endDate: open.endDate, version: open.version + 3 }, H), 409);
    ok(await admin('PATCH', `/federal-tournaments/${open.id}`, { name: open.name, startDate: open.startDate, endDate: open.endDate, deadline: day(25), fee: 20, version: open.version }, H));
    const p = ok(await admin('POST', `/federal-tournaments/${open.id}/publish`, { notify: true }, H));
    assert.ok(p.notified >= 1, 'familles des joueurs concernés prévenues');
  });

  test('la famille voit son joueur concerné et demande ; doublon, joueur d’une autre famille et catégorie refusés', async () => {
    const d = ok(await parent('GET', `/federal-tournaments/${open.id}`));
    assert.ok(d.myPlayers.some((p) => p.id === kid.id), 'Yassine (Benjamins) est concerné');
    refused(await parent2('POST', `/federal-tournaments/${open.id}/request`, { playerId: kid.id }), 403);
    const r = ok(await parent('POST', `/federal-tournaments/${open.id}/request`, { playerId: kid.id }));
    entry = r.id;
    refused(await parent('POST', `/federal-tournaments/${open.id}/request`, { playerId: kid.id }), 400);
    // Tournoi des filles : Yassine n'est pas concerné.
    ok(await admin('POST', `/federal-tournaments/${girls.id}/publish`, { notify: false }, H));
    refused(await parent('POST', `/federal-tournaments/${girls.id}/request`, { playerId: kid.id }), 400);
  });

  test('avis : un entraîneur sans ce joueur est refusé ; la direction note l’avis ; refus sans motif refusé', async () => {
    const mine = ok(await coach('GET', `/federal-tournaments/${open.id}`));
    if (!mine.entries.some((e) => e.id === entry)) refused(await coach('POST', `/federal-tournaments/${open.id}/entries/${entry}/opinion`, { opinion: 'FAVORABLE' }), 403);
    ok(await admin('POST', `/federal-tournaments/${open.id}/entries/${entry}/opinion`, { opinion: 'FAVORABLE', comment: 'Prêt (test E2E)' }, H));
    refused(await admin('POST', `/federal-tournaments/${open.id}/entries/${entry}/decision`, { accept: false }, H), 400);
    refused(await parent('POST', `/federal-tournaments/${open.id}/entries/${entry}/decision`, { accept: true }), 403);
  });

  test('acceptée, inscrite, convoquée, résultat ; la famille ne retire plus après l’inscription', async () => {
    refused(await admin('PATCH', `/federal-tournaments/${open.id}/entries/${entry}`, { status: 'REGISTERED' }, H), 400);
    ok(await admin('POST', `/federal-tournaments/${open.id}/entries/${entry}/decision`, { accept: true }, H));
    ok(await admin('PATCH', `/federal-tournaments/${open.id}/entries/${entry}`, { status: 'REGISTERED', feePaid: true, convocation: 'Sam. 09:00 · Court 2' }, H));
    refused(await parent('DELETE', `/federal-tournaments/${open.id}/entries/${entry}`), 400);
    const fam = ok(await parent('GET', `/federal-tournaments/${open.id}`)).entries.find((e) => e.id === entry);
    assert.equal(fam.status, 'REGISTERED');
    assert.equal(fam.convocation, 'Sam. 09:00 · Court 2');
    assert.equal(fam.feePaid, true);
    ok(await admin('PATCH', `/federal-tournaments/${open.id}/entries/${entry}`, { result: 'Quart de finale', status: 'DONE' }, H));
    assert.equal(ok(await parent('GET', `/federal-tournaments/${open.id}`)).entries.find((e) => e.id === entry).status, 'DONE');
  });

  test('dates changées sur le calendrier : tournoi publié marqué « modifié », vu par la direction', async () => {
    const r = ok(await admin('POST', '/federal-tournaments/import/html', { html: page(day(32), day(33)) }, H));
    assert.equal(r.changed, 1);
    const t = ok(await admin('GET', `/federal-tournaments/${open.id}`, undefined, H));
    assert.ok(t.changedAt && /Dates/.test(t.changeNote));
    assert.equal(t.startDate, day(32));
    ok(await admin('POST', `/federal-tournaments/${open.id}/ack-change`, {}, H));
    assert.equal(ok(await admin('GET', `/federal-tournaments/${open.id}`, undefined, H)).changedAt, null);
  });

  test('ignorer est refusé avec des demandes en cours ; annulation avec motif', async () => {
    const other = ok(await admin('POST', '/federal-tournaments', { name: `Annulé ${tag}`, startDate: day(45), endDate: day(46), categoryIds: open.categories.map((c) => c.id), deadline: day(40) }, H));
    ok(await admin('POST', `/federal-tournaments/${other.id}/publish`, { notify: false }, H));
    ok(await parent('POST', `/federal-tournaments/${other.id}/request`, { playerId: kid.id }));
    refused(await admin('POST', `/federal-tournaments/${other.id}/ignore`, {}, H), 400);
    refused(await admin('POST', `/federal-tournaments/${other.id}/cancel`, {}, H), 400);
    ok(await admin('POST', `/federal-tournaments/${other.id}/cancel`, { reason: 'Test E2E' }, H));
    refused(await parent('GET', `/federal-tournaments/${other.id}`), 404);
  });

  test('date limite dépassée : demande refusée', async () => {
    const late = ok(await admin('POST', '/federal-tournaments', { name: `Tardif ${tag}`, startDate: day(5), endDate: day(6), categoryIds: open.categories.map((c) => c.id), deadline: day(-1) }, H));
    ok(await admin('POST', `/federal-tournaments/${late.id}/publish`, { notify: false }, H));
    refused(await parent('POST', `/federal-tournaments/${late.id}/request`, { playerId: kid.id }), 400);
    ok(await admin('POST', `/federal-tournaments/${late.id}/cancel`, { reason: 'Test E2E' }, H));
  });

  test('tableau de bord : compteurs des tournois fédéraux', async () => {
    const d = ok(await admin('GET', '/dashboard', undefined, H));
    for (const k of ['federalToCheck', 'federalChanged', 'federalRequests']) assert.equal(typeof d.todo[k], 'number');
  });

  describe('lecture automatique du site et publication automatique', () => {
    let site, port, initial;
    const tag2 = uid();
    const html = () => `<table><tr><td>${fr(day(60))}</td><td>${fr(day(61))}</td><td>Auto ${tag2}</td><td>Poussins</td><td>AS Marsa</td></tr>
      <tr><td>${fr(day(62))}</td><td>${fr(day(62))}</td><td>Inconnu ${tag2}</td><td>Tableau principal</td><td>CT Monastir</td></tr></table>`;

    before(async () => {
      site = createServer((req, res) => (req.url === '/calendrier' ? (res.setHeader('content-type', 'text/html'), res.end(html())) : ((res.statusCode = 404), res.end('non'))));
      await new Promise((r) => site.listen(0, r));
      port = site.address().port;
      initial = ok(await admin('GET', '/federal-tournaments/settings/auto', undefined, H));
    });

    after(async () => {
      const { lastRun: _l, ...cfg } = initial;
      await admin('POST', '/federal-tournaments/settings/auto', cfg, H);
      site.close();
    });

    test('réglages : direction seulement, adresse vérifiée', async () => {
      refused(await parent('GET', '/federal-tournaments/settings/auto'), 403);
      refused(await coach('POST', '/federal-tournaments/settings/auto', { read: true, url: 'http://x.tn/c', autoPublish: true, notify: true }), 403);
      refused(await admin('POST', '/federal-tournaments/settings/auto', { read: true, url: 'pas une adresse', autoPublish: true, notify: true }, H), 400);
    });

    test('« Lire maintenant » : catégories reconnues publiées tout de suite, les autres à vérifier', async () => {
      ok(await admin('POST', '/federal-tournaments/settings/auto', { read: true, url: `http://localhost:${port}/calendrier`, autoPublish: true, notify: false }, H));
      const r = ok(await admin('POST', '/federal-tournaments/import/now', {}, H));
      assert.equal(r.created, 2);
      assert.equal(r.published, 1, 'Poussins reconnus : publié ; « Tableau principal » : à vérifier');
      const pub = ok(await admin('GET', '/federal-tournaments?status=PUBLISHED', undefined, H)).tournaments.find((t) => t.name === `Auto ${tag2}`);
      const check = ok(await admin('GET', '/federal-tournaments?status=TO_CHECK', undefined, H)).tournaments.find((t) => t.name === `Inconnu ${tag2}`);
      assert.ok(pub && check);
      const last = ok(await admin('GET', '/federal-tournaments/settings/auto', undefined, H)).lastRun;
      assert.equal(last.ok, true);
      assert.equal(last.published, 1);
      assert.equal(ok(await admin('POST', '/federal-tournaments/import/now', {}, H)).created, 0, 'deuxième lecture : rien de nouveau');
    });

    test('site injoignable ou page sans tournoi : erreur claire, gardée dans la dernière lecture', async () => {
      ok(await admin('POST', '/federal-tournaments/settings/auto', { read: true, url: `http://localhost:${port}/absent`, autoPublish: true, notify: false }, H));
      refused(await admin('POST', '/federal-tournaments/import/now', {}, H), 400);
      const last = ok(await admin('GET', '/federal-tournaments/settings/auto', undefined, H)).lastRun;
      assert.equal(last.ok, false);
      assert.match(last.error, /404|injoignable/);
    });
  });
});
