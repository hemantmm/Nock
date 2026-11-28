-- AlterTable
ALTER TABLE "Endpoint"
    ADD COLUMN "retryMaxAttempts" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "retryBackoffStrategy" TEXT NOT NULL DEFAULT 'exponential',
    ADD COLUMN "retryInitialDelaySeconds" INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN "retryMaxDelaySeconds" INTEGER NOT NULL DEFAULT 3600;

-- CreateTable
CREATE TABLE "ReplaySchedule" (
    "id" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "requestHeaders" JSONB NOT NULL,
    "requestBody" BYTEA NOT NULL,
    "backoffStrategy" TEXT NOT NULL DEFAULT 'exponential',
    "initialDelaySeconds" INTEGER NOT NULL DEFAULT 30,
    "maxDelaySeconds" INTEGER NOT NULL DEFAULT 3600,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "attemptCount" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lastReplayId" TEXT,
    "lastError" TEXT,
    "lastStatus" INTEGER,
    "nextRunAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplaySchedule_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Replay"
    ADD COLUMN "scheduleId" TEXT,
    ADD COLUMN "attemptNumber" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "ReplaySchedule_status_nextRunAt_idx" ON "ReplaySchedule"("status", "nextRunAt");
CREATE INDEX "ReplaySchedule_eventId_createdAt_idx" ON "ReplaySchedule"("eventId", "createdAt" DESC);
CREATE INDEX "ReplaySchedule_endpointId_status_nextRunAt_idx" ON "ReplaySchedule"("endpointId", "status", "nextRunAt");
CREATE INDEX "Replay_scheduleId_createdAt_idx" ON "Replay"("scheduleId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "ReplaySchedule" ADD CONSTRAINT "ReplaySchedule_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "Endpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplaySchedule" ADD CONSTRAINT "ReplaySchedule_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Replay" ADD CONSTRAINT "Replay_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ReplaySchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
