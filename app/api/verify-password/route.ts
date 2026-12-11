import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

/**
 * Checks the signed-in user's own password before a dangerous action
 * (deleting a business). The password is checked by Clerk on the server
 * and is never stored or logged by Sabi.
 */
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
  }

  let password = "";
  try {
    const body = await req.json();
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    /* empty body */
  }
  if (!password) {
    return NextResponse.json({ ok: false, error: "Enter your password" }, { status: 400 });
  }

  try {
    const client = await clerkClient();
    await client.users.verifyPassword({ userId, password });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { ok: false, error: "That password is not correct" },
      { status: 403 }
    );
  }
}
