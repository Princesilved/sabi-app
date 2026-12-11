import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

/**
 * Fallback for Advert Studio: fetch a stock photo from our own Convex file
 * storage and hand it to the browser from this site's address, so the advert
 * poster can always be saved as a picture. Signed-in users only, and only
 * addresses on our own Convex deployment are allowed.
 */
export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const target = new URL(req.url).searchParams.get("url");
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!target || !convexUrl) {
    return NextResponse.json({ error: "Missing photo address" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return NextResponse.json({ error: "Bad photo address" }, { status: 400 });
  }
  const allowedHost = new URL(convexUrl).host;
  if (
    parsed.protocol !== "https:" ||
    parsed.host !== allowedHost ||
    !parsed.pathname.startsWith("/api/storage/")
  ) {
    return NextResponse.json({ error: "Photo address not allowed" }, { status: 400 });
  }

  const res = await fetch(parsed.toString(), { redirect: "error" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.startsWith("image/")) {
    return NextResponse.json({ error: "Photo not found" }, { status: 404 });
  }
  return new Response(res.body, {
    headers: { "Content-Type": type, "Cache-Control": "private, max-age=300" },
  });
}
