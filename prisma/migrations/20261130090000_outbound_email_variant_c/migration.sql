-- Third cold-email version for the A/B/C test. Additive only.
ALTER TYPE "public"."OutboundEmailVariant" ADD VALUE IF NOT EXISTS 'C';
