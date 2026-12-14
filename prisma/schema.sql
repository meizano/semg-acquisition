-- =============================================================================
-- sEMG Acquisition System — PostgreSQL Database Schema (Standalone DDL)
-- =============================================================================
-- Generated from: prisma/schema.prisma
-- Regenerate via:
--   npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script
--
-- Usage (manual initialization on an empty PostgreSQL 16 database):
--   psql -U postgres -c "CREATE DATABASE emg_db;"
--   psql -U postgres -d emg_db -f prisma/schema.sql
--
-- Recommended setup (applies schema, generates Prisma client, seeds defaults):
--   npm run db:setup
-- =============================================================================

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Phase" AS ENUM ('PREPARATION', 'ACTION', 'REST');

-- CreateTable
CREATE TABLE "Admin" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Admin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gesture" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "videoUrl" TEXT,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Gesture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionConfig" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Default',
    "preparationDuration" INTEGER NOT NULL DEFAULT 3,
    "actionDuration" INTEGER NOT NULL DEFAULT 5,
    "restDuration" INTEGER NOT NULL DEFAULT 3,
    "repetitionCount" INTEGER NOT NULL DEFAULT 10,
    "morningCutoffHour" INTEGER NOT NULL DEFAULT 12,
    "minRestIntervalHours" DOUBLE PRECISION NOT NULL DEFAULT 4.0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "participantId" TEXT,
    "participantName" TEXT,
    "age" INTEGER,
    "gender" TEXT,
    "dominantHand" TEXT,
    "condition" TEXT,
    "sessionTime" TEXT DEFAULT 'PAGI',
    "gestureId" TEXT NOT NULL,
    "configId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventLog" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "repetitionNum" INTEGER,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientTimestamp" BIGINT NOT NULL,
    "metadata" JSONB,

    CONSTRAINT "EventLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmgRecord" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "sampleIndex" INTEGER NOT NULL,
    "elapsedMs" INTEGER NOT NULL,
    "gesture" TEXT NOT NULL DEFAULT 'Unknown',
    "phase" "Phase" NOT NULL,
    "isTransition" BOOLEAN NOT NULL DEFAULT false,
    "r1" DOUBLE PRECISION NOT NULL,
    "r2" DOUBLE PRECISION NOT NULL,
    "r3" DOUBLE PRECISION NOT NULL,
    "r4" DOUBLE PRECISION NOT NULL,
    "r5" DOUBLE PRECISION NOT NULL,
    "r6" DOUBLE PRECISION NOT NULL,
    "p1" DOUBLE PRECISION NOT NULL,
    "p2" DOUBLE PRECISION NOT NULL,
    "p3" DOUBLE PRECISION NOT NULL,
    "p4" DOUBLE PRECISION NOT NULL,
    "p5" DOUBLE PRECISION NOT NULL,
    "p6" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmgRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Admin_username_key" ON "Admin"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Gesture_name_key" ON "Gesture"("name");

-- CreateIndex
CREATE INDEX "Session_participantId_idx" ON "Session"("participantId");

-- CreateIndex
CREATE INDEX "Session_status_createdAt_idx" ON "Session"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Session_createdAt_idx" ON "Session"("createdAt");

-- CreateIndex
CREATE INDEX "Session_gestureId_idx" ON "Session"("gestureId");

-- CreateIndex
CREATE INDEX "EventLog_sessionId_eventType_idx" ON "EventLog"("sessionId", "eventType");

-- CreateIndex
CREATE INDEX "EmgRecord_sessionId_phase_idx" ON "EmgRecord"("sessionId", "phase");

-- CreateIndex
CREATE INDEX "EmgRecord_sessionId_sampleIndex_idx" ON "EmgRecord"("sessionId", "sampleIndex");

-- CreateIndex
CREATE INDEX "EmgRecord_createdAt_idx" ON "EmgRecord"("createdAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_gestureId_fkey" FOREIGN KEY ("gestureId") REFERENCES "Gesture"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_configId_fkey" FOREIGN KEY ("configId") REFERENCES "SessionConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventLog" ADD CONSTRAINT "EventLog_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmgRecord" ADD CONSTRAINT "EmgRecord_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
