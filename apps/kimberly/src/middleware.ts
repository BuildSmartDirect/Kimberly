import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/api/health",
  "/api/webhooks/(.*)",
  // Agent-facing: HMAC-signature authenticated (events route) or signed by
  // Inngest itself, never by a Clerk session — see packages/sdk's
  // event-signing and apps/kimberly/src/app/api/events/route.ts.
  "/api/events",
  "/api/inngest",
]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/(api|trpc)(.*)"],
};
