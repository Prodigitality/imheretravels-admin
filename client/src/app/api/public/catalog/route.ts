import { collection, db, getDocs } from "@/lib/server-firestore";
import { mapPaymentTermDoc, mapTourPackageDoc, sortPaymentTerms } from "@/lib/reservation-catalog";

/**
 * Public: the reservation form's tour and payment-term catalog, trimmed to the
 * fields the form uses. The raw tourPackages docs (itineraries, price history,
 * migration notes) are ~700 KB, which made the form slow to open on mobile
 * data; this is a few dozen KB and cached at the edge for a minute.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [tourSnap, termSnap] = await Promise.all([
      getDocs(collection(db, "tourPackages")),
      getDocs(collection(db, "paymentTerms")),
    ]);
    const tourPackages = tourSnap.docs.map((d) => mapTourPackageDoc(d.id, d.data()));
    const paymentTerms = sortPaymentTerms(
      termSnap.docs.map((d) => mapPaymentTermDoc(d.id, d.data())),
    );
    return Response.json(
      { tourPackages, paymentTerms },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60" } },
    );
  } catch (e) {
    console.error("catalog error", e);
    return Response.json({ error: "catalog_unavailable" }, { status: 500 });
  }
}
