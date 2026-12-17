import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { account, archive, change, PaperError } from "../../../lib/paperServer";

export const dynamic = "force-dynamic";
const name = "ls_paper";
async function serve(req: Request, write: boolean) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
  });
  const reply = (value: unknown, status = 200) =>
    Response.json(value, { status, headers });
  if (!env.DB)
    return reply({ error: "서버 저장소를 확인할 수 없습니다." }, 503);
  try {
    const db = env.DB;
    if (
      write &&
      (req.headers.get("X-LiquidScope") !== "paper" ||
        req.headers.get("content-type") !== "application/json" ||
        !["same-origin", "none", null].includes(
          req.headers.get("sec-fetch-site"),
        ))
    )
      return reply({ error: "이 사이트에서 다시 시도하세요." }, 403);
    const profile = await getChatGPTUser();
    let key = profile ? "visitor:" + profile.userId : "";
    if (!profile) {
      let id = req.headers
        .get("Cookie")
        ?.split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(name + "="))
        ?.slice(name.length + 1);
      if (!id || !/^[a-f0-9-]{36}$/.test(id)) {
        if (write)
          return reply(
            {
              error:
                "계좌를 구분하려면 이 사이트의 쿠키를 허용하고 새로고침하세요.",
            },
            401,
          );
        id = crypto.randomUUID();
      }
      const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
      headers.set(
        "Set-Cookie",
        name +
          "=" +
          id +
          "; Path=/api/paper; HttpOnly; SameSite=Strict; Max-Age=31536000" +
          secure,
      );
      key = "anonymous:" + id;
    }
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(key),
    );
    const owner = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (!write) {
      const id = new URL(req.url).searchParams.get("archive");
      if (id) {
        const book = await archive(db, owner, id);
        return book
          ? reply({ book })
          : reply({ error: "보관 계좌를 찾을 수 없습니다." }, 404);
      }
    }
    const body = write ? await req.text() : "";
    if (body.length > 1000)
      return reply({ error: "요청 크기를 확인하세요." }, 400);
    const result = write
      ? await change(db, owner, JSON.parse(body))
      : await account(db, owner);
    return reply({ ...result, scope: profile ? "user" : "browser" });
  } catch (e) {
    if (e instanceof PaperError) return reply({ error: e.message }, e.status);
    if (e instanceof SyntaxError)
      return reply({ error: "설정 형식을 확인하세요." }, 400);
    return reply(
      {
        error:
          "서버에서 모의 계좌를 확인하지 못했습니다. 잠시 후 다시 조회하세요.",
      },
      503,
    );
  }
}
export function GET(req: Request) {
  return serve(req, false);
}
export function POST(req: Request) {
  return serve(req, true);
}
