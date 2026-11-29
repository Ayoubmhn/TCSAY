-- Tournois fédéraux (calendrier national, affiches) et demandes de participation
-- CreateTable
CREATE TABLE "FederalTournament" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceUrl" TEXT,
    "sourceKey" TEXT,
    "name" TEXT NOT NULL,
    "organizer" TEXT,
    "place" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "categoryIds" UUID[],
    "gender" TEXT,
    "deadline" DATE,
    "fee" DECIMAL(10,3),
    "notes" TEXT,
    "rawLabel" TEXT,
    "status" TEXT NOT NULL DEFAULT 'TO_CHECK',
    "changedAt" TIMESTAMP(3),
    "changeNote" TEXT,
    "createdById" UUID,
    "publishedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FederalTournament_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FederalTournamentEntry" (
    "id" UUID NOT NULL,
    "tournamentId" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "requestedById" UUID,
    "coachOpinion" TEXT,
    "coachComment" TEXT,
    "coachUserId" UUID,
    "decidedById" UUID,
    "decisionReason" TEXT,
    "registeredAt" TIMESTAMP(3),
    "feePaid" BOOLEAN NOT NULL DEFAULT false,
    "convocation" TEXT,
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FederalTournamentEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FederalTournament_sourceKey_key" ON "FederalTournament"("sourceKey");

-- CreateIndex
CREATE INDEX "FederalTournament_startDate_idx" ON "FederalTournament"("startDate");

-- CreateIndex
CREATE INDEX "FederalTournament_status_idx" ON "FederalTournament"("status");

-- CreateIndex
CREATE UNIQUE INDEX "FederalTournamentEntry_tournamentId_playerId_key" ON "FederalTournamentEntry"("tournamentId", "playerId");

-- AddForeignKey
ALTER TABLE "FederalTournamentEntry" ADD CONSTRAINT "FederalTournamentEntry_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "FederalTournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FederalTournamentEntry" ADD CONSTRAINT "FederalTournamentEntry_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

