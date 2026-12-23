-- Closing notes and the jobs sorted out of them. Additive only.
CREATE TABLE "public"."ClosingNote" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "sortedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClosingNote_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "public"."ClosingNoteItem" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "message" TEXT,
    "dueOn" DATE,
    "position" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClosingNoteItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClosingNote_restaurantId_createdAt_idx" ON "public"."ClosingNote"("restaurantId", "createdAt");
CREATE INDEX "ClosingNoteItem_noteId_idx" ON "public"."ClosingNoteItem"("noteId");
CREATE INDEX "ClosingNoteItem_restaurantId_status_createdAt_idx" ON "public"."ClosingNoteItem"("restaurantId", "status", "createdAt");
CREATE INDEX "ClosingNoteItem_restaurantId_topic_createdAt_idx" ON "public"."ClosingNoteItem"("restaurantId", "topic", "createdAt");
ALTER TABLE "public"."ClosingNote" ADD CONSTRAINT "ClosingNote_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "public"."Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."ClosingNoteItem" ADD CONSTRAINT "ClosingNoteItem_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "public"."ClosingNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."ClosingNoteItem" ADD CONSTRAINT "ClosingNoteItem_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "public"."Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Deny-all RLS like every other public table; the app reaches these through Prisma.
ALTER TABLE "public"."ClosingNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ClosingNoteItem" ENABLE ROW LEVEL SECURITY;
