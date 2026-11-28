-- Visibilité des matchs, lien de suivi, joueurs extérieurs, lien public des tournois
CREATE TABLE "ExternalPlayer" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "club" TEXT,
    "birthYear" INTEGER,
    "playerId" UUID,
    "mergedIntoId" UUID,
    "archivedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExternalPlayer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ExternalPlayer_name_idx" ON "ExternalPlayer"("name");

ALTER TABLE "Match" ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'CLUB',
ADD COLUMN "shareToken" TEXT,
ADD COLUMN "externalAId" UUID,
ADD COLUMN "externalBId" UUID;
CREATE UNIQUE INDEX "Match_shareToken_key" ON "Match"("shareToken");
ALTER TABLE "Match" ADD CONSTRAINT "Match_externalAId_fkey" FOREIGN KEY ("externalAId") REFERENCES "ExternalPlayer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Match" ADD CONSTRAINT "Match_externalBId_fkey" FOREIGN KEY ("externalBId") REFERENCES "ExternalPlayer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TournamentEntry" ADD COLUMN "externalPlayerId" UUID;
ALTER TABLE "TournamentEntry" ADD CONSTRAINT "TournamentEntry_externalPlayerId_fkey" FOREIGN KEY ("externalPlayerId") REFERENCES "ExternalPlayer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Tournament" ADD COLUMN "publicSlug" TEXT;
CREATE UNIQUE INDEX "Tournament_publicSlug_key" ON "Tournament"("publicSlug");

-- Anciens adversaires saisis à la main (« Nom (Club) ») : une fiche « Joueurs extérieurs » par nom et club, rattachée à leurs matchs et inscriptions.
CREATE TEMP TABLE ext_src AS
SELECT DISTINCT ON (lower(n)) n AS full_name,
       btrim(regexp_replace(n, '\s*\(([^()]+)\)\s*$', '')) AS name,
       btrim(substring(n from '\(([^()]+)\)\s*$')) AS club,
       created_by
FROM (
  SELECT "playerAName" AS n, "createdById" AS created_by FROM "Match" WHERE "playerAId" IS NULL
  UNION ALL SELECT "playerBName", "createdById" FROM "Match" WHERE "playerBId" IS NULL
  UNION ALL SELECT e."name", t."createdById" FROM "TournamentEntry" e JOIN "Tournament" t ON t."id" = e."tournamentId" WHERE e."playerId" IS NULL
) s
WHERE n NOT LIKE 'À déterminer%' AND btrim(n) <> ''
ORDER BY lower(n);

INSERT INTO "ExternalPlayer" ("id", "name", "club", "createdById", "updatedAt")
SELECT gen_random_uuid(), name, NULLIF(club, ''), created_by, CURRENT_TIMESTAMP FROM ext_src WHERE name <> '';

UPDATE "Match" m SET "externalAId" = x."id"
FROM "ExternalPlayer" x
WHERE m."playerAId" IS NULL AND m."externalAId" IS NULL
  AND lower(m."playerAName") = lower(CASE WHEN x."club" IS NULL THEN x."name" ELSE x."name" || ' (' || x."club" || ')' END);
UPDATE "Match" m SET "externalBId" = x."id"
FROM "ExternalPlayer" x
WHERE m."playerBId" IS NULL AND m."externalBId" IS NULL
  AND lower(m."playerBName") = lower(CASE WHEN x."club" IS NULL THEN x."name" ELSE x."name" || ' (' || x."club" || ')' END);
UPDATE "TournamentEntry" e SET "externalPlayerId" = x."id"
FROM "ExternalPlayer" x
WHERE e."playerId" IS NULL AND e."externalPlayerId" IS NULL
  AND lower(e."name") = lower(CASE WHEN x."club" IS NULL THEN x."name" ELSE x."name" || ' (' || x."club" || ')' END);
DROP TABLE ext_src;
