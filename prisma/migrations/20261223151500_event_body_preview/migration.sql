-- AlterTable
ALTER TABLE "Event" ADD COLUMN "bodyPreview" TEXT NOT NULL DEFAULT '';

-- Backfill existing rows with lightweight previews matching buildBodyPreview()
UPDATE "Event"
SET "bodyPreview" = CASE
  WHEN "bodySize" = 0 THEN ''
  WHEN "bodyText" IS NULL THEN CASE
    WHEN "bodyTruncated" THEN 'Binary body, truncated'
    ELSE 'Binary body'
  END
  WHEN char_length("bodyText") > 180 OR "bodyTruncated" THEN left("bodyText", 180) || '…'
  ELSE "bodyText"
END;
