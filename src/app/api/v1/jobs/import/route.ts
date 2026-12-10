import type { NextRequest } from "next/server";
import { getDataStore } from "@/lib/db";
import { manualImportJobSchema } from "@/lib/validation/schemas";
import { ok, withErrorHandling } from "@/lib/api/responses";
import { guard, readJson } from "@/lib/api/guards";
import { buildManualImportDraft } from "@/features/discovery/manual-import";

/**
 * POST /api/v1/jobs/import — manual job import.
 *
 * For platforms with no authorized automated feed (LinkedIn, Internshala,
 * Unstop, Naukri, Indeed, or any company site), a candidate pastes a listing's
 * URL + description and JobDedo normalises that user-provided content into a
 * real job row — with honest source attribution (`manual:<platform>`) and the
 * same verification lifecycle as discovered jobs. Nothing is scraped.
 *
 * Idempotent: re-importing the same listing URL updates the existing row
 * (dedupe on the canonical URL) instead of creating a duplicate.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const limited = guard(request, "jobs:import", 30, 60_000);
  if (limited) return limited;

  const body = await readJson(request, manualImportJobSchema);
  if (body instanceof Response) return body;

  const draft = buildManualImportDraft({
    source: body.source,
    original_url: body.original_url,
    title: body.title,
    company: body.company,
    description: body.description,
    location_text: body.location_text,
    application_url: body.application_url,
    closing_date: body.closing_date ?? null,
  });

  const db = getDataStore();
  await db.ensureProfile();

  const now = new Date().toISOString();
  const { job, created } = await db.ingestJob(draft, {
    run_id: "manual-import",
    seen_at: now,
    now,
  });

  return ok(
    {
      created,
      job_id: job.id,
      source_key: draft.source_key,
      job: {
        id: job.id,
        title: job.title,
        original_url: job.original_url,
        application_url: job.application_url,
        role_tags: job.role_tags,
        skills: job.skills,
        city: job.city,
        country: job.country,
        work_model: job.work_model,
        employment_type: job.employment_type,
        verification_status: job.verification_status,
      },
    },
    created ? 201 : 200,
  );
});
