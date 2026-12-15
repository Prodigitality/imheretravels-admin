import { NextRequest, NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { requireStaff } from "@/lib/require-staff";
import { adminDb } from "@/lib/firebase-admin-db";
import { revalidateWww } from "@/lib/revalidate-www";
import {
  SITE_CONTENT_COLLECTION,
  TERMS_DOC_ID,
  TERMS_VERSIONS_SUBCOLLECTION,
  TERMS_WWW_PATH,
  parseTermsContent,
  type TermsContent,
  type TermsVersion,
} from "@/lib/site-content/terms";
import { TERMS_SEED } from "@/lib/site-content/terms-seed";

export const runtime = "nodejs";

const VERSIONS_RETURNED = 25;

function iso(value: unknown): string | null {
  return value instanceof Timestamp ? value.toDate().toISOString() : null;
}

function termsRef() {
  return adminDb().collection(SITE_CONTENT_COLLECTION).doc(TERMS_DOC_ID);
}

function pickContent(data: FirebaseFirestore.DocumentData): TermsContent {
  return {
    lastUpdated: String(data.lastUpdated ?? ""),
    intro: Array.isArray(data.intro) ? data.intro : [],
    sections: Array.isArray(data.sections) ? data.sections : [],
  };
}

/**
 * GET /api/site-content/terms — the live T&C plus recent versions.
 * When nothing has been published from the CMS yet, returns the text www
 * currently shows (TERMS_SEED) with `published: false`.
 */
export async function GET(request: NextRequest) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }

  try {
    const [snap, versionsSnap] = await Promise.all([
      termsRef().get(),
      termsRef()
        .collection(TERMS_VERSIONS_SUBCOLLECTION)
        .orderBy("replacedAt", "desc")
        .limit(VERSIONS_RETURNED)
        .get(),
    ]);

    const data = snap.data();
    const versions: TermsVersion[] = versionsSnap.docs.map((d) => {
      const v = d.data();
      return {
        id: d.id,
        publishedAt: iso(v.publishedAt),
        publishedBy: v.publishedBy ?? null,
        replacedAt: iso(v.replacedAt),
        ...pickContent(v),
      };
    });

    return NextResponse.json({
      success: true,
      published: !!data,
      terms: data ? pickContent(data) : TERMS_SEED,
      publishedAt: data ? iso(data.publishedAt) : null,
      publishedBy: data?.publishedBy ?? null,
      versions,
    });
  } catch (error) {
    console.error("Error loading terms:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load Terms & Conditions" },
      { status: 500 },
    );
  }
}

/**
 * PUT /api/site-content/terms — publish new T&C (admins only).
 * Body: { terms: TermsContent, basePublishedAt: string | null }
 * `basePublishedAt` is the publishedAt the editor loaded; if someone published
 * since, the request is refused (409) instead of silently overwriting them.
 */
export async function PUT(request: NextRequest) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }
  if (staff.role !== "admin") {
    return NextResponse.json(
      { success: false, error: "Only admins can publish the Terms & Conditions" },
      { status: 403 },
    );
  }

  let terms: TermsContent;
  let basePublishedAt: string | null;
  try {
    const body = await request.json();
    terms = parseTermsContent(body?.terms);
    basePublishedAt = typeof body?.basePublishedAt === "string" ? body.basePublishedAt : null;
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Invalid content" },
      { status: 400 },
    );
  }

  try {
    const db = adminDb();
    const userSnap = await db.collection("users").doc(staff.uid).get();
    const u = userSnap.data() ?? {};
    const publishedBy =
      [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || staff.uid;

    await db.runTransaction(async (tx) => {
      const ref = termsRef();
      const current = await tx.get(ref);
      const currentData = current.data();
      const currentPublishedAt = currentData ? iso(currentData.publishedAt) : null;
      if (currentPublishedAt !== basePublishedAt) {
        throw Object.assign(new Error("conflict"), { conflict: true });
      }
      if (currentData) {
        tx.create(ref.collection(TERMS_VERSIONS_SUBCOLLECTION).doc(), {
          ...pickContent(currentData),
          publishedAt: currentData.publishedAt ?? null,
          publishedBy: currentData.publishedBy ?? null,
          replacedAt: FieldValue.serverTimestamp(),
        });
      }
      tx.set(ref, {
        ...terms,
        publishedAt: FieldValue.serverTimestamp(),
        publishedBy,
        publishedByUid: staff.uid,
      });
    });

    await revalidateWww({ paths: [TERMS_WWW_PATH] });

    return NextResponse.json({ success: true });
  } catch (error) {
    if ((error as { conflict?: boolean })?.conflict) {
      return NextResponse.json(
        {
          success: false,
          error: "Someone published the Terms & Conditions while you were editing. Reload to see their version.",
        },
        { status: 409 },
      );
    }
    console.error("Error publishing terms:", error);
    return NextResponse.json(
      { success: false, error: "Failed to publish Terms & Conditions" },
      { status: 500 },
    );
  }
}
