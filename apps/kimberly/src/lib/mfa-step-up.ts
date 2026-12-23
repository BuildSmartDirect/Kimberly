import "server-only";

import type { StepUpCheckInput } from "@kimberly/auth";
import { cookies } from "next/headers";

import { env } from "@/lib/env";

/** Signed, httpOnly — records that this exact Clerk session already completed TOTP step-up. */
export const STEP_UP_COOKIE_NAME = "kimberly_mfa_stepup";

/** For requireVerifiedSecondFactor()/hasVerifiedSecondFactor() call sites that can read cookies. */
export async function getStepUpCheckInput(
  clerkSessionId: string | null | undefined,
): Promise<StepUpCheckInput | undefined> {
  if (!clerkSessionId) return undefined;
  const cookieStore = await cookies();
  return {
    cookieValue: cookieStore.get(STEP_UP_COOKIE_NAME)?.value,
    clerkSessionId,
    secretHex: env.MFA_STEP_UP_SECRET,
  };
}
