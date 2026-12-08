import { z } from "zod";
import { franchiseTypeSchema } from "@townhawll/integrations/catalogue-candidates";
import { franchiseNameKey } from "./editorial/franchise-evidence.ts";

import {
  providerIdentitySchema,
  providerIdentityKey,
} from "@townhawll/integrations/identity";

export const externalFranchisesSchema = z
  .array(
    z.strictObject({
      identity: providerIdentitySchema.refine(
        (identity) =>
          identity.entity === "franchise" || identity.entity === "collection",
      ),
      name: z.string().trim().min(1).max(500),
      type: franchiseTypeSchema.optional(),
    }),
  )
  .max(10)
  .refine(
    (rows) =>
      new Set(rows.map((row) => providerIdentityKey(row.identity))).size ===
      rows.length,
    "Duplicate group.",
  );
export const catalogueFranchisesSchema = z
  .array(
    z.strictObject({
      id: z.string().min(1).max(100),
      name: z.string().trim().min(1).max(500),
    }),
  )
  .max(100)
  .refine(
    (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
    "Duplicate franchise.",
  );

export const manualFranchisesSchema = z
  .array(
    z.strictObject({
      name: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .refine((name) => franchiseNameKey(name).length >= 2),
      type: franchiseTypeSchema,
    }),
  )
  .max(10)
  .refine(
    (rows) =>
      new Set(rows.map(({ name }) => franchiseNameKey(name))).size ===
      rows.length,
    "Duplicate franchise name.",
  );
