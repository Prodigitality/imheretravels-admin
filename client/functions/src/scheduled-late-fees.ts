import { onSchedule } from "firebase-functions/v2/scheduler";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import EmailTemplateService from "./email-template-service";
import GmailApiService from "./gmail-api-service";
import { buildBookingStatusUrl } from "./booking-status-url";
import {
  getLateFeeGraceDays,
  isDueDateChargeable,
  isLateFeeExempt,
  isSecondLateFeeDue,
  toFeeAmount,
  usesSecondLateFee,
  SECOND_LATE_FEE_DAYS,
  SECOND_LATE_FEE_TEMPLATE_NAME,
  SECOND_NOTICE_CANCEL_DAYS,
} from "./late-fee-policy";

if (getApps().length === 0) {
  initializeApp();
}
const db = getFirestore();

type LateFeesConfig = {
  enabled?: boolean;
  penaltyPercent?: number;
  graceDays?: number;
  chargeDueFrom?: any;
  /** Reservation-date cutoff for the second late fee; unset = off. */
  secondLateFeeFrom?: any;
  effectiveDate?: any;
};

const TERM_KEYS = ["p1", "p2", "p3", "p4"] as const;

function asDate(value: any): Date | null {
  if (!value) return null;

  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "string") {
    const parsed = new Date(value);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  if (typeof value === "object") {
    if (typeof value.toDate === "function") {
      const parsed = value.toDate();
      return parsed instanceof Date && !isNaN(parsed.getTime()) ? parsed : null;
    }

    if (typeof value.seconds === "number") {
      const parsed = new Date(value.seconds * 1000);
      return isNaN(parsed.getTime()) ? null : parsed;
    }

    if (typeof value._seconds === "number") {
      const parsed = new Date(value._seconds * 1000);
      return isNaN(parsed.getTime()) ? null : parsed;
    }
  }

  return null;
}

function parseTermDueDate(dueDateRaw: any, termIndex: number): Date | null {
  if (!dueDateRaw) return null;

  if (typeof dueDateRaw === "string" && dueDateRaw.includes(",")) {
    const parts = dueDateRaw.split(",").map((part) => part.trim());
    const partStart = termIndex * 2;
    const partEnd = partStart + 1;

    if (parts.length > partEnd) {
      const merged = `${parts[partStart]}, ${parts[partEnd]}`;
      return asDate(merged);
    }
  }

  return asDate(dueDateRaw);
}

function formatGBP(value: number): string {
  return `£${value.toFixed(2)}`;
}

function getTermLabel(termKey: string): string {
  return termKey.toUpperCase();
}

function getGmailSentUrl(messageId: string): string {
  return `https://mail.google.com/mail/u/0/#sent/${messageId}`;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Charges one instalment's second late fee (see late-fee-policy.ts) and emails
 * the Second Late Fee Notice. Re-checks every condition inside the transaction,
 * so a payment or waiver that lands mid-run wins.
 */
async function applySecondLateFee(args: {
  bookingRef: FirebaseFirestore.DocumentReference;
  bookingDocId: string;
  booking: FirebaseFirestore.DocumentData;
  termKey: (typeof TERM_KEYS)[number];
  termIndex: number;
  penaltyPercent: number;
  config: LateFeesConfig;
  template: { subject?: string; content?: string };
  gmailService: GmailApiService;
  now: Date;
}): Promise<{ applied: boolean; emailed: boolean }> {
  const { bookingRef, bookingDocId, booking, termKey, termIndex, config, now } =
    args;
  const termLabel = getTermLabel(termKey);
  const appliedAt = Timestamp.now();

  const outcome = await db.runTransaction(async (txn) => {
    const fresh = (await txn.get(bookingRef)).data() || {};
    if (isLateFeeExempt(fresh)) return null;

    const dueDate = parseTermDueDate(fresh[`${termKey}DueDate`], termIndex);
    const due = isSecondLateFeeDue({
      reservationDate: fresh.reservationDate,
      secondLateFeeFrom: config.secondLateFeeFrom,
      chargeDueFrom: config.chargeDueFrom,
      dueDate,
      datePaid: fresh[`${termKey}DatePaid`],
      termAmount: fresh[`${termKey}Amount`],
      firstPenalty: fresh[`${termKey}LateFeesPenalty`],
      firstAppliedAt: fresh[`${termKey}LateFeeAppliedAt`],
      secondAppliedAt: fresh[`${termKey}SecondLateFeeAppliedAt`],
      waivedAt: fresh[`${termKey}LateFeeWaivedAt`],
      now,
    });
    if (!due || !dueDate) return null;

    const termAmount = toFeeAmount(fresh[`${termKey}Amount`]);
    const firstFee = toFeeAmount(fresh[`${termKey}LateFeesPenalty`]);
    const secondFee = round2((termAmount * args.penaltyPercent) / 100);
    const termTotal = round2(firstFee + secondFee);
    const remaining = round2(toFeeAmount(fresh.remainingBalance) + secondFee);

    txn.update(bookingRef, {
      [`${termKey}LateFeesPenalty`]: termTotal,
      [`${termKey}SecondLateFeeAmount`]: secondFee,
      [`${termKey}SecondLateFeeAppliedAt`]: appliedAt,
      remainingBalance: remaining,
      totalLateFees: round2(toFeeAmount(fresh.totalLateFees) + secondFee),
      updatedAt: appliedAt,
    });

    return { dueDate, termAmount, firstFee, secondFee, termTotal, remaining };
  });

  if (!outcome) return { applied: false, emailed: false };
  logger.info(`Applied second late fee for booking ${bookingDocId} term ${termLabel}`);

  if (!booking.emailAddress) {
    logger.warn(
      `Second late fee applied but no recipient email for booking ${bookingDocId} term ${termLabel}`,
    );
    return { applied: true, emailed: false };
  }

  const dueDateText = outcome.dueDate.toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
  const daysOverdue = Math.max(
    0,
    Math.floor((now.getTime() - outcome.dueDate.getTime()) / 86_400_000),
  );
  const variables = {
    fullName: booking.fullName || "Customer",
    paymentTerm: termLabel,
    bookingCode: booking.bookingId || booking.bookingCode || bookingDocId,
    tourPackageName: booking.tourPackageName || "",
    originalAmount: formatGBP(outcome.termAmount),
    firstLateFeeAmount: formatGBP(outcome.firstFee),
    lateFeeAmount: formatGBP(outcome.secondFee),
    totalLateFeeAmount: formatGBP(outcome.termTotal),
    dueDate: dueDateText,
    daysOverdue,
    secondLateFeeDays: SECOND_LATE_FEE_DAYS,
    cancelAfterDays: SECOND_NOTICE_CANCEL_DAYS,
    updatedRemainingBalance: formatGBP(outcome.remaining),
    bookingStatusUrl: buildBookingStatusUrl(booking.access_token),
  };

  try {
    const sendResult = await args.gmailService.sendEmail({
      to: booking.emailAddress,
      subject: EmailTemplateService.processTemplate(
        args.template.subject ||
          "Second Late Fee Applied to {{ paymentTerm }} — Booking {{ bookingCode }}",
        variables,
      ),
      htmlContent: EmailTemplateService.processTemplate(
        args.template.content || "",
        variables,
      ),
    });
    const noticeUrl = getGmailSentUrl(sendResult.messageId);

    await bookingRef.update({
      [`${termKey}SecondLateFeeNoticeLink`]: noticeUrl,
      [`${termKey}SecondLateFeeNoticeSentAt`]: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    await db.collection("lateFeeNotices").add({
      bookingDocumentId: bookingDocId,
      bookingId: variables.bookingCode,
      paymentTerm: termLabel,
      feeNumber: 2,
      recipientName: booking.fullName || "",
      recipientEmail: booking.emailAddress || "",
      tourPackageName: booking.tourPackageName || "",
      originalAmount: outcome.termAmount,
      lateFeeAmount: outcome.secondFee,
      totalLateFeeAmount: outcome.termTotal,
      dueDate: dueDateText,
      daysOverdue,
      updatedRemainingBalance: outcome.remaining,
      status: "sent",
      sentEmailLink: noticeUrl,
      sentAt: Timestamp.now(),
      source: "daily-checker",
      createdAt: Timestamp.now(),
      lastModified: Timestamp.now(),
    });
    return { applied: true, emailed: true };
  } catch (sendError) {
    logger.error(
      `Second late fee email send failed for booking ${bookingDocId} term ${termLabel}`,
      sendError,
    );
    return { applied: true, emailed: false };
  }
}

export const applyLateFeesDaily = onSchedule(
  {
    schedule: "0 2 * * *",
    region: "asia-southeast1",
    timeZone: "Asia/Manila",
  },
  async () => {
    try {
      const configRef = db.collection("config").doc("late-fees");
      const configSnap = await configRef.get();

      if (!configSnap.exists) {
        logger.info("late-fees config is missing; skipping run");
        return;
      }

      const config = configSnap.data() as LateFeesConfig;
      const enabled = config.enabled !== false;

      if (!enabled) {
        logger.info("late-fees config is disabled; skipping run");
        return;
      }

      const effectiveDate = asDate(config.effectiveDate);
      if (!effectiveDate) {
        logger.warn("late-fees effectiveDate is invalid; skipping run");
        return;
      }

      const penaltyPercent = Number(config.penaltyPercent ?? 3);
      const now = new Date();

      const templateSnap = await db
        .collection("emailTemplates")
        .where("name", "==", "Late Fee Notice")
        .limit(5)
        .get();

      const templateDoc =
        templateSnap.docs.find((doc) => doc.data()?.status === "active") ||
        templateSnap.docs[0];

      const templateData = templateDoc?.data();
      const gmailService = new GmailApiService();

      // The second fee is only charged with its own notice: no active
      // template → no second fees this run.
      const secondTemplateSnap = await db
        .collection("emailTemplates")
        .where("name", "==", SECOND_LATE_FEE_TEMPLATE_NAME)
        .limit(5)
        .get();
      const secondTemplate =
        secondTemplateSnap.docs
          .find((doc) => doc.data()?.status === "active")
          ?.data() ?? null;
      if (config.secondLateFeeFrom && !secondTemplate) {
        logger.warn(
          `secondLateFeeFrom is set but no active "${SECOND_LATE_FEE_TEMPLATE_NAME}" template exists; second late fees skipped`,
        );
      }

      const bookingsSnap = await db
        .collection("bookings")
        .where("reservationDate", ">=", Timestamp.fromDate(effectiveDate))
        .get();

      logger.info(`Late-fee checker processing ${bookingsSnap.size} bookings`);

      let appliedCount = 0;
      let emailedCount = 0;

      for (const bookingDoc of bookingsSnap.docs) {
        const booking = bookingDoc.data();
        const bookingRef = bookingDoc.ref;

        const graceDays = getLateFeeGraceDays(
          booking.reservationDate,
          config.graceDays,
        );

        // No late fees once the tour has run (Elapsed) or the booking is
        // cancelled — there is nothing left to nudge the guest towards.
        if (isLateFeeExempt(booking)) {
          continue;
        }

        for (let index = 0; index < TERM_KEYS.length; index++) {
          const termKey = TERM_KEYS[index];
          const termLabel = getTermLabel(termKey);
          const termAmount = Number(booking[`${termKey}Amount`] || 0);
          const dueDate = parseTermDueDate(booking[`${termKey}DueDate`], index);
          const datePaid = asDate(booking[`${termKey}DatePaid`]);

          if (
            !dueDate ||
            termAmount <= 0 ||
            datePaid ||
            !isDueDateChargeable(dueDate, config.chargeDueFrom)
          ) {
            continue;
          }

          const graceCutoff = new Date(dueDate.getTime());
          graceCutoff.setDate(graceCutoff.getDate() + graceDays);

          if (now < graceCutoff) {
            continue;
          }

          const existingPenalty = Number(
            booking[`${termKey}LateFeesPenalty`] || 0,
          );
          const existingAppliedAt = booking[`${termKey}LateFeeAppliedAt`];
          const waivedAt = booking[`${termKey}LateFeeWaivedAt`];

          if (existingPenalty > 0 || existingAppliedAt || waivedAt) {
            // First fee already on (or waived) — the second fee may be due.
            if (
              secondTemplate &&
              isSecondLateFeeDue({
                reservationDate: booking.reservationDate,
                secondLateFeeFrom: config.secondLateFeeFrom,
                chargeDueFrom: config.chargeDueFrom,
                dueDate,
                datePaid,
                termAmount,
                firstPenalty: existingPenalty,
                firstAppliedAt: existingAppliedAt,
                secondAppliedAt: booking[`${termKey}SecondLateFeeAppliedAt`],
                waivedAt,
                now,
              })
            ) {
              const result = await applySecondLateFee({
                bookingRef,
                bookingDocId: bookingDoc.id,
                booking,
                termKey,
                termIndex: index,
                penaltyPercent,
                config,
                template: secondTemplate,
                gmailService,
                now,
              });
              if (result.applied) appliedCount += 1;
              if (result.emailed) emailedCount += 1;
            }
            continue;
          }

          const penaltyAmount = Number(
            ((termAmount * penaltyPercent) / 100).toFixed(2),
          );
          const remainingBalance = Number(booking.remainingBalance || 0);
          const updatedRemainingBalance = Number(
            (remainingBalance + penaltyAmount).toFixed(2),
          );
          const daysOverdue = Math.max(
            0,
            Math.floor(
              (now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24),
            ),
          );

          const bookingCode =
            booking.bookingId || booking.bookingCode || bookingDoc.id;
          const bookingStatusUrl = buildBookingStatusUrl(booking.access_token);

          const templateVariables = {
            fullName: booking.fullName || "Customer",
            paymentTerm: termLabel,
            bookingCode,
            tourPackageName: booking.tourPackageName || "",
            originalAmount: formatGBP(termAmount),
            lateFeeAmount: formatGBP(penaltyAmount),
            dueDate: dueDate.toLocaleDateString("en-CA", {
              timeZone: "Asia/Manila",
            }),
            daysOverdue,
            graceDays,
            // Set only for bookings on the second-fee policy; the Late Fee
            // Notice then explains the second fee instead of "one-time".
            secondLateFeeDays: usesSecondLateFee(
              booking.reservationDate,
              config.secondLateFeeFrom,
            )
              ? SECOND_LATE_FEE_DAYS
              : "",
            cancelAfterDays: SECOND_NOTICE_CANCEL_DAYS,
            updatedRemainingBalance: formatGBP(updatedRemainingBalance),
            bookingStatusUrl,
          };

          const subjectTemplate =
            templateData?.subject ||
            "Action Required: Late Fee Applied to {{ paymentTerm }}";
          const htmlTemplate =
            templateData?.content ||
            "<p>Hi {{ fullName }}, a late fee of {{ lateFeeAmount }} was applied to {{ paymentTerm }}.</p>";

          const subject = EmailTemplateService.processTemplate(
            subjectTemplate,
            templateVariables,
          );
          const htmlContent = EmailTemplateService.processTemplate(
            htmlTemplate,
            templateVariables,
          );

          const currentTimestamp = Timestamp.now();

          const applied = await db.runTransaction(async (txn) => {
            const freshSnap = await txn.get(bookingRef);
            const freshData = freshSnap.data() || {};

            const freshDueDate = parseTermDueDate(
              freshData[`${termKey}DueDate`],
              index,
            );
            const freshDatePaid = asDate(freshData[`${termKey}DatePaid`]);
            const freshPenalty = Number(
              freshData[`${termKey}LateFeesPenalty`] || 0,
            );
            const freshAppliedAt = freshData[`${termKey}LateFeeAppliedAt`];

            if (
              !freshDueDate ||
              !isDueDateChargeable(freshDueDate, config.chargeDueFrom) ||
              freshDatePaid ||
              freshPenalty > 0 ||
              freshAppliedAt ||
              freshData[`${termKey}LateFeeWaivedAt`]
            ) {
              return false;
            }

            const freshGraceCutoff = new Date(freshDueDate.getTime());
            freshGraceCutoff.setDate(freshGraceCutoff.getDate() + graceDays);
            if (now < freshGraceCutoff) {
              return false;
            }

            const freshRemainingBalance = Number(
              freshData.remainingBalance || 0,
            );
            const freshUpdatedRemaining = Number(
              (freshRemainingBalance + penaltyAmount).toFixed(2),
            );
            const totalLateFees =
              Number(freshData.totalLateFees || 0) + penaltyAmount;

            txn.update(bookingRef, {
              [`${termKey}LateFeesPenalty`]: penaltyAmount,
              [`${termKey}LateFeeAppliedAt`]: currentTimestamp,
              remainingBalance: freshUpdatedRemaining,
              totalLateFees: Number(totalLateFees.toFixed(2)),
              updatedAt: currentTimestamp,
            });

            return true;
          });

          if (applied) {
            appliedCount += 1;
            try {
              if (!booking.emailAddress) {
                logger.warn(
                  `Late fee applied but no recipient email for booking ${bookingDoc.id} term ${termLabel}`,
                );
                continue;
              }

              const sendResult = await gmailService.sendEmail({
                to: booking.emailAddress,
                subject,
                htmlContent,
              });

              const noticeUrl = getGmailSentUrl(sendResult.messageId);
              await bookingRef.update({
                [`${termKey}LateFeesNoticeLink`]: noticeUrl,
                [`${termKey}LateFeeNoticeSentAt`]: Timestamp.now(),
                updatedAt: Timestamp.now(),
              });

              await db.collection("lateFeeNotices").add({
                bookingDocumentId: bookingDoc.id,
                bookingId:
                  booking.bookingId || booking.bookingCode || bookingDoc.id,
                paymentTerm: termLabel,
                recipientName: booking.fullName || "",
                recipientEmail: booking.emailAddress || "",
                tourPackageName: booking.tourPackageName || "",
                originalAmount: termAmount,
                lateFeeAmount: penaltyAmount,
                dueDate: dueDate.toLocaleDateString("en-CA", {
                  timeZone: "Asia/Manila",
                }),
                daysOverdue,
                updatedRemainingBalance,
                status: "sent",
                sentEmailLink: noticeUrl,
                sentAt: Timestamp.now(),
                source: "daily-checker",
                createdAt: Timestamp.now(),
                lastModified: Timestamp.now(),
              });

              emailedCount += 1;
            } catch (sendError) {
              logger.error(
                `Late fee email send failed for booking ${bookingDoc.id} term ${termLabel}`,
                sendError,
              );
            }
            logger.info(
              `Applied late fee for booking ${bookingDoc.id} term ${termLabel}`,
            );
          }
        }
      }

      await configRef.update({
        updatedAt: Timestamp.now(),
      });

      logger.info(
        `Late-fee checker completed. applied=${appliedCount}, emailed=${emailedCount}`,
      );
    } catch (error) {
      logger.error("Error in late-fee checker:", error);
    }
  },
);
