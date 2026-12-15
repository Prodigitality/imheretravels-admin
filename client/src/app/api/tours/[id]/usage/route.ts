import { requireStaff } from "@/lib/require-staff";
import { adminDb } from "@/lib/firebase-admin-db";
import { NextRequest, NextResponse } from "next/server";
import type { DocumentData, QueryDocumentSnapshot } from "firebase-admin/firestore";

/**
 * GET /api/tours/[id]/usage - What deleting this tour would affect.
 *
 * Backs the delete confirmation in the Tours list. Deleting a tour removes only
 * its tourPackages doc: bookings and reviews stay. But the website's review
 * form only offers tours that still exist, so travellers on a deleted tour can
 * no longer leave a review (www lib/booking-verify.ts). The dialog shows these
 * counts so the admin knows that before confirming.
 *
 * Booking matching mirrors www `bookingMatchesTour`: a booking's tourId is
 * decisive; bookings without one fall back to tour code, then tour name.
 */

const normalize = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Same buckets as www lib/booking-status.ts. */
function isCancelled(status: unknown): boolean {
  const s = typeof status === "string" ? status.toLowerCase() : "";
  return !s.includes("confirmed") && s.includes("cancelled");
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }

  try {
    const { id } = await params;
    const db = adminDb();
    const tourSnap = await db.collection("tourPackages").doc(id).get();
    if (!tourSnap.exists) {
      return NextResponse.json({ success: false, error: "Tour not found" }, { status: 404 });
    }
    const tour = tourSnap.data() ?? {};
    const code = typeof tour.tourCode === "string" ? tour.tourCode.trim() : "";
    const name = typeof tour.name === "string" ? tour.name.trim() : "";
    const slug = typeof tour.slug === "string" ? tour.slug.trim() : "";

    const bookingsCol = db.collection("bookings");
    const reviewsCol = db.collection("tourReviews");
    // A main tour also owns the bookings and reviews of tours merged into it
    // (src/lib/tour-merge.ts): count them as one trip.
    const identities: { id: string; code: string; name: string; slug: string }[] = [
      { id, code, name, slug },
      ...(Array.isArray(tour.mergedTours) ? tour.mergedTours : []).map((m: any) => ({
        id: String(m?.id ?? ""),
        code: String(m?.tourCode ?? "").trim(),
        name: String(m?.name ?? "").trim(),
        slug: String(m?.slug ?? "").trim(),
      })),
    ].filter((t) => t.id);
    const ids = new Set(identities.map((t) => t.id));

    const [bookingSnaps, reviewSnaps] = await Promise.all([
      Promise.all(
        identities.flatMap((t) => [
          bookingsCol.where("tourId", "==", t.id).get(),
          t.code && normalize(t.code) !== "xxx"
            ? bookingsCol.where("tourCode", "==", t.code).get()
            : null,
          t.name ? bookingsCol.where("tourPackageName", "==", t.name).get() : null,
        ]),
      ),
      Promise.all(
        identities.flatMap((t) => [
          reviewsCol.where("tourId", "==", t.id).get(),
          t.slug ? reviewsCol.where("tourSlug", "==", t.slug).get() : null,
        ]),
      ),
    ]);

    const bookings = new Map<string, DocumentData>();
    for (const snap of bookingSnaps) {
      snap?.docs.forEach((d: QueryDocumentSnapshot) => {
        const b = d.data();
        const bTourId = String(b.tourId ?? "").trim();
        // A booking linked to another tour by id is not this tour's.
        if (bTourId && !ids.has(bTourId)) return;
        bookings.set(d.id, b);
      });
    }

    const reviews = new Map<string, DocumentData>();
    for (const snap of reviewSnaps) {
      snap?.docs.forEach((d: QueryDocumentSnapshot) => {
        const r = d.data();
        const rTourId = String(r.tourId ?? "").trim();
        if (rTourId && !ids.has(rTourId)) return;
        reviews.set(d.id, r);
      });
    }
    const reviewedBookingIds = new Set(
      [...reviews.values()].map((r) => String(r.bookingId ?? "")).filter(Boolean),
    );

    let active = 0;
    let canStillReview = 0;
    for (const [docId, b] of bookings) {
      if (isCancelled(b.bookingStatus)) continue;
      active++;
      const bookingId = String(b.bookingId ?? docId);
      if (!reviewedBookingIds.has(bookingId) && !reviewedBookingIds.has(docId)) {
        canStillReview++;
      }
    }

    const published = [...reviews.values()].filter((r) => r.status === "published").length;

    return NextResponse.json({
      success: true,
      usage: {
        bookings: { total: bookings.size, active, canStillReview },
        reviews: { total: reviews.size, published },
      },
    });
  } catch (error) {
    console.error("Error checking tour usage:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to check tour usage",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
