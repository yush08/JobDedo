import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { Globe, Radar } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { SampleDataBanner } from "@/components/jobs/sample-data-banner";
import { ProfileCompletenessPrompt } from "@/components/jobs/profile-prompt";
import { profileCompleteness } from "@/features/matching/profile-completeness";
import { DiscoverResults } from "@/components/jobs/discover-results";
import { RefreshJobsButton } from "@/components/dashboard/refresh-jobs-button";
import { ManualImportDialog } from "@/components/jobs/manual-import-dialog";
import { DiscoveryRunPanel } from "@/components/discovery/discovery-run-panel";
import { SourceOverviewPanel } from "@/components/discovery/source-overview-panel";
import { JobGridSkeleton } from "@/components/ui/skeletons";
import { Badge } from "@/components/ui/badge";
import { loadJobsPage } from "@/lib/server/loaders";
import { discoveryReady, listDiscoveryAdapters } from "@/features/discovery/service";
import { buildSourceOverview } from "@/features/discovery/source-overview";
import { getDataStore } from "@/lib/db";

export const metadata: Metadata = {
  title: "Discover Jobs",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function DiscoverPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<DiscoverSkeleton />}>
      <DiscoverContent searchParams={searchParams} />
    </Suspense>
  );
}

async function DiscoverContent({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const { page, facets, hasSample, jobCount, sampleCount, bundle } =
    await loadJobsPage(params);
  const completeness = profileCompleteness(bundle);
  const store = getDataStore();
  const [runs, jobs, sources] = await Promise.all([
    store.listDiscoveryRuns(10),
    store.listJobsFull(),
    store.listSources(),
  ]);
  const adapters = listDiscoveryAdapters();
  const sourceOverview = buildSourceOverview({ jobs, sources, adapters });
  const ready = discoveryReady();
  const realCount = jobCount - sampleCount;

  return (
    <div>
      <PageHeader
        title="Discover Jobs"
        description="Stored opportunities ranked by fit with your profile, each with a transparent verification record."
        actions={
          <div className="flex items-center gap-2">
            <ManualImportDialog />
            <RefreshJobsButton adaptersReady={ready} size="default" />
          </div>
        }
      />

      {hasSample && <SampleDataBanner count={sampleCount} realCount={realCount} />}

      {jobCount > 0 && <ProfileCompletenessPrompt completeness={completeness} />}

      {hasSample && runs.length === 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <Radar className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            <span className="font-semibold">No discovery run yet.</span> The list below contains
            only clearly labelled sample rows until you run a discovery. JobDedo will not
            simulate a background refresh.
          </p>
        </div>
      )}

      {realCount > 0 && (
        <p className="mb-3 text-xs text-muted-foreground">
          {realCount} real listing{realCount === 1 ? "" : "s"} discovered
          {hasSample
            ? ` · ${sampleCount} sample row${sampleCount === 1 ? "" : "s"} still shown. Sample rows are excluded from all production statistics.`
            : "."}
        </p>
      )}

      <div className="mb-5">
        <DiscoveryRunPanel runs={runs} ready={ready} />
      </div>

      <DiscoverResults
        results={page}
        roles={facets.roles}
        companies={facets.companies}
      />

      {/* Source-level status: exactly what can and cannot run today. */}
      <section aria-labelledby="sources-heading" className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="sources-heading" className="text-[15px] font-semibold tracking-tight">
            Sources
          </h2>
          <Badge variant="outline" className="text-[10px] text-muted-foreground">
            {adapters.filter((a) => a.enabled).length}/{adapters.length} enabled
          </Badge>
        </div>

        <SourceOverviewPanel sources={sourceOverview} />

        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Globe className="size-3.5" aria-hidden />
          JobDedo only reads official public JSON endpoints (Greenhouse, Lever, Ashby) — never
          login walls, CAPTCHAs or anti-bot protection. Platforms without a permitted feed
          (LinkedIn, Internshala, Unstop, Naukri, Indeed) are added via{" "}
          <span className="font-medium">Import a listing</span> — paste a posting, or import a
          public URL where the site permits it. See{" "}
          <Link href="/settings" className="text-primary underline-offset-2 hover:underline">
            Settings → Discovery status
          </Link>
        </p>
      </section>
    </div>
  );
}

function DiscoverSkeleton() {
  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div className="space-y-2">
          <div className="h-7 w-56 animate-pulse rounded-md bg-muted" />
          <div className="h-4 w-96 max-w-full animate-pulse rounded-md bg-muted" />
        </div>
        <div className="h-8 w-36 animate-pulse rounded-md bg-muted" />
      </div>
      <div className="h-32 animate-pulse rounded-xl border bg-card" />
      <JobGridSkeleton count={6} />
    </div>
  );
}
