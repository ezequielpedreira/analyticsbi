import "server-only";
import { redirect } from "next/navigation";
import { getAuthContext, UnauthenticatedError } from "@/lib/server/auth";

export async function requireCtx() {
  try { return await getAuthContext(); }
  catch (e) { if (e instanceof UnauthenticatedError) redirect("/login"); throw e; }
}
