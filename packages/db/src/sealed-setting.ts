import { z } from "zod";

/** A sealed instance setting's row value: the credential cipher's output, in base64 (ADR-0040). */
export const SealedSetting = z.strictObject({ keyVersion: z.number().int(), sealed: z.base64() });
