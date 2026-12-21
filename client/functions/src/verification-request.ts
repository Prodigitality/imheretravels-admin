/**
 * Who a verification email may go to. sendVerificationEmail used to take
 * `email` and `userId` from the caller, so anyone could send Bella's
 * "verify your admin account" email to any address and, with the token it
 * mailed them, mark any users/{uid} as email-verified through verifyEmail.
 *
 * Now the caller must be signed in, may only ask for their own account, and
 * the email always goes to the address on their Firebase Auth account.
 * Pure (no Firebase imports) so it can be tested without an app.
 */

export type VerificationAuth = {
  uid: string;
  token: { email?: string };
} | undefined | null;

export type VerificationRecipient =
  | { ok: true; uid: string; email: string }
  | { ok: false; code: "unauthenticated" | "permission-denied" | "failed-precondition"; message: string };

export function verificationRecipient(
  auth: VerificationAuth,
  data: { userId?: unknown } | undefined | null,
): VerificationRecipient {
  if (!auth?.uid) {
    return { ok: false, code: "unauthenticated", message: "Sign in to verify your email." };
  }
  if (data?.userId !== undefined && data.userId !== auth.uid) {
    return { ok: false, code: "permission-denied", message: "You can only verify your own email." };
  }
  const email = auth.token?.email?.trim();
  if (!email) {
    return { ok: false, code: "failed-precondition", message: "Your account has no email address." };
  }
  return { ok: true, uid: auth.uid, email };
}

/** For caller-supplied text dropped into an HTML email template. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
