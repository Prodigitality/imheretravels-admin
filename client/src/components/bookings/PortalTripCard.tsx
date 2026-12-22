"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, FileCheck2, Link2, Loader2, Pencil, ShieldCheck, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { staffFetch } from "@/lib/staff-fetch";
import { isEditableKey, reminderLabel, type FieldDraft } from "@/lib/portal-trip-logic";
import type { PortalTrip } from "@/types/portal-trip";
import PortalFieldEditor from "./PortalFieldEditor";

const COMPLETION: Record<PortalTrip["completion"], { label: string; className: string }> = {
  ready: { label: "Ready", className: "bg-green-100 text-green-800" },
  in_progress: { label: "In progress", className: "bg-amber-100 text-amber-800" },
  not_started: { label: "Not started", className: "bg-muted text-muted-foreground" },
};

const SOURCE: Record<string, string> = { travel_profile: "from Travel Profile", profile: "from profile", booking: "from booking", staff: "added by staff", form: "from the Google Form" };

/** The portal's limits (portal lib/documents): 4 MB, long side 2400 px. */
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_EDGE = 2400;

/** A PDF as it is; a photo shrunk to a JPEG under 4 MB (as the portal's own form does). */
async function prepare(file: File): Promise<Blob> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error("That PDF is over 4 MB. Use a photo or a scan of the page instead.");
    return file;
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("Couldn't open that image. Use a JPG, PNG or PDF.");
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q));
    if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error("That image is too big even after shrinking. Try another scan.");
}

const fmt = (iso: string | null, withTime = false) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
        timeZone: iso.length === 10 ? "UTC" : undefined,
      })
    : "—";

/**
 * Portal Trip Requirements for one booking (portal Phase 3b, slice 5):
 * what the traveller has given, the passport copy (each view logged),
 * the guest link and the reminders. Staff can also fill the details in for
 * the traveller and upload their passport (slice 5f); the portal validates and
 * logs every change against the staff member.
 */
export default function PortalTripCard({ bookingId }: { bookingId: string }) {
  const [data, setData] = useState<PortalTrip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [passportError, setPassportError] = useState<string | null>(null);
  // Viewers (read-only role) get 403: no card at all (05 L4: admin and ops only).
  const [hidden, setHidden] = useState(false);
  const [reload, setReload] = useState(0);
  const [linkBusy, setLinkBusy] = useState<"issue" | "revoke" | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  /** A new link, shown once: the portal keeps only its hash. */
  const [newLink, setNewLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    staffFetch(`/api/bookings/${encodeURIComponent(bookingId)}/portal`)
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.status === 403) return setHidden(true);
        if (!res.ok || !body?.success) setError(body?.error ?? "Couldn't load portal details");
        else setData(body.data as PortalTrip);
      })
      .catch(() => live && setError("Couldn't load portal details"));
    return () => {
      live = false;
    };
  }, [bookingId, reload]);

  // A different booking starts clean.
  useEffect(() => {
    setData(null);
    setNewLink(null);
    setLinkError(null);
    setConfirmRevoke(false);
    setEditing(false);
    setUploadError(null);
    setSubmitError(null);
  }, [bookingId]);

  const base = `/api/bookings/${encodeURIComponent(bookingId)}/portal`;

  /** Save one field; the error to show under it, or null. */
  async function saveField(draft: FieldDraft): Promise<string | null> {
    try {
      const res = await staffFetch(`${base}/requirements`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", field: draft }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) return body?.error ?? "The portal refused the change";
      setReload((n) => n + 1);
      return null;
    } catch {
      return "Couldn't save. Check your connection and try again";
    }
  }

  async function submitForTraveller() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await staffFetch(`${base}/requirements`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "submit" }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "The portal refused the request");
      setReload((n) => n + 1);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "The portal refused the request");
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadPassport(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.set("file", await prepare(file), "passport");
      const res = await staffFetch(`${base}/passport-upload`, { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "The portal refused the file");
      setReload((n) => n + 1);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "The portal refused the file");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function guestLink(action: "issue" | "revoke") {
    setLinkBusy(action);
    setLinkError(null);
    setCopied(false);
    try {
      const res = await staffFetch(`/api/bookings/${encodeURIComponent(bookingId)}/portal/guest-link`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "The portal refused the request");
      setNewLink(action === "issue" ? { url: body.url, expiresAt: body.expiresAt } : null);
      setConfirmRevoke(false);
      setReload((n) => n + 1);
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : "The portal refused the request");
    } finally {
      setLinkBusy(null);
    }
  }

  async function copyLink() {
    if (!newLink) return;
    await navigator.clipboard.writeText(newLink.url).then(
      () => setCopied(true),
      () => setLinkError("Couldn't copy: select the link and copy it by hand"),
    );
  }

  async function viewPassport() {
    setOpening(true);
    setPassportError(null);
    // Open the tab now (a later window.open after await is blocked as a pop-up).
    const tab = window.open("about:blank", "_blank");
    try {
      const res = await staffFetch(`/api/bookings/${encodeURIComponent(bookingId)}/portal/passport`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "Could not open the passport");
      if (tab) {
        tab.opener = null;
        tab.location.href = body.url;
      } else window.location.assign(body.url);
    } catch (e) {
      tab?.close();
      setPassportError(e instanceof Error ? e.message : "Could not open the passport");
    } finally {
      setOpening(false);
    }
  }

  if (hidden) return null;
  return (
    <Card className="bg-background shadow-sm" data-testid="portal-trip-card">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm sm:text-base">
          <ShieldCheck className="h-4 w-4 text-crimson-red" />
          Portal: Trip Requirements
          {data && <Badge className={`border-0 ${COMPLETION[data.completion].className}`}>{COMPLETION[data.completion].label}</Badge>}
          {data?.linkedToAccount && <Badge variant="outline">Portal account</Badge>}
          {data?.editable && (
            <Button size="sm" variant={editing ? "default" : "outline"} className="ml-auto" onClick={() => setEditing((e) => !e)}>
              {!editing && <Pencil className="mr-1 h-4 w-4" />}
              {editing ? "Done" : "Edit details"}
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!data && !error && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        )}
        {error && <p className="text-red-700">{error}</p>}
        {data && (
          <>
            <p className="text-muted-foreground">
              Due {fmt(data.dueDate)}
              {data.submittedAt && <> · submitted {fmt(data.submittedAt, true)}</>}
              {data.updatedAt && <> · last change {fmt(data.updatedAt, true)}</>}
            </p>

            {editing && (
              <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
                You&apos;re filling this in for the traveller. Each field saves on its own and shows in their portal as
                &ldquo;Added by ImHereTravels&rdquo;. Every change is logged with your name.
              </p>
            )}

            {editing ? (
              <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                {data.fields.map((f) =>
                  isEditableKey(f.key) ? <PortalFieldEditor key={f.key} field={{ ...f, key: f.key }} onSave={saveField} /> : null,
                )}
              </div>
            ) : (
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {data.fields.map((f) => (
                  <div key={f.key}>
                    <dt className="text-xs uppercase text-muted-foreground">{f.label}</dt>
                    <dd className="font-medium break-words">
                      {f.value || <span className="text-muted-foreground">Not given</span>}
                      {f.value && f.source !== "customer" && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({SOURCE[f.source] ?? f.source}
                          {f.source === "staff" || f.source === "form" ? "" : f.confirmed ? ", confirmed" : ", not confirmed"})
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
              <div className="flex items-start gap-2">
                <FileCheck2 className="mt-0.5 h-4 w-4 text-crimson-red" />
                <div>
                  <p className="font-semibold">Passport copy</p>
                  <p className="text-muted-foreground">
                    {data.passport.state === "held" &&
                      `Uploaded ${fmt(data.passport.uploadedAt, true)}${data.passport.fromSavedCopy ? " (from their saved copy)" : ""}. Deleted on ${fmt(data.passport.deleteOn)}.`}
                    {data.passport.state === "none" && "Not uploaded yet."}
                    {data.passport.state === "deleted_after_trip" && "Deleted after the trip (retention)."}
                  </p>
                  {passportError && <p className="text-red-700">{passportError}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {data.passport.state === "held" && (
                  <Button size="sm" variant="outline" onClick={viewPassport} disabled={opening}>
                    {opening ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-1 h-4 w-4" />}
                    View passport
                  </Button>
                )}
                {editing && (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      accept="image/jpeg,image/png,application/pdf"
                      className="hidden"
                      data-testid="portal-passport-file"
                      onChange={(e) => uploadPassport(e.target.files?.[0])}
                    />
                    <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={uploading}>
                      {uploading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}
                      {data.passport.state === "held" ? "Replace passport" : "Upload passport"}
                    </Button>
                  </>
                )}
              </div>
            </div>
            {editing && (
              <p className="-mt-2 text-xs text-muted-foreground">
                JPG, PNG or PDF. Photos are shrunk to fit 4 MB. {data.passport.state === "held" && "Uploading replaces the current copy. "}
                It&apos;s deleted 30 days after the trip, like the traveller&apos;s own upload.
              </p>
            )}
            {uploadError && <p className="-mt-2 text-red-700">{uploadError}</p>}
            {data.passport.state === "held" && (
              <p className="-mt-2 text-xs text-muted-foreground">Each view is logged with your name. The link works for 5 minutes.</p>
            )}

            <div className="flex items-start gap-2">
              <Link2 className="mt-0.5 h-4 w-4 text-crimson-red" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="font-semibold">Guest link</p>
                <p className="text-muted-foreground">
                  {!data.guestLink && (data.linkedToAccount ? "None needed: they use their portal account." : "None issued.")}
                  {data.guestLink && (
                    <>
                      {data.guestLink.state === "live" ? "Live" : data.guestLink.state === "expired" ? "Expired" : "Revoked"} · issued{" "}
                      {fmt(data.guestLink.issuedAt)} by {data.guestLink.issuedBy} · expires {fmt(data.guestLink.expiresAt)} ·{" "}
                      {data.guestLink.firstOpenedAt ? `last opened ${fmt(data.guestLink.lastOpenedAt ?? data.guestLink.firstOpenedAt, true)}` : "never opened"}
                    </>
                  )}
                </p>

                {newLink && (
                  <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
                    <p className="font-semibold">New link, shown only now</p>
                    <p className="break-all font-mono text-xs" data-testid="new-guest-link">
                      {newLink.url}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={copyLink}>
                        <Copy className="mr-1 h-4 w-4" />
                        {copied ? "Copied" : "Copy link"}
                      </Button>
                      <span className="text-xs">
                        Works until {fmt(newLink.expiresAt)}. Send it only to this traveller: it opens their own details without a sign-in.
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={linkBusy !== null} onClick={() => guestLink("issue")}>
                    {linkBusy === "issue" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {data.guestLink?.state === "live" ? "Replace link" : "Create link"}
                  </Button>
                  {data.guestLink?.state === "live" &&
                    (confirmRevoke ? (
                      <>
                        <span className="text-xs">End this link now? The traveller won&apos;t be able to open it.</span>
                        <Button size="sm" variant="destructive" disabled={linkBusy !== null} onClick={() => guestLink("revoke")}>
                          {linkBusy === "revoke" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                          End link
                        </Button>
                        <Button size="sm" variant="ghost" disabled={linkBusy !== null} onClick={() => setConfirmRevoke(false)}>
                          Keep it
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={linkBusy !== null} onClick={() => setConfirmRevoke(true)}>
                        Revoke
                      </Button>
                    ))}
                </div>
                {data.guestLink?.state === "live" && !newLink && (
                  <p className="text-xs text-muted-foreground">Replacing ends the current link; the traveller keeps what they already entered.</p>
                )}
                {linkError && <p className="text-red-700">{linkError}</p>}
              </div>
            </div>

            {editing && !data.submittedAt && (
              <div className="space-y-1 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={submitForTraveller} disabled={submitting}>
                    {submitting && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    Submit for the traveller
                  </Button>
                  <span className="text-xs text-muted-foreground">Marks their details as complete, as if they&apos;d pressed Submit.</span>
                </div>
                {submitError && <p className="text-red-700">{submitError}</p>}
              </div>
            )}

            <p className="text-muted-foreground">
              Reminders sent: {data.remindersSent.length ? data.remindersSent.map(reminderLabel).join(", ") : "none"}
              {data.overdueTask && <> · overdue task {data.overdueTask.status}</>}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
