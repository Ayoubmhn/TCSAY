// Contrôle du lecteur du calendrier fédéral (page HTML FICTIVE test/fixtures/calendrier-federal.html), sans serveur.
// À lancer après « npm run build » (lit dist/federal/calendar-parser.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { detectCategories, htmlText, parseCalendar } from '../dist/federal/calendar-parser.js';

const html = readFileSync(new URL('./fixtures/calendrier-federal.html', import.meta.url), 'utf8');
const list = parseCalendar(html, 'http://www.ftt.tn/calendrierNational.php');

test('lignes datées lues, en-têtes, script et ligne sans date ignorés', () => {
  assert.equal(list.length, 4);
  assert.ok(!list.some((t) => t.startDate === '2099-12-12' && t.name.includes('var')), 'le script n’est pas lu');
});

test('dates, intitulé, organisateur, lien rendu absolu', () => {
  const t = list.find((x) => x.name === 'Régional Nord Cap Bon');
  assert.equal(t.startDate, '2099-12-05');
  assert.equal(t.endDate, '2099-12-06');
  assert.equal(t.organizer, 'Avenir Sportif de la Marsa');
  assert.equal(t.url, 'http://www.ftt.tn/tableau.php?id=901');
  const s = list.find((x) => x.name === 'Régional Sahel');
  assert.equal(s.startDate, '2099-12-19', 'date avec barres obliques');
  assert.equal(s.organizer, 'CT Monastir');
});

test('catégories et genre reconnus', () => {
  const b = list.find((x) => x.name === 'Open jeunes de Sousse');
  assert.deepEqual(b.categories.map((c) => `${c.key}:${c.gender}`).sort(), ['BENJAMINS:F', 'BENJAMINS:M']);
  assert.equal(b.gender, null);
  assert.equal(list.find((x) => x.name === 'Régional Sahel').gender, 'F');
  assert.deepEqual(detectCategories('Juniors garçons').categories, [{ key: 'JUNIORS', gender: 'M' }]);
  assert.equal(detectCategories('Tournoi des vétérans').categories[0].key, 'VETERANS');
});

test('empreinte stable (même intitulé, même mois) et entités HTML décodées', () => {
  const again = parseCalendar(html, 'http://www.ftt.tn/calendrierNational.php');
  assert.deepEqual(again.map((t) => t.sourceKey), list.map((t) => t.sourceKey));
  assert.equal(htmlText('R&eacute;gional &amp; Open&nbsp;<b>2099</b>'), 'Régional & Open 2099');
});

test('dates impossibles refusées', () => {
  assert.equal(parseCalendar('<table><tr><td>31-02-2099</td><td>Tournoi</td></tr></table>').length, 0);
});
