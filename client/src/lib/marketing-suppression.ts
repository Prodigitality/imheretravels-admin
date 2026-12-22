import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin-db";
import { portalRecordUnsubscribe } from "@/lib/portal-internal";

/**
 * The shared marketing suppression list, `suppressions/{sha256(email)}`
 * (owned by the customer portal; doc 02). Every IHT marketing sender honours
 * `marketingEmail.suppressed`, and every unsubscribe lands there, whichever
 * email it came from. Keyed by a hash so it outlives a deleted account.
 */
export const suppressionId = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/**
 * An abandoned-booking follow-up's unsubscribe link was used. The portal
 * records it (suppression, plus withdrawing a portal account's consent).
 * When the portal can't be reached or isn't configured (no production portal
 * yet), the suppression is written here so the address is still on the list.
 */
export async function propagateUnsubscribe(email: string): Promise<"portal" | "direct" | "already"> {
  const portal = await portalRecordUnsubscribe(email);
  if (portal.ok) return "portal";
  console.warn("[unsubscribe] portal not told; writing the suppression directly:", portal.error);

  const db = adminDb();
  const ref = db.collection("suppressions").doc(suppressionId(email));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.get("marketingEmail.suppressed") === true) return "already" as const;
    tx.set(
      ref,
      { marketingEmail: { suppressed: true, reason: "unsubscribed", source: "admin_follow_up", updatedAt: FieldValue.serverTimestamp() } },
      { merge: true },
    );
    tx.create(db.collection("auditLogs").doc(), {
      actorType: "system",
      actorId: "admin_follow_up",
      action: "marketing.suppressed",
      targetType: "suppression",
      targetId: ref.id,
      reasonCode: "unsubscribed",
      correlationId: randomUUID(),
      createdAt: FieldValue.serverTimestamp(),
    });
    return "direct" as const;
  });
}
