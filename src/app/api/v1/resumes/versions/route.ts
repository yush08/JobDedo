import { ok, withErrorHandling } from "@/lib/api/responses";
import { getDataStore } from "@/lib/db";

/**
 * GET /api/v1/resumes/versions — stored resume versions (real rows).
 *
 * Read-only index of every stored resume and its versions. Versions are
 * created by the upload route (`POST /api/v1/resumes/upload`) and by the
 * project version routes (`POST /api/v1/resumes/projects/[id]/versions`);
 * this collection endpoint does not create them, so unsupported methods
 * correctly return a 405.
 */
export const GET = withErrorHandling(async () => {
  const db = getDataStore();
  const [resumes, versions] = await Promise.all([
    db.listResumes(),
    db.listResumeVersions(),
  ]);
  return ok({ resumes, versions, total: versions.length });
});
