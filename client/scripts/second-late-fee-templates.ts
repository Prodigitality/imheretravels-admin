#!/usr/bin/env tsx
/**
 * Email templates for the second late fee (T&C §9, approved Dec 2026).
 *
 * 1. Creates/updates `emailTemplates/secondLateFeeNotice` ("Second Late Fee
 *    Notice") from functions/emails/secondLateFeeNotice.html. The nightly
 *    checker and Process Now charge NO second fee while this template is
 *    missing or inactive.
 *
 * 2. Patches every "Late Fee Notice" template so the FIRST notice tells
 *    bookings on the second-fee policy what happens next, instead of "one-time
 *    fee" and "cancelled within 3 days". Both changes sit behind
 *    `{% if secondLateFeeDays %}`, which the senders set only for bookings on
 *    the policy; everyone else gets the current wording unchanged. Surgical:
 *    the repo copy of that template has drifted from the live one.
 *      - "a one-time late fee of 3% … {{ graceDays }} days …" (only where
 *        migration 078 added it — prod, not dev)
 *      - "Kindly note that if the outstanding payment remains unsettled within
 *        3 days from this notice …" (required)
 *
 * Idempotent (marker comment). Dry run by default.
 *
 *   npx tsx scripts/second-late-fee-templates.ts --dev            # dry run
 *   npx tsx scripts/second-late-fee-templates.ts --dev --apply
 *   npx tsx scripts/second-late-fee-templates.ts --dev --rollback <backup.json>
 *
 * --apply writes rollback-second-late-fee-templates-<project>-<time>.json next
 * to this script (gitignored). Don't commit it.
 */

import path from "path";
import { readFileSync, writeFileSync } from "fs";
import admin from "firebase-admin";
import { initFirestore, targetFromArgv } from "./lib/firebase-target";
import { patchFirstNotice } from "./lib/second-late-fee-patch";

const APPLY = process.argv.includes("--apply");
const rollbackIdx = process.argv.indexOf("--rollback");
const ROLLBACK_FILE = rollbackIdx > -1 ? process.argv[rollbackIdx + 1] : null;

const { db, projectId } = initFirestore(targetFromArgv());

const SECOND_DOC_ID = "secondLateFeeNotice";
const SECOND_NAME = "Second Late Fee Notice";
const SECOND_SUBJECT =
  "Second Late Fee Applied to {{ paymentTerm }} – Booking {{ bookingCode }}";
const FIRST_NAME = "Late Fee Notice";

const SECOND_VARIABLES: [string, string, string][] = [
  ["fullName", "string", "Recipient full name"],
  ["paymentTerm", "string", "Instalment term label (P1-P4)"],
  ["bookingCode", "string", "Booking reference code"],
  ["tourPackageName", "string", "Tour package name"],
  ["originalAmount", "string", "Instalment amount"],
  ["dueDate", "string", "Instalment due date"],
  ["daysOverdue", "number", "Number of overdue days"],
  ["firstLateFeeAmount", "string", "First late fee on this instalment"],
  ["lateFeeAmount", "string", "Second late fee (this notice)"],
  ["totalLateFeeAmount", "string", "Both late fees on this instalment"],
  ["updatedRemainingBalance", "string", "Updated booking remaining balance"],
  ["secondLateFeeDays", "number", "Days after the due date the second fee applies (14)"],
  ["cancelAfterDays", "number", "Days after this notice the booking may be cancelled (3)"],
  ["bookingStatusUrl", "string", "Public booking status URL"],
];

// ── Run ─────────────────────────────────────────────────────────────────────

type Backup = {
  projectId: string;
  secondTemplate: Record<string, unknown> | null; // null = did not exist
  firstNotices: Record<string, string>; // doc id → previous content
};

async function rollback(file: string) {
  const backup = JSON.parse(readFileSync(file, "utf8")) as Backup;
  if (backup.projectId !== projectId) {
    throw new Error(`Backup is for ${backup.projectId}, target is ${projectId}.`);
  }
  console.log(`Rolling back on ${projectId} from ${file}`);
  const ref = db.collection("emailTemplates").doc(SECOND_DOC_ID);
  if (backup.secondTemplate === null) {
    await ref.delete();
    console.log(`  deleted ${SECOND_DOC_ID}`);
  } else {
    await ref.set(backup.secondTemplate);
    console.log(`  restored ${SECOND_DOC_ID}`);
  }
  for (const [id, content] of Object.entries(backup.firstNotices)) {
    await db.collection("emailTemplates").doc(id).update({ content });
    console.log(`  restored ${id}`);
  }
}

async function main() {
  if (ROLLBACK_FILE) return rollback(ROLLBACK_FILE);

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} on ${projectId}\n`);
  const backup: Backup = { projectId, secondTemplate: null, firstNotices: {} };

  // 1. Second Late Fee Notice
  const html = readFileSync(
    path.resolve(__dirname, "..", "functions", "emails", "secondLateFeeNotice.html"),
    "utf8",
  );
  const secondRef = db.collection("emailTemplates").doc(SECOND_DOC_ID);
  const existing = await secondRef.get();
  backup.secondTemplate = existing.exists ? (existing.data() ?? null) : null;
  const sameNameElsewhere = (
    await db.collection("emailTemplates").where("name", "==", SECOND_NAME).get()
  ).docs.filter((d) => d.id !== SECOND_DOC_ID);
  if (sameNameElsewhere.length) {
    console.warn(
      `  ⚠ other "${SECOND_NAME}" docs exist (${sameNameElsewhere.map((d) => d.id).join(", ")}); the senders use the first ACTIVE one.`,
    );
  }
  const now = admin.firestore.Timestamp.now();
  const secondDoc = {
    name: SECOND_NAME,
    subject: SECOND_SUBJECT,
    content: html,
    status: "active",
    variables: SECOND_VARIABLES.map(([name]) => name),
    variableDefinitions: SECOND_VARIABLES.map(([name, type, description], i) => ({
      id: String(i + 1),
      name,
      type,
      description,
    })),
    bccGroups: [],
    metadata: {
      createdAt: (backup.secondTemplate?.metadata as any)?.createdAt ?? now,
      updatedAt: now,
      usedCount: (backup.secondTemplate?.metadata as any)?.usedCount ?? 0,
      createdBy: "system",
    },
    migratedBy: "second-late-fee-templates",
  };
  console.log(
    `${SECOND_DOC_ID}: ${existing.exists ? "update" : "create"} (${html.length} chars)`,
  );

  // 2. Late Fee Notice patches
  const firstDocs = (
    await db.collection("emailTemplates").where("name", "==", FIRST_NAME).get()
  ).docs;
  if (firstDocs.length === 0) throw new Error(`No "${FIRST_NAME}" template found.`);
  const patches: { id: string; content: string }[] = [];
  for (const d of firstDocs) {
    const content = String(d.data().content || "");
    const result = patchFirstNotice(content);
    if (result.content === content) {
      console.log(`${d.id} (${d.data().status}): already patched — skipped`);
      continue;
    }
    console.log(
      `${d.id} (${d.data().status}): cancellation sentence patched; "one-time" sentence ${
        result.oneTime ? "patched" : "not present — left alone"
      }`,
    );
    backup.firstNotices[d.id] = content;
    patches.push({ id: d.id, content: result.content });
  }

  if (!APPLY) {
    console.log("\nDry run — nothing written. Re-run with --apply.");
    return;
  }

  const file = path.join(
    __dirname,
    `rollback-second-late-fee-templates-${projectId}-${Date.now()}.json`,
  );
  writeFileSync(file, JSON.stringify(backup, null, 2));

  await secondRef.set(secondDoc);
  for (const p of patches) {
    await db
      .collection("emailTemplates")
      .doc(p.id)
      .update({ content: p.content, "metadata.updatedAt": now });
  }
  console.log(
    `\nDone.\nBackup: ${file}\nUndo:   npx tsx scripts/second-late-fee-templates.ts --${
      projectId.endsWith("-dev") ? "dev" : "prod"
    } --rollback "${file}"`,
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
