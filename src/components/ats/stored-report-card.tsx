import { ReactNode } from "react";

interface StoredReportCardProps {
  report: {
    id: string;
    resume_version_id: string;
    document_quality: number;
    job_coverage: number;
    evidence_alignment: number;
    created_at: string;
  };
  /** Human-readable heading (resume name / job title). Falls back to the id. */
  title?: string;
}

export function StoredReportCard({ report, title }: StoredReportCardProps): ReactNode {
  const heading = title?.trim() || "Resume analysis";
  const when = new Date(report.created_at);
  const stamp = Number.isNaN(when.getTime())
    ? ""
    : when.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
  return (
    <div key={report.id} className="p-3 rounded-lg border bg-card/50">
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          {/* Readable heading; the opaque UUID stays available on hover only. */}
          <p className="truncate text-sm font-medium" title={report.id}>
            {heading}
          </p>
          <p className="text-[10px] text-muted-foreground">{stamp}</p>
        </div>
        <div className="flex gap-2 text-xs tabular-nums">
          <div className="text-right">
            <span className="block text-[10px] text-muted-foreground">Document</span>
            <span className="block font-semibold">{report.document_quality}</span>
          </div>
          <div className="text-right">
            <span className="block text-[10px] text-muted-foreground">Coverage</span>
            <span className="block font-semibold">{report.job_coverage}</span>
          </div>
          <div className="text-right">
            <span className="block text-[10px] text-muted-foreground">Evidence</span>
            <span className="block font-semibold">{report.evidence_alignment}</span>
          </div>
        </div>
      </div>
    </div>
  );
}