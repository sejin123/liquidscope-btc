import { env } from "cloudflare:workers";
import { runClock, clockState } from "../../../../lib/paperServer";
export const dynamic = "force-dynamic";
function reply(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
export async function GET() {
  try {
    return reply({ clock: await clockState(env.DB!) });
  } catch {
    return reply({ status: "unavailable" }, 503);
  }
}
export async function POST(req: Request) {
  if (
    !env.DB ||
    new URL(req.url).search ||
    (req.headers.get("content-length") &&
      req.headers.get("content-length") !== "0") ||
    (req.body && (await req.text()))
  )
    return reply({ status: "invalid" }, 400);
  try {
    return reply(await runClock(env.DB));
  } catch {
    return reply({ status: "unavailable" }, 503);
  }
}
