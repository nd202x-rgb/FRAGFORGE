import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { privateJson } from "@/lib/private-api";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return privateJson({ data: null });
  const accounts = getDb()
    .prepare("SELECT platform, tag FROM linked_accounts WHERE user_id = ? ORDER BY platform")
    .all(user.id);
  return privateJson({ data: { ...user, accounts } });
}
