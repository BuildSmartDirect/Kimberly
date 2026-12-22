import { auth } from "@clerk/nextjs/server";
import {
  ForbiddenError,
  hasVerifiedSecondFactor,
  requireRole,
  roleRequiresMfa,
  UnauthenticatedError,
} from "@kimberly/auth";
import { mfaCredentials, withTenant } from "@kimberly/db";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { getStepUpCheckInput } from "@/lib/mfa-step-up";

import { enrollMfaAction } from "./actions";
import { EnrollmentForm } from "./enrollment-form";
import { StepUpForm } from "./step-up-form";

export default async function MfaSetupPage() {
  const { userId, sessionId, sessionClaims } = await auth();

  let actor;
  try {
    actor = await requireRole(db, userId, ["owner", "admin", "staff", "read_only"]);
  } catch (err) {
    if (err instanceof UnauthenticatedError) redirect("/sign-in");
    if (err instanceof ForbiddenError) redirect("/forbidden");
    throw err;
  }

  // staff/read_only never needed this page — send them straight to the dashboard.
  if (!roleRequiresMfa(actor.role)) redirect("/dashboard");

  const stepUp = await getStepUpCheckInput(sessionId);
  if (hasVerifiedSecondFactor(sessionClaims, stepUp)) redirect("/dashboard");

  const [row] = await withTenant(db, actor.tenantId, (tx) =>
    tx.select().from(mfaCredentials).where(eq(mfaCredentials.userId, actor.id)).limit(1),
  );

  if (!row?.enabledAt) {
    const { otpauthUri, secretBase32 } = await enrollMfaAction();
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);

    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6 text-center">
        <div className="max-w-md">
          <h1 className="text-2xl font-semibold">Set up Google Authenticator</h1>
          <p className="mt-2 text-sm text-slate-500">
            Owner and admin accounts require a second factor on every sign-in. Scan this QR code with Google
            Authenticator (or any other authenticator app), then enter the 6-digit code it shows.
          </p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, not an optimizable remote image */}
        <img src={qrDataUrl} alt="Scan this QR code with your authenticator app" width={240} height={240} />
        <p className="max-w-xs break-all text-xs text-slate-400">
          Can&apos;t scan it? Enter this key manually: <span className="font-mono">{secretBase32}</span>
        </p>
        <EnrollmentForm />
      </main>
    );
  }

  const locked = !!row.lockedUntil && row.lockedUntil.getTime() > Date.now();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6 text-center">
      <div className="max-w-md">
        <h1 className="text-2xl font-semibold">Verify it&apos;s you</h1>
        <p className="mt-2 text-sm text-slate-500">
          Enter the 6-digit code from your authenticator app to continue, or use one of your recovery codes.
        </p>
      </div>
      {locked ? (
        <p className="text-sm text-red-600">
          Too many attempts. Try again at {row.lockedUntil!.toLocaleTimeString()}.
        </p>
      ) : (
        <StepUpForm />
      )}
    </main>
  );
}
