/**
 * Idempotent database seed script for sEMG Acquisition System.
 *
 * Safe to run on both fresh and existing databases:
 *   - Never deletes, truncates, or overwrites existing rows.
 *   - Creates default admin (`admin` / `admin123`) only if the `Admin` table is empty.
 *   - Creates default active `SessionConfig` only if the `SessionConfig` table is empty.
 *   - Inserts any missing gestures among the 12 canonical finger-palm gestures (`ON CONFLICT (name) DO NOTHING`).
 *
 * Usage:
 *   node prisma/seed.mjs
 *   # or: npm run db:seed
 */

import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import pg from "pg";

const { Client } = pg;

function makeId(prefix = "seed") {
  return `${prefix}_${crypto.randomBytes(10).toString("hex")}`;
}

const DEFAULT_GESTURES = [
  {
    orderIndex: 1,
    name: "Phalanx distalis pollicis",
    label: "Index DP",
    description: "",
    videoUrl: "/videos/gesture_1783328489012.mp4",
  },
  {
    orderIndex: 2,
    name: "Phalanx media indicis",
    label: "IF MP",
    description: "",
    videoUrl: "/videos/gesture_1783328511590.mp4",
  },
  {
    orderIndex: 3,
    name: "Phalanx proximalis indicis",
    label: "IF PP",
    description: "",
    videoUrl: "/videos/gesture_1783328541659.mp4",
  },
  {
    orderIndex: 4,
    name: "Phalanx distalis digiti medii",
    label: "MF DP",
    description: "",
    videoUrl: "/videos/gesture_1783328576117.mp4",
  },
  {
    orderIndex: 5,
    name: "Phalanx media digiti medii",
    label: "MF MP",
    description: "",
    videoUrl: "/videos/gesture_1783328594956.mp4",
  },
  {
    orderIndex: 6,
    name: "Phalanx proximalis digiti medii",
    label: "MF PP",
    description: "",
    videoUrl: "/videos/gesture_1783328607378.mp4",
  },
  {
    orderIndex: 7,
    name: "Phalanx distalis digiti anularis",
    label: "RF DP",
    description: "",
    videoUrl: "/videos/gesture_1783328621091.mp4",
  },
  {
    orderIndex: 8,
    name: "Phalanx media digiti anularis",
    label: "RF MP",
    description: "",
    videoUrl: "/videos/gesture_1783328657082.mp4",
  },
  {
    orderIndex: 9,
    name: "Phalanx proximalis digiti anularis",
    label: "RF PP",
    description: "",
    videoUrl: "/videos/gesture_1783328677329.mp4",
  },
  {
    orderIndex: 10,
    name: "Phalanx distalis digiti minimi",
    label: "SF DP",
    description: "",
    videoUrl: "/videos/gesture_1783328700388.mp4",
  },
  {
    orderIndex: 11,
    name: "Phalanx media digiti minimi",
    label: "SF MP",
    description: "",
    videoUrl: "/videos/gesture_1783328716507.mp4",
  },
  {
    orderIndex: 12,
    name: "Phalanx proximalis digiti minimi",
    label: "SF PP",
    description: "",
    videoUrl: "/videos/gesture_1783328735817.mp4",
  },
];

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("ERROR: DATABASE_URL is not set. Copy .env.example to .env first.");
    process.exit(1);
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    const now = new Date();

    // 1. Default Admin (only if Admin table is empty)
    const adminCountRes = await client.query('SELECT COUNT(*)::int AS count FROM "Admin"');
    if (adminCountRes.rows[0].count === 0) {
      const passwordHash = await bcrypt.hash("admin123", 10);
      await client.query(
        `INSERT INTO "Admin" ("id", "username", "password", "name", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $5)
         ON CONFLICT ("username") DO NOTHING`,
        [makeId("adm"), "admin", passwordHash, "Administrator", now]
      );
      console.log("[seed] Created default admin account (admin / admin123) — change password after first login.");
    } else {
      console.log(`[seed] Admin table already has ${adminCountRes.rows[0].count} row(s) — skipped.`);
    }

    // 2. Default active SessionConfig (only if SessionConfig table is empty)
    const configCountRes = await client.query('SELECT COUNT(*)::int AS count FROM "SessionConfig"');
    if (configCountRes.rows[0].count === 0) {
      await client.query(
        `INSERT INTO "SessionConfig" (
           "id", "name", "preparationDuration", "actionDuration", "restDuration",
           "repetitionCount", "morningCutoffHour", "minRestIntervalHours",
           "isActive", "createdAt", "updatedAt"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [makeId("cfg"), "Default", 3, 5, 3, 10, 12, 4.0, true, now]
      );
      console.log("[seed] Created default active SessionConfig (3s prep, 5s action, 3s rest, 10 reps).");
    } else {
      console.log(`[seed] SessionConfig table already has ${configCountRes.rows[0].count} row(s) — skipped.`);
    }

    // 3. 12 canonical finger-palm gestures (insert missing only, never overwrite)
    const publicDir = path.join(process.cwd(), "public");
    let createdGestures = 0;
    let existingGestures = 0;

    for (const g of DEFAULT_GESTURES) {
      const videoFilePath = g.videoUrl
        ? path.join(publicDir, g.videoUrl.replace(/^\/+/, ""))
        : null;
      const resolvedVideoUrl =
        videoFilePath && fs.existsSync(videoFilePath) ? g.videoUrl : null;

      const res = await client.query(
        `INSERT INTO "Gesture" (
           "id", "name", "label", "description", "videoUrl", "orderIndex", "createdAt", "updatedAt"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         ON CONFLICT ("name") DO NOTHING`,
        [makeId("gst"), g.name, g.label, g.description, resolvedVideoUrl, g.orderIndex, now]
      );

      if (res.rowCount > 0) {
        createdGestures += 1;
      } else {
        existingGestures += 1;
      }
    }

    console.log(
      `[seed] Gestures: ${createdGestures} created, ${existingGestures} already existed.`
    );
    console.log("[seed] Done.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("[seed] Failed:", err);
  process.exit(1);
});
