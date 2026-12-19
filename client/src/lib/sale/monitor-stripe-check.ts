import "server-only";

// Stripe watcher, admin side. The iht-monitor Cloudflare Worker lists recent
// successful payments with its own read-only Stripe key and asks here whether
// admin knows each one. Read-only: this never writes to Firestore.

import { adminDb } from "@/lib/firebase-admin-db";
import { classifyStripePayment, type StripeCheckResult } from "./monitor-stripe-classify";

export interface StripeCheckInput {
  /** PaymentIntent id (pi_…). */
  id: string;
  /** metadata.stripe_payment_doc_id, set on installment Checkout payments. */
  docId?: string | null;
}

export const MAX_STRIPE_CHECKS = 50;

export async function checkStripePayments(
  inputs: StripeCheckInput[],
): Promise<Record<string, StripeCheckResult>> {
  const db = adminDb();
  const out: Record<string, StripeCheckResult> = {};
  await Promise.all(
    inputs.slice(0, MAX_STRIPE_CHECKS).map(async ({ id, docId }) => {
      const byIntent = await db
        .collection("stripePayments")
        .where("payment.stripeIntentId", "==", id)
        .limit(1)
        .get();
      if (!byIntent.empty) {
        const d = byIntent.docs[0];
        out[id] = classifyStripePayment({ id: d.id, data: d.data() });
        return;
      }
      if (docId) {
        const snap = await db.collection("stripePayments").doc(docId).get();
        if (snap.exists) {
          out[id] = classifyStripePayment({ id: snap.id, data: snap.data() ?? {} });
          return;
        }
      }
      out[id] = classifyStripePayment(null);
    }),
  );
  return out;
}
