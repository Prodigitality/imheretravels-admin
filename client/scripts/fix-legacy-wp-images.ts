#!/usr/bin/env tsx
/**
 * Replace dead WordPress image URLs in tourPackages with their permanent copies.
 *
 * WHY
 * ───
 * Tours copied from the old WordPress site still hold image URLs like
 *   https://i0.wp.com/imheretravels.com/wp-content/uploads/2025/01/india-header-7.webp?w=1280&ssl=1
 *   https://imheretravels.com/wp-content/uploads/2025/10/bhutan-triphighlight-4.webp
 * Jetpack's CDN now answers 403, so those photos are broken in the admin editor
 * and crop tool. (www already rewrites them on read: www lib/tours-firestore.ts
 * `localizeLegacyWpImage`.) The same files live in Firebase Storage
 * (`website-assets/<hash>`), listed in www's asset manifest
 * (www/data/public-assets.json, which drives www's /images/wp-content/…
 * redirects). This script looks each path up in that manifest, checks the
 * Storage file loads, and stores the Storage URL. It makes no requests to www.
 *
 * Only absolute WordPress URLs are touched. Relative "/images/wp-content/…"
 * paths work everywhere already and are left alone. A URL whose copy can't be
 * resolved to a loadable image is reported and left unchanged.
 *
 *   npx tsx scripts/fix-legacy-wp-images.ts --dev            # dry run
 *   npx tsx scripts/fix-legacy-wp-images.ts --dev --apply    # write
 *   npx tsx scripts/fix-legacy-wp-images.ts --prod           # dry run on prod
 *   npx tsx scripts/fix-legacy-wp-images.ts --prod --apply
 *   npx tsx scripts/fix-legacy-wp-images.ts --prod --rollback <backup.json>
 *
 * The manifest is read from ../../www/data/public-assets.json (the www repo
 * checked out next to admin); pass --manifest <path> to use another copy.
 *
 * --apply writes a backup (doc id → field path → old URL) next to this script
 * as rollback-legacy-wp-images-<project>-<time>.json (gitignored). Don't commit it.
 */

import path from "path";
import { readFileSync, writeFileSync } from "fs";
import { initFirestore, targetFromArgv } from "./lib/firebase-target";

const APPLY = process.argv.includes("--apply");
const rollbackIdx = process.argv.indexOf("--rollback");
const ROLLBACK_FILE = rollbackIdx > -1 ? process.argv[rollbackIdx + 1] : null;

const LEGACY =
  /^https?:\/\/(?:i[0-3]\.wp\.com\/)?(?:www\.)?imheretravels\.com\/wp-content\/uploads\/([^?#]+)/i;
const manifestIdx = process.argv.indexOf("--manifest");
const MANIFEST_PATH =
  manifestIdx > -1
    ? process.argv[manifestIdx + 1]
    : path.resolve(__dirname, "../../../www/data/public-assets.json");
const MANIFEST: Record<string, { destination?: string }> = ROLLBACK_FILE
  ? {}
  : JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));

const { db, projectId } = initFirestore(targetFromArgv());

/** Top-level fields that hold tour images. Whole fields are rewritten. */
const FIELDS = ["details", "media"] as const;

type Change = { docId: string; name: string; path: string; from: string; to: string };

const resolved = new Map<string, string | null>();

/** Legacy URL → permanent Storage URL (or null if it can't be verified). */
async function resolveCopy(url: string): Promise<string | null> {
  const m = url.match(LEGACY);
  if (!m) return null;
  const key = m[1];
  if (resolved.has(key)) return resolved.get(key)!;
  let out: string | null = null;
  try {
    const entry =
      MANIFEST[`/images/wp-content/uploads/${key}`] ??
      MANIFEST[`/images/wp-content/uploads/${decodeURIComponent(key)}`];
    const loc = entry?.destination;
    if (loc && loc.startsWith("https://firebasestorage.googleapis.com/")) {
      const check = await fetch(loc, { method: "GET" });
      const type = check.headers.get("content-type") ?? "";
      if (check.ok && type.startsWith("image/")) out = loc;
      await check.body?.cancel();
    }
  } catch (e) {
    console.warn(`  ! could not resolve ${key}: ${(e as Error).message}`);
  }
  resolved.set(key, out);
  return out;
}

/** Deep-copies `value`, replacing legacy URLs; records each change. */
async function rewrite(
  value: unknown,
  at: string,
  onChange: (path: string, from: string, to: string) => void,
  unresolved: string[],
): Promise<unknown> {
  if (typeof value === "string") {
    if (!LEGACY.test(value)) return value;
    const to = await resolveCopy(value);
    if (!to) {
      unresolved.push(`${at}: ${value}`);
      return value;
    }
    onChange(at, value, to);
    return to;
  }
  if (Array.isArray(value)) {
    const out = [];
    for (let i = 0; i < value.length; i++) {
      out.push(await rewrite(value[i], `${at}[${i}]`, onChange, unresolved));
    }
    return out;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = await rewrite(v, `${at}.${k}`, onChange, unresolved);
    }
    return out;
  }
  return value; // Timestamps etc.
}

function setAtPath(root: any, p: string, val: string) {
  const parts = p.match(/[^.[\]]+/g)!;
  let o = root;
  for (let i = 0; i < parts.length - 1; i++) o = o[/^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i]];
  const last = parts[parts.length - 1];
  o[/^\d+$/.test(last) ? Number(last) : last] = val;
}

async function rollback(file: string) {
  const backup: Record<string, Record<string, string>> = JSON.parse(readFileSync(file, "utf8"));
  console.log(`Rolling back ${Object.keys(backup).length} tours from ${file} on ${projectId}`);
  for (const [docId, paths] of Object.entries(backup)) {
    await db.runTransaction(async (tx) => {
      const ref = db.collection("tourPackages").doc(docId);
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const data = snap.data()!;
      const update: Record<string, unknown> = {};
      for (const [p, oldUrl] of Object.entries(paths)) {
        const field = p.split(/[.[]/)[0];
        if (!(field in update)) update[field] = structuredClone(data[field]);
        setAtPath(update, p, oldUrl);
      }
      tx.update(ref, update);
    });
    console.log(`  restored ${docId}`);
  }
}

async function main() {
  if (ROLLBACK_FILE) return rollback(ROLLBACK_FILE);

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} on ${projectId}\n`);
  const snap = await db.collection("tourPackages").get();
  const changes: Change[] = [];
  const unresolvedAll: string[] = [];
  const backup: Record<string, Record<string, string>> = {};

  for (const doc of snap.docs) {
    const data = doc.data();
    const name = String(data.name ?? doc.id);
    const docChanges: Change[] = [];
    const unresolved: string[] = [];
    const update: Record<string, unknown> = {};

    for (const field of FIELDS) {
      if (data[field] === undefined) continue;
      const next = await rewrite(
        data[field],
        field,
        (p, from, to) => docChanges.push({ docId: doc.id, name, path: p, from, to }),
        unresolved,
      );
      update[field] = next;
    }
    unresolvedAll.push(...unresolved.map((u) => `${name} (${doc.id}) ${u}`));
    if (docChanges.length === 0) continue;

    changes.push(...docChanges);
    console.log(`■ ${name} (${doc.id}) [${data.status}]: ${docChanges.length} image(s)`);
    for (const c of docChanges) console.log(`    ${c.path}  ${c.from.replace(/^https?:\/\//, "").slice(0, 90)}`);

    if (APPLY) {
      // Rewrite only the fields that changed, and only if nobody edited them
      // since we read them.
      const changedFields = [...new Set(docChanges.map((c) => c.path.split(/[.[]/)[0]))];
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(doc.ref);
        const freshData = fresh.data() ?? {};
        for (const f of changedFields) {
          if (JSON.stringify(freshData[f]) !== JSON.stringify(data[f])) {
            throw new Error(`${doc.id}.${f} changed while running; re-run the script`);
          }
        }
        tx.update(doc.ref, Object.fromEntries(changedFields.map((f) => [f, update[f]])));
      });
      backup[doc.id] = Object.fromEntries(docChanges.map((c) => [c.path, c.from]));
    }
  }

  console.log(`\n${changes.length} image URL(s) in ${new Set(changes.map((c) => c.docId)).size} tour(s) ${APPLY ? "updated" : "would be updated"}.`);
  if (unresolvedAll.length) {
    console.log(`\n${unresolvedAll.length} legacy URL(s) left unchanged (no verified copy):`);
    for (const u of unresolvedAll) console.log(`  - ${u}`);
  }
  if (APPLY && Object.keys(backup).length) {
    const file = path.join(__dirname, `rollback-legacy-wp-images-${projectId}-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(backup, null, 2));
    console.log(`\nBackup: ${file}\nUndo:   npx tsx scripts/fix-legacy-wp-images.ts --${projectId.endsWith("-dev") ? "dev" : "prod"} --rollback "${file}"`);
  } else if (!APPLY) {
    console.log("\nNothing written. Add --apply to write.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
