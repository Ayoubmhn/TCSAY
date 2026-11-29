// ⚠ Ce seed VIDE la base puis la recharge. Il refuse de s'exécuter sur une base de production (voir guard.mjs).
// - Planning des entraînements : RÉEL (programme du Tennis Club Sayada « à partir du 05/10 »).
// - Joueurs, parents, montants, salaires, réservations : valeurs de DÉMONSTRATION, jamais des tarifs réels.
// Mots de passe démo : admin@tcsay.tn / admin1234 ; tous les autres comptes / temporaire (changement obligatoire).
import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { fillGroupVolumes } from './group-volumes.mjs';
import { assertNotProduction } from './guard.mjs';
import { categories, PROGRAMME, L, MA, ME, J, V, S, D, LUTINS } from './reference-data.mjs';

const prisma = new PrismaClient();

/** Même format que src/auth/password.ts : scrypt$sel$empreinte */
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

const day = (d) => new Date(`${d}T00:00:00.000Z`);
const pad = (n) => String(n).padStart(2, '0');
/** Date + heure locales (Africa/Tunis), décalées de n jours à partir d'aujourd'hui. */
function inDays(n, hour) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d;
}
/** Prochain jour de la semaine (0 = dimanche) à partir d'aujourd'hui, décalé de `weeks` semaines. */
function nextWeekday(wd, weeks = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + ((wd - d.getDay() + 7) % 7) + weeks * 7);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function wipe() {
  // Le journal d'audit refuse DELETE (déclencheur) : on le vide par TRUNCATE.
  await prisma.$executeRawUnsafe('TRUNCATE "AuditLog"');
  // Les reçus refusent DELETE (déclencheur) : TRUNCATE aussi.
  await prisma.$executeRawUnsafe('TRUNCATE "Receipt"');
  // Projet ↔ devis choisi : lien circulaire défait avant de vider les tables.
  await prisma.project.updateMany({ data: { chosenQuoteId: null } });
  for (const model of [
    'timetableDraft', 'budgetLine', 'seasonReportDraft', 'seasonReportFile', 'reservationBlock', 'courtClosure',
    'photoTag', 'albumPhoto', 'albumMember', 'album', 'complaintMessage', 'complaint', 'profilePhoto', 'eventResponse', 'eventMember', 'invitation', 'nativePushToken',
    'extractedRecord', 'scannedPage', 'historicalEntry', 'importBatch', 'payment', 'installment', 'membership', 'paymentTemplate', 'feeSchedule',
    'availabilityException', 'availability', 'sessionChange', 'matchPoint', 'match', 'tournamentEntry', 'tournament', 'federalTournamentEntry', 'federalTournament', 'externalPlayer', 'exerciseCompletion', 'exerciseAssignment', 'exercise', 'evaluation', 'sessionRating', 'sessionPlan', 'attendance', 'coachAbsence', 'reservation', 'groupMember', 'slotCoach', 'groupSlot', 'tempScheduleGroup', 'tempSchedule', 'trainingGroup',
    'enrollment', 'salary', 'parentLink', 'player', 'coach', 'emailLog', 'notification', 'notificationBroadcast', 'passwordReset', 'pushSubscription', 'expense', 'projectQuote', 'project', 'user', 'courtRate', 'court',
    'category', 'season', 'event', 'setting', 'rolePermission',
  ]) {
    await prisma[model].deleteMany();
  }
}

async function main() {
  await assertNotProduction(prisma, 'Chargement des données de démonstration (la base serait vidée)');
  await wipe();

  await prisma.setting.createMany({
    data: [
      { key: 'nightStartHour', value: '18' },
      { key: 'cancelDelayHours', value: '24' },
      { key: 'openingHour', value: '8' },
      { key: 'closingHour', value: '22' },
    ],
  });

  await prisma.category.createMany({ data: categories() });
  const cat = Object.fromEntries((await prisma.category.findMany()).map((c) => [c.code, c.id]));

  // Saisons
  const S_ = {};
  for (const s of [
    // Compétitif : septembre → août (stage d'été inclus) ; loisirs : octobre → juin.
    { label: '2010-2011', startDate: '2010-09-01', endDate: '2011-08-31', status: 'HISTORICAL' },
    { label: '2025-2026', startDate: '2025-09-01', endDate: '2026-08-31', status: 'CLOSED' },
    { label: '2026-2027', startDate: '2026-09-01', endDate: '2027-08-31', status: 'ACTIVE' },
    { label: '2027-2028', startDate: '2027-09-01', endDate: '2028-08-31', status: 'DRAFT' },
  ]) {
    const y = Number(s.startDate.slice(0, 4));
    S_[s.label] = (
      await prisma.season.create({
        data: {
          ...s,
          startDate: day(s.startDate),
          endDate: day(s.endDate),
          leisureStartDate: day(`${y}-10-01`),
          leisureEndDate: day(`${y + 1}-06-30`),
        },
      })
    ).id;
  }
  const CUR = S_['2026-2027'];
  const PREV = S_['2025-2026'];

  // Terrains du programme (éclairage de l'Annexe : à confirmer ; démo : Annexe réservée aux séances physiques)
  const T = {};
  for (const [i, [key, data]] of [
    ['C1', { name: 'Court 1', lit: true, surface: 'CLAY' }],
    ['C2', { name: 'Court 2', lit: true, surface: 'CLAY' }],
    ['C3', { name: 'Court 3', lit: true, surface: 'HARD' }],
    ['AN', { name: 'Annexe', lit: false, surface: 'CLAY', physicalOnly: true }], // surface à confirmer
  ].entries()) {
    T[key] = (await prisma.court.create({ data: { ...data, sortOrder: i + 1 } })).id;
  }

  // Tarifs terrains (DÉMO)
  await prisma.courtRate.createMany({
    data: [
      { type: 'LEISURE', period: 'DAY', pricePerHour: 10 },
      { type: 'LEISURE', period: 'NIGHT', pricePerHour: 15 },
      { type: 'PRIVATE', period: 'DAY', pricePerHour: 20 },
      { type: 'PRIVATE', period: 'NIGHT', pricePerHour: 25 },
    ],
  });

  // ───── Comptes ─────
  const temp = hashPassword('temporaire');
  // Un compte peut cumuler plusieurs rôles (ex. directeur technique et entraîneur).
  const user = ({ role, roles, ...data }) => prisma.user.create({ data: { passwordHash: temp, roles: roles ?? [role], ...data } });

  const admin = await user({
    email: 'admin@tcsay.tn',
    role: 'PRESIDENT',
    firstName: 'Président',
    lastName: 'Bureau',
    passwordHash: hashPassword('admin1234'),
    mustChangePassword: false,
  });

  // Personnel du club (DÉMO)
  await user({ email: 'agent@tcsay.tn', role: 'ADMIN_AGENT', firstName: 'Agent', lastName: 'Administratif', cin: '09000001', payMode: 'MONTHLY', payRate: 700 });
  await user({ email: 'superviseur@tcsay.tn', role: 'SUPERVISOR', firstName: 'Agent', lastName: 'Superviseur', cin: '09000003', payMode: 'MONTHLY', payRate: 600 });
  // Directeur technique qui entraîne aussi (deux rôles, deux espaces)
  const dt = await user({ email: 'dt@tcsay.tn', roles: ['TECH_DIRECTOR', 'COACH'], firstName: 'Directeur', lastName: 'Technique', cin: '09000002', payMode: 'MONTHLY', payRate: 1200 });
  await prisma.coach.create({ data: { userId: dt.id, color: '#7030a0' } });

  // Entraîneurs du programme, couleurs de la légende (noms de famille et CIN à compléter, rémunérations DÉMO)
  const C = {};
  const coachUser = {};
  for (const [first, color, payMode, payRate, cin] of [
    ['Iheb', '#00b050', 'HOURLY', 20, '09100001'],
    ['Aziz', '#ed7d31', 'MONTHLY', 900, '09100002'],
    ['Abdesattar', '#00b0f0', 'HOURLY', 20, '09100003'],
    ['Sarah', '#ff00ff', 'HOURLY', 18, '09100004'],
    ['Louay', '#ffd966', 'MONTHLY', 600, '09100005'],
  ]) {
    const u = await user({
      email: `${first.toLowerCase()}@exemple.tn`,
      role: 'COACH',
      firstName: first,
      lastName: '',
      cin,
      phone: '+216 22 000 1' + String(Object.keys(C).length).padStart(2, '0'),
      payMode,
      payRate,
    });
    coachUser[first] = u.id;
    C[first] = (await prisma.coach.create({ data: { userId: u.id, color } })).id;
  }

  // Parents (DÉMO)
  const U = {};
  for (const [id, first, last, email, phone, cin] of [
    ['U1', 'Sana', 'Ben Ali', 'sana.benali@exemple.tn', '+216 55 000 201', '08000201'],
    ['U2', 'Hela', 'Kefi', 'hela.kefi@exemple.tn', '+216 55 000 202', '08000202'],
    ['U3', 'Mourad', 'Hammami', 'mourad.hammami@exemple.tn', '+216 55 000 203', '08000203'],
    ['U4', 'Fethi', 'Sassi', 'fethi.sassi@exemple.tn', '+216 55 000 204', '08000204'],
    ['U5', 'Rim', 'Chaabane', 'rim.chaabane@exemple.tn', '+216 55 000 205', '08000205'],
  ]) {
    U[id] = (await user({ email, role: 'PARENT', firstName: first, lastName: last, phone, cin })).id;
  }

  // Joueurs (DÉMO) : [id, prénom, nom, genre, naissance, catégorie, groupe réel, email, téléphone, CIN]
  const J_ = {};
  const E = {};
  const players = [
    ['J1', 'Yassine', 'Ben Ali', 'M', '2015-03-12', 'J12M', 'Benjamins G'],
    ['J2', 'Lina', 'Ben Ali', 'F', '2017-07-02', 'J10F', 'Poussines F'],
    ['J3', 'Omar', 'Trabelsi', 'M', '1990-05-20', 'A1M', null, 'omar.trabelsi@exemple.tn', '+216 98 000 303', '07000303'],
    ['J4', 'Nour', 'Hammami', 'F', '2012-01-18', 'J16F', 'JF (12+)'],
    ['J5', 'Adam', 'Sassi', 'M', '2014-09-04', 'J14M', 'Minimes'],
    ['J6', 'Rayen', 'Kefi', 'M', '2019-11-23', 'J8M', 'Lutins 1'],
    ['J7', 'Ahmed', 'Bouzid', 'M', '1985-02-11', 'V35M', null, 'ahmed.bouzid@exemple.tn', '+216 98 000 307', '07000307'],
    ['J8', 'Ines', 'Chaabane', 'F', '2011-06-30', 'J16F', 'JF (12+)'],
  ];
  for (const [id, first, last, gender, birth, code, , email, phone, cin] of players) {
    let userId = null;
    if (email) userId = (await user({ email, role: 'PLAYER', firstName: first, lastName: last, phone, cin })).id;
    const seq = Object.keys(J_).length + 1;
    const p = await prisma.player.create({
      data: {
        memberYear: 2026,
        memberSeq: seq,
        memberCode: `26TCSAY${String(seq).padStart(3, '0')}`,
        firstName: first, lastName: last, gender, birthDate: day(birth), email, phone, cin, userId,
      },
    });
    J_[id] = p.id;
    E[id] = (await prisma.enrollment.create({ data: { playerId: p.id, seasonId: CUR, categoryId: cat[code] } })).id;
  }
  const E_PREV = {
    J1: (await prisma.enrollment.create({ data: { playerId: J_.J1, seasonId: PREV, categoryId: cat.J11M } })).id,
    J3: (await prisma.enrollment.create({ data: { playerId: J_.J3, seasonId: PREV, categoryId: cat.A1M } })).id,
  };
  for (const [u, kids] of [['U1', ['J1', 'J2']], ['U2', ['J6']], ['U3', ['J4']], ['U4', ['J5']], ['U5', ['J8']]]) {
    for (const k of kids) await prisma.parentLink.create({ data: { parentId: U[u], playerId: J_[k] } });
  }

  // Groupes et créneaux du programme réel (catégories à affecter par le club)
  const G = {};
  const SLOT = {}; // `${groupe}|${jour}|${début}` → id du créneau
  for (const [name, slots] of Object.entries(PROGRAMME)) {
    const g = await prisma.trainingGroup.create({ data: { seasonId: CUR, name, capacity: 12 } });
    G[name] = g.id;
    for (const [d, start, end, court, coach] of slots) {
      const slot = await prisma.groupSlot.create({
        data: {
          groupId: g.id,
          day: d,
          startTime: start,
          endTime: end,
          courtId: T[court],
          coaches: coach ? { create: [{ coachId: C[coach] }] } : undefined,
        },
      });
      SLOT[`${name}|${d}|${start}`] = slot.id;
    }
  }
  // Séance animée par deux entraîneurs (exemple) : Iheb rejoint Abdesattar sur Lutins 2 le samedi matin.
  await prisma.slotCoach.create({ data: { slotId: SLOT[`Lutins 2|${S}|09:30`], coachId: C.Iheb } });
  // Volume par semaine déduit des créneaux (grille de l'emploi du temps) ; séance physique d'exemple pour les Minimes.
  await fillGroupVolumes(prisma);
  await prisma.trainingGroup.update({ where: { id: G['Minimes'] }, data: { physicalMinutes: 60, physicalSessionMinutes: 60 } });
  await prisma.groupSlot.create({ data: { groupId: G['Minimes'], day: S, startTime: '12:00', endTime: '13:00', courtId: T.AN, kind: 'PHYSICAL' } });

  for (const [pid, , , , , , groupName] of players) {
    if (groupName) await prisma.groupMember.create({ data: { groupId: G[groupName], enrollmentId: E[pid] } });
  }

  // Tarifs d'entraînement 2026-2027 (tarifs du club) : Lutins / Lutines 800 DT, autres catégories 1000 DT.
  // Acompte : à définir par le club (0 par défaut). Saison 2025-2026 : montants de démonstration.
  const F = {};
  for (const [code, id] of Object.entries(cat)) {
    F[code] = (await prisma.feeSchedule.create({
      data: { seasonId: CUR, categoryId: id, amount: LUTINS.includes(code) ? 800 : 1000, depositAmount: 0 },
    })).id;
  }
  for (const [key, code, amount] of [['P11', 'J11M', 560], ['PA1', 'A1M', 650]]) {
    F[key] = (await prisma.feeSchedule.create({ data: { seasonId: PREV, categoryId: cat[code], amount, depositAmount: 0 } })).id;
  }

  // Cotisations, tranches et paiements (montants payés : DÉMO)
  const memberships = [
    [E.J1, F.J12M, 'SEMESTER', 1000, [['2026-10-15', 500, 500, '2026-09-18'], ['2027-01-15', 500, 0]]],
    [E.J2, F.J10F, 'SEMESTER', 1000, [['2026-10-15', 500, 150, '2026-09-20'], ['2027-01-15', 500, 0]]],
    [E.J3, F.A1M, 'FULL', 1000, [['2026-09-12', 1000, 1000, '2026-09-12']]],
    [E.J4, F.J16F, 'MONTHLY', 1000, [['2026-09-30', 334, 0], ['2026-12-31', 333, 0], ['2027-03-31', 333, 0]]],
    [E_PREV.J1, F.P11, 'SEMESTER', 560, [['2025-10-15', 280, 280, '2025-10-10'], ['2026-01-15', 280, 280, '2026-01-12']]],
    [E_PREV.J3, F.PA1, 'FULL', 650, [['2025-10-15', 650, 650, '2025-10-01']]],
  ];
  for (const [enrollmentId, feeScheduleId, paymentPlan, total, insts] of memberships) {
    const m = await prisma.membership.create({ data: { enrollmentId, feeScheduleId, paymentPlan, totalAmount: total } });
    for (const [i, [due, amount, paid, paidAt]] of insts.entries()) {
      const inst = await prisma.installment.create({
        data: { membershipId: m.id, number: i + 1, count: insts.length, dueDate: day(due), amount },
      });
      if (paid) await prisma.payment.create({ data: { installmentId: inst.id, amount: paid, paidAt: day(paidAt), recordedById: admin.id } });
    }
  }

  // Réservations (DÉMO, relatives à aujourd'hui) — hors créneaux d'entraînement
  const omar = (await prisma.player.findUnique({ where: { id: J_.J3 } })).userId;
  for (const [pid, n, hour, court, type, bookedBy, coach] of [
    ['J3', 1, 10, 'C1', 'LEISURE', omar],
    ['J3', 4, 9, 'C2', 'LEISURE', omar],
    ['J1', 5, 13, 'C3', 'LEISURE', U.U1],
    ['J4', 3, 15, 'C1', 'PRIVATE', coachUser.Aziz, 'Aziz'],
  ]) {
    const start = inDays(n, hour);
    await prisma.reservation.create({
      data: {
        courtId: T[court],
        playerId: J_[pid],
        coachId: coach ? C[coach] : null,
        type,
        startTime: start,
        endTime: inDays(n, hour + 1),
        price: type === 'PRIVATE' ? 20 : 10,
        bookedById: bookedBy,
        activeKey: `${T[court]}|${start.toISOString()}`,
      },
    });
  }

  // Salaires (DÉMO) : septembre versé, octobre à verser
  for (const [first, month, hours, amount, paidAt] of [
    ['Iheb', '2026-09', 40, 800, '2026-10-02'],
    ['Aziz', '2026-09', null, 900, '2026-10-02'],
    ['Abdesattar', '2026-09', 36, 720, '2026-10-02'],
    ['Aziz', '2026-10', null, 900, null],
  ]) {
    await prisma.salary.create({
      data: { employeeId: coachUser[first], seasonId: CUR, month, hours, amount, paidAt: paidAt ? day(paidAt) : null },
    });
  }

  // Absences d'entraîneurs (DÉMO) : une à valider, une validée
  await prisma.coachAbsence.create({
    data: { coachId: C.Aziz, date: day(nextWeekday(ME, 1)), reason: 'Formation fédérale', notifyGroups: true },
  });
  await prisma.coachAbsence.create({
    data: {
      coachId: C.Iheb,
      date: day(nextWeekday(V, 1)),
      slotId: SLOT[`Lutins 1|${V}|17:30`],
      reason: 'Rendez-vous médical',
      status: 'APPROVED',
      resolution: 'REPLACED',
      replacementCoachId: C.Abdesattar,
      decidedById: admin.id,
      decidedAt: new Date(),
    },
  });

  // Présences (DÉMO) : séances passées des Lutins 1 et Benjamins G
  for (const [g, d, start, pid, status, reason] of [
    ['Lutins 1', '2026-10-05', '17:30', 'J6', 'PRESENT'],
    ['Benjamins G', '2026-10-06', '17:30', 'J1', 'ABSENT', 'Malade (justifié par le parent)'],
    ['Poussines F', '2026-10-05', '19:00', 'J2', 'LATE', 'Arrivée à 19:20'],
  ]) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    await prisma.attendance.create({
      data: {
        groupId: G[g],
        slotId: SLOT[`${g}|${wd}|${start}`],
        playerId: J_[pid],
        date: day(d),
        status,
        reason,
        recordedById: coachUser.Iheb,
      },
    });
  }

  // Objectifs et évaluations de séance (DÉMO) : Yassine (Benjamins G) et Lina (Poussines F), une séance par semaine
  const OBJ = ['Coup droit', 'Revers', 'Service', 'Jeu de jambes', 'Volée', 'Match à thème'];
  const COMMENTS = ['Bonne intensité, préparation à travailler.', '', 'Très concentré aujourd’hui, bravo.', '', 'Régulier en fond de court ; la volée reste à travailler.', ''];
  for (const [g, pid, base] of [['Benjamins G', 'J1', 2.6], ['Poussines F', 'J2', 2.4]]) {
    let n = 0;
    for (let t = Date.parse('2026-09-07T00:00:00Z'); t <= Date.parse('2026-10-12T00:00:00Z'); t += 86_400_000) {
      const d = new Date(t);
      const found = PROGRAMME[g].slice(0, 2).find(([w]) => w === d.getUTCDay());
      if (!found) continue;
      const [wd, start, , , coachName] = found;
      const slotId = SLOT[`${g}|${wd}|${start}`];
      const rater = coachUser[coachName] ?? coachUser.Iheb;
      const date = day(d.toISOString().slice(0, 10));
      const exists = await prisma.attendance.findUnique({ where: { slotId_playerId_date: { slotId, playerId: J_[pid], date } } });
      if (exists) continue;
      await prisma.attendance.create({ data: { groupId: G[g], slotId, playerId: J_[pid], date, status: 'PRESENT', recordedById: rater } });
      await prisma.sessionPlan.upsert({
        where: { slotId_date: { slotId, date } },
        create: { groupId: G[g], slotId, date, objective: OBJ[n % OBJ.length], updatedById: rater },
        update: {},
      });
      const v = (k) => Math.max(1, Math.min(5, Math.round(base + n * 0.16 + k)));
      await prisma.sessionRating.create({
        data: {
          groupId: G[g], slotId, playerId: J_[pid], date,
          effort: v(0.6), focus: v(0), behavior: v(0.9), objective: v(-0.2), play: v(-0.4),
          comment: COMMENTS[n % COMMENTS.length] || null, ratedById: rater,
        },
      });
      n++;
    }
  }

  // Exercices (DÉMO) : bibliothèque et exercices donnés
  const EX = {};
  for (const [key, title, kind, durationMin, instructions] of [
    ['warm', 'Échauffement dynamique', 'WARMUP', 8, 'Montées de genoux, talons-fesses, pas chassés, rotations des bras : 1 minute chacun.'],
    ['core', 'Gainage et équilibre', 'PHYSICAL', 10, '3 × 30 s de planche, 3 × 20 s sur une jambe, 2 × 10 squats.'],
    ['shadow', 'Shadow coup droit', 'TECHNIQUE', 5, '30 coups droits sans balle devant un miroir : préparation tôt, fin du geste au-dessus de l’épaule.'],
    ['toss', 'Lancer de balle du service', 'TECHNIQUE', 5, '20 lancers : la balle doit retomber dans un cerceau posé devant le pied avant.'],
    ['stretch', 'Étirements après séance', 'RECOVERY', 6, 'Mollets, ischios, quadriceps, épaules : 30 secondes chacun, sans à-coups.'],
  ]) {
    EX[key] = (await prisma.exercise.create({ data: { title, kind, durationMin, instructions, createdById: coachUser.Iheb } })).id;
  }
  const assigned = {};
  for (const [key, g, due] of [['warm', 'Poussines F', null], ['toss', 'Poussines F', '2026-10-20'], ['shadow', 'Benjamins G', '2026-10-18'], ['core', 'Benjamins G', null]]) {
    assigned[key + g] = (await prisma.exerciseAssignment.create({
      data: { exerciseId: EX[key], groupId: G[g], dueDate: due ? day(due) : null, assignedById: g === 'Benjamins G' ? coachUser.Aziz : coachUser.Iheb },
    })).id;
  }
  await prisma.exerciseCompletion.create({ data: { assignmentId: assigned['warmPoussines F'], playerId: J_.J2 } });

  // Accès après paiement (DÉMO) : activé, délai de grâce 7 jours (désactivé par défaut sur une vraie base)
  await prisma.setting.create({
    data: { key: 'access.payment', value: JSON.stringify({ enabled: true, graceDays: 7, modules: { sessions: true, progress: true, exercises: true, reservation: false } }) },
  });

  // Matchs (DÉMO) : un terminé, un en cours, un à venir. Le moteur de score (TypeScript) est chargé à la volée.
  {
    const ts = createRequire(import.meta.url)('typescript');
    const src = readFileSync(new URL('../src/matches/score-engine.ts', import.meta.url), 'utf8');
    const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const mod = { exports: {} };
    new Function('module', 'exports', js)(mod, mod.exports);
    const { computeMatch, scoreLine, matchStats } = mod.exports;
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const play = (format, firstServer, max, favour) => {
      const pts = [];
      for (let i = 0; i < max; i++) {
        const st = computeMatch(format, firstServer, pts);
        if (st.winner !== null) break;
        const s = st.server;
        const firstIn = rnd() < (s === favour ? 0.68 : 0.6);
        if (firstIn && rnd() < (s === favour ? 0.08 : 0.04)) { pts.push({ winner: s, firstIn, kind: 'ACE' }); continue; }
        if (!firstIn && rnd() < 0.08) { pts.push({ winner: 1 - s, firstIn, kind: 'DF' }); continue; }
        const pServer = firstIn ? (s === favour ? 0.72 : 0.6) : (s === favour ? 0.52 : 0.46);
        const w = rnd() < pServer ? s : 1 - s;
        pts.push({ winner: w, firstIn, kind: ['WINNER', 'UNFORCED', 'FORCED', 'NONE'][Math.floor(rnd() * 4)], shot: ['Coup droit', 'Revers', 'Volée', null][Math.floor(rnd() * 4)] });
      }
      return pts;
    };
    const F = { setsToWin: 2, games: 6, tiebreak: true, superTB: false, noAd: false };
    const name = (id) => { const p = players.find((x) => x[0] === id); return `${p[1]} ${p[2]}`; };
    for (const [a, bId, bName, kind, title, date, court, format, status, max, favour] of [
      ['J1', 'J5', null, 'INTERNAL', null, '2026-10-10', 'Court 2', F, 'FINISHED', 9999, 0],
      ['J8', null, 'Lina Haddad (CT Monastir)', 'TOURNAMENT', 'Open de Sayada U16 · demi-finale', '2026-10-13', 'Court 1', { ...F, superTB: true, noAd: true }, 'LIVE', 85, 0],
      ['J6', 'J2', null, 'INTERNAL', null, '2026-10-16', 'Court 3', { ...F, games: 4 }, 'SCHEDULED', 0, 0],
    ]) {
      const pts = status === 'SCHEDULED' ? [] : play(format, 0, max, favour);
      const st = computeMatch(format, 0, pts);
      const match = await prisma.match.create({
        data: {
          kind, title, date: day(date), court, ...format,
          playerAId: J_[a], playerAName: name(a), playerBId: bId ? J_[bId] : null, playerBName: bId ? name(bId) : bName,
          firstServer: status === 'SCHEDULED' ? null : 0, status,
          winner: status === 'FINISHED' ? st.winner : null,
          score: status === 'FINISHED' ? scoreLine(st) : null,
          stats: status === 'FINISHED' ? matchStats(st.points) : undefined,
          startedAt: status === 'SCHEDULED' ? null : new Date(`${date}T15:00:00`),
          finishedAt: status === 'FINISHED' ? new Date(`${date}T16:40:00`) : null,
          createdById: coachUser.Iheb,
        },
      });
      if (pts.length) {
        await prisma.matchPoint.createMany({
          data: pts.map((p, seq) => ({ matchId: match.id, seq, winner: p.winner, firstIn: p.firstIn, kind: p.kind, shot: p.shot ?? null, createdById: coachUser.Iheb })),
        });
      }
    }
  }

  // Alerte de démonstration : Rayen (Lutins 1) absent 3 séances de suite après le 5 octobre
  {
    let left = 3;
    for (let t = Date.parse('2026-10-06T00:00:00Z'); t <= Date.parse('2026-10-12T00:00:00Z') && left > 0; t += 86_400_000) {
      const d = new Date(t);
      const slot = PROGRAMME['Lutins 1'].find(([w]) => w === d.getUTCDay());
      if (!slot) continue;
      await prisma.attendance.create({
        data: { groupId: G['Lutins 1'], slotId: SLOT[`Lutins 1|${slot[0]}|${slot[1]}`], playerId: J_.J6, date: day(d.toISOString().slice(0, 10)), status: 'ABSENT', recordedById: coachUser.Iheb },
      });
      left--;
    }
  }

  await prisma.event.create({
    data: { title: 'Tournoi interne d’automne', date: day('2026-10-25'), place: 'Club, courts 1 à 3', tag: 'Tournoi', createdById: admin.id, notifiedAt: new Date() },
  });
  // Événement avec participation (places limitées) : les familles répondent « Je participe ».
  await prisma.event.create({
    data: {
      title: 'Fête de fin d’année du club',
      date: day('2026-12-20'),
      startTime: '15:00',
      endTime: '19:00',
      place: 'Club-house',
      tag: 'Fête',
      description: 'Goûter, mini-tournoi parents-enfants et remise des diplômes. Inscription souhaitée pour prévoir le goûter.',
      rsvp: true,
      capacity: 80,
      createdById: admin.id,
      notifiedAt: new Date(),
    },
  });

  await prisma.emailLog.createMany({
    data: [
      { to: 'omar.trabelsi@exemple.tn', subject: 'Vos identifiants TCSAY', kind: 'CREDENTIALS', status: 'SENT', body: '(démo)', attempts: 1, sentAt: new Date('2026-09-10T10:12:00'), createdAt: new Date('2026-09-10T10:12:00') },
      { to: 'sana.benali@exemple.tn', subject: 'Vos identifiants TCSAY', kind: 'CREDENTIALS', status: 'SENT', body: '(démo)', attempts: 1, sentAt: new Date('2026-09-10T10:14:00'), createdAt: new Date('2026-09-10T10:14:00') },
    ],
  });

  await prisma.auditLog.createMany({
    data: [
      { userId: admin.id, action: 'Saison activée', entity: 'Season', target: '2026-2027', before: 'Brouillon', after: 'Active', createdAt: new Date('2026-09-01T08:00:00') },
      { userId: admin.id, action: 'Programme des entraînements importé', entity: 'TrainingGroup', target: 'Programme à partir du 05/10', after: `${Object.keys(PROGRAMME).length} groupes`, createdAt: new Date('2026-10-04T18:00:00') },
      { userId: admin.id, action: 'Salaire marqué versé', entity: 'Salary', target: 'Aziz · 2026-09', before: 'À verser', after: 'Versé', createdAt: new Date('2026-10-02T17:38:00') },
    ],
  });

  // Compteur des séances (démo) : deux séances de « Benjamins G » annulées par le club (pluie, terrain impraticable) et un
  // stage de Toussaint publié avec une séance en plus, qui rattrape la première ; la seconde reste « à rattraper ».
  const benj = await prisma.trainingGroup.findFirst({
    where: { name: 'Benjamins G', season: { status: 'ACTIVE' } },
    include: { slots: { where: { scheduleId: null }, include: { coaches: true }, orderBy: [{ day: 'asc' }, { startTime: 'asc' }] } },
  });
  if (benj?.slots.length) {
    const s0 = benj.slots[0];
    const datesOf = (from, to, day) => {
      const out = [];
      for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
        if (d.getUTCDay() === day) out.push(d.toISOString().slice(0, 10));
      }
      return out;
    };
    const s1 = benj.slots[1] ?? s0;
    const free = async (slot, dates) => {
      for (const d of dates) {
        if (!(await prisma.attendance.count({ where: { slotId: slot.id, date: new Date(`${d}T00:00:00Z`) } }))) return d;
      }
      return null;
    };
    const rain = await free(s0, datesOf('2026-10-05', '2026-10-17', s0.day));
    const wet = await free(s1, datesOf('2026-10-05', '2026-10-17', s1.day).reverse());
    for (const [slot, d, reason] of [
      [s0, rain, 'Pluie'],
      [s1, s1 === s0 && wet === rain ? null : wet, 'Terrain impraticable'],
    ]) {
      if (d) await prisma.sessionChange.create({ data: { slotId: slot.id, date: new Date(`${d}T00:00:00Z`), kind: 'CANCELLED', reason, createdById: admin.id } });
    }
    const stage = await prisma.tempSchedule.create({
      data: {
        seasonId: benj.seasonId,
        name: 'Stage de Toussaint',
        startDate: new Date('2026-10-19T00:00:00Z'),
        endDate: new Date('2026-10-21T00:00:00Z'),
        note: 'Séances en plus le matin (démo du compteur des séances).',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-10-15T10:00:00'),
        createdById: admin.id,
      },
    });
    await prisma.tempScheduleGroup.create({ data: { scheduleId: stage.id, groupId: benj.id, mode: 'ADD' } });
    await prisma.groupSlot.create({
      data: {
        groupId: benj.id,
        scheduleId: stage.id,
        day: 3,
        startTime: '10:00',
        endTime: '11:30',
        courtId: s0.courtId,
        kind: 'TENNIS',
        coaches: { create: s0.coaches.map((c) => ({ coachId: c.coachId })) },
      },
    });
  }

  // Tournois fédéraux (DÉMO, fictifs) : un lu sur le calendrier à vérifier, un publié avec la demande de Yassine.
  {
    const day = (n) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n));
    const cats = await prisma.category.findMany({ where: { pairCode: { in: ['J9', 'J10', 'J11', 'J12'] } }, select: { id: true, pairCode: true, gender: true } });
    const ids = (codes, gender) => cats.filter((c) => codes.includes(c.pairCode) && (!gender || c.gender === gender)).map((c) => c.id);
    await prisma.federalTournament.create({
      data: { source: 'SITE', sourceUrl: 'http://www.ftt.tn/calendrierNational.php', sourceKey: 'demo-regional-nord', name: 'Régional Nord Cap Bon (démo)', organizer: 'AS Marsa', startDate: day(12), endDate: day(13), categoryIds: ids(['J9', 'J10'], 'M'), gender: 'M', rawLabel: 'Régional Nord Cap Bon · Poussins · AS Marsa' },
    });
    const open = await prisma.federalTournament.create({
      data: { source: 'SITE', sourceUrl: 'http://www.ftt.tn/calendrierNational.php', sourceKey: 'demo-open-sousse', name: 'Open jeunes de Sousse (démo)', organizer: 'TC Sousse', place: 'Sousse', startDate: day(19), endDate: day(26), categoryIds: ids(['J11', 'J12']), deadline: day(12), fee: 20, status: 'PUBLISHED', publishedAt: new Date(), rawLabel: 'Open jeunes de Sousse · Benjamins / Benjamines · TC Sousse' },
    });
    const yassine = await prisma.player.findFirst({ where: { firstName: 'Yassine', lastName: 'Ben Ali' }, select: { id: true } });
    if (yassine) await prisma.federalTournamentEntry.create({ data: { tournamentId: open.id, playerId: yassine.id, coachOpinion: 'FAVORABLE', coachComment: 'Prêt, bon niveau en ce moment.' } });
  }

  // Démo en ligne partagée : pas de changement de mot de passe obligatoire (tous les testeurs utilisent les mêmes comptes).
  if (process.env.DEMO_MODE === 'true') {
    await prisma.user.updateMany({ data: { mustChangePassword: false } });
    console.log('Mode démonstration : changement de mot de passe désactivé pour les comptes de démo.');
  }

  console.log('Seed chargé : programme réel du 05/10 + données de démonstration.');
  console.log('  Admin  : admin@tcsay.tn / admin1234');
  console.log('  Autres : sana.benali@, omar.trabelsi@, iheb@exemple.tn, agent@, superviseur@, dt@tcsay.tn… / temporaire');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
