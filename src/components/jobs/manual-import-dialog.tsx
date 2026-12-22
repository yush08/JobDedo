"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FilePlus2, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MANUAL_IMPORT_SOURCES,
  isManualImportSource,
} from "@/features/discovery/manual-import";
import { useDemoMode, DEMO_DISABLED_LABEL } from "@/components/layout/demo-mode";

/**
 * Manual + public-URL job import.
 *
 * Two legitimate paths, no scraping:
 *   1. Import from URL — for open public pages (company sites etc.), JobDedo
 *      reads the page's schema.org JobPosting JSON-LD (the data publishers embed
 *      for Google for Jobs) and pre-fills the form. Platforms whose Terms of
 *      Service forbid automated access (LinkedIn, Naukri, Internshala, Unstop,
 *      Indeed) are never fetched — the form explains that and you paste instead.
 *   2. Paste — you paste a listing you are already viewing; JobDedo normalises
 *      that user-provided content with the source recorded.
 */
const EMPTY = {
  original_url: "",
  title: "",
  company: "",
  location_text: "",
  application_url: "",
  description: "",
};

export function ManualImportDialog() {
  const router = useRouter();
  const demo = useDemoMode();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [source, setSource] = useState<string>("linkedin");
  const [fields, setFields] = useState(EMPTY);

  function setField(name: keyof typeof EMPTY, value: string) {
    setFields((prev) => ({ ...prev, [name]: value }));
  }

  async function onFetchFromUrl() {
    const url = fields.original_url.trim();
    if (!url) {
      toast.error("Enter a listing URL first.");
      return;
    }
    setFetching(true);
    try {
      const response = await fetch("/api/v1/jobs/import/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const json = await response.json();
      if (!response.ok) {
        // 422 → understood but not auto-importable (blocked host / no data).
        toast.info("Couldn't auto-import — paste the details", {
          description: json?.error?.message ?? "Paste the listing content below.",
        });
        const detectedKey = json?.error?.details?.source_key;
        if (typeof detectedKey === "string" && isManualImportSource(detectedKey)) {
          setSource(detectedKey);
        }
        return;
      }
      const f = json.data.fields as Partial<typeof EMPTY> & {
        salary_min?: number | null;
      };
      setFields((prev) => ({
        ...prev,
        title: f.title || prev.title,
        company: f.company || prev.company,
        location_text: f.location_text || prev.location_text,
        application_url: f.application_url || prev.application_url,
        description: f.description || prev.description,
      }));
      const detectedKey = json.data.source_key;
      if (typeof detectedKey === "string" && isManualImportSource(detectedKey)) {
        setSource(detectedKey);
      } else {
        setSource("other");
      }
      toast.success("Imported from URL", {
        description: "Review the pre-filled details below, then import.",
      });
    } catch {
      toast.error("Couldn't reach the import endpoint.");
    } finally {
      setFetching(false);
    }
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = {
      source,
      original_url: fields.original_url.trim(),
      title: fields.title.trim(),
      company: fields.company.trim(),
      location_text: fields.location_text.trim(),
      application_url: fields.application_url.trim(),
      description: fields.description.trim(),
    };

    setSubmitting(true);
    try {
      const response = await fetch("/api/v1/jobs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await response.json();
      if (!response.ok) {
        toast.error("Could not import this listing", {
          description: json?.error?.message ?? "Please check the URL and description.",
        });
        return;
      }
      toast.success(json.data.created ? "Listing imported" : "Listing updated", {
        description: json.data.created
          ? "It now appears in your discovered jobs, ready for verification and matching."
          : "You had already imported this listing — its details were refreshed.",
      });
      setOpen(false);
      setFields(EMPTY);
      router.refresh();
    } catch {
      toast.error("Could not reach the import endpoint.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next: boolean) => !demo && setOpen(next)}>
      <DialogTrigger
        disabled={demo}
        render={
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={demo}
            title={demo ? DEMO_DISABLED_LABEL : undefined}
          />
        }
      >
        <FilePlus2 className="size-4" aria-hidden />
        Import a listing
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import a job</DialogTitle>
          <DialogDescription>
            Import a public URL (JobDedo reads the page&apos;s structured JobPosting data where the
            site permits it), or paste a listing from LinkedIn, Internshala, Unstop, Naukri, Indeed
            or any company site. These platforms are never scraped — JobDedo only normalises what
            you provide or what a page publishes for aggregators.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="mi-source">Source</Label>
            <Select
              value={source}
              onValueChange={(value) => {
                if (value) setSource(value);
              }}
            >
              <SelectTrigger id="mi-source">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUAL_IMPORT_SOURCES.map((s) => (
                  <SelectItem key={s.key} value={s.key}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mi-url">Listing URL</Label>
            <div className="flex gap-2">
              <Input
                id="mi-url"
                name="original_url"
                type="url"
                required
                value={fields.original_url}
                onChange={(e) => setField("original_url", e.target.value)}
                placeholder="https://careers.example.com/jobs/123"
              />
              <Button
                type="button"
                variant="outline"
                onClick={onFetchFromUrl}
                disabled={fetching || !fields.original_url.trim()}
                className="shrink-0 gap-1.5"
              >
                {fetching ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
                {fetching ? "Fetching…" : "Fetch"}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Fetch works on open pages that publish structured job data (company sites, Unstop
              job/internship pages). For LinkedIn, Naukri, Internshala and Indeed, paste the
              details below instead.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mi-title">Job title</Label>
              <Input
                id="mi-title"
                name="title"
                required
                value={fields.title}
                onChange={(e) => setField("title", e.target.value)}
                placeholder="Data Analyst Intern"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mi-company">Company</Label>
              <Input
                id="mi-company"
                name="company"
                required
                value={fields.company}
                onChange={(e) => setField("company", e.target.value)}
                placeholder="Acme Analytics"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mi-location">Location (optional)</Label>
              <Input
                id="mi-location"
                name="location_text"
                value={fields.location_text}
                onChange={(e) => setField("location_text", e.target.value)}
                placeholder="Bengaluru, India"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mi-apply">Application URL (optional)</Label>
              <Input
                id="mi-apply"
                name="application_url"
                type="url"
                value={fields.application_url}
                onChange={(e) => setField("application_url", e.target.value)}
                placeholder="https://…"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mi-desc">Job description</Label>
            <Textarea
              id="mi-desc"
              name="description"
              required
              rows={8}
              value={fields.description}
              onChange={(e) => setField("description", e.target.value)}
              placeholder="Paste the full job description here. Skills, role and work model are inferred only from this text."
            />
          </div>

          <DialogFooter>
            <Button type="submit" disabled={submitting} className="gap-1.5">
              {submitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {submitting ? "Importing…" : "Import listing"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
