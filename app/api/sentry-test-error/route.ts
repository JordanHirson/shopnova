// Hidden test route: throws on purpose so Sentry error reporting can be checked.
// It is not linked from the UI. Remove it after verification if no longer needed.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  throw new Error("Sentry hidden route test error");
}
