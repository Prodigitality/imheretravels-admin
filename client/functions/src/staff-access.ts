/**
 * Who may call a staff-only callable: a signed-in user whose `users/{uid}` doc
 * is approved with role "admin" or "agent". Approved "viewer"s (read-only, see
 * client/src/lib/viewer-access.ts) are refused. Same rule as
 * client/src/lib/require-staff.ts without `allowViewer`.
 *
 * Pure (no Firebase imports) so it can be tested without an app. The caller
 * loads the users doc and turns a denial into an HttpsError.
 */

export type StaffAccessDenial = {
  code: "unauthenticated" | "permission-denied";
  message: string;
};

export function staffAccessDenial(
  uid: string | undefined | null,
  user: { role?: unknown; isApproved?: unknown } | undefined | null,
): StaffAccessDenial | null {
  if (!uid) {
    return { code: "unauthenticated", message: "Sign in to do this." };
  }
  if (user?.isApproved === true && user.role === "viewer") {
    return { code: "permission-denied", message: "Your account has read-only access." };
  }
  if (user?.isApproved !== true || (user.role !== "admin" && user.role !== "agent")) {
    return { code: "permission-denied", message: "Approved staff access required." };
  }
  return null;
}
