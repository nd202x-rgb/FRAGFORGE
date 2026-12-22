import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { moderateCommunityContent, setCommunityUserRestriction } from "@/lib/shop/content";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const actionSchema = z
  .object({
    reportId: z.number().int().positive().nullable().optional(),
    targetType: z.enum(["post", "comment", "user"]),
    targetId: z.number().int().positive(),
    action: z.enum(["hide", "remove", "restore", "lock", "mute", "unmute", "ban", "unban"]),
    reason: z.string().max(2000).default(""),
  })
  .superRefine((value, ctx) => {
    const contentActions = ["hide", "remove", "restore", "lock"];
    const userActions = ["mute", "unmute", "ban", "unban"];
    if (value.targetType === "user" && !userActions.includes(value.action)) {
      ctx.addIssue({ code: "custom", message: "User moderation requires mute, unmute, ban or unban" });
    }
    if (value.targetType !== "user" && !contentActions.includes(value.action)) {
      ctx.addIssue({ code: "custom", message: "Content moderation requires hide, remove, restore or lock" });
    }
  });

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = actionSchema.parse(await readBoundedJson(req).catch(() => null));
    if (body.targetType === "user") {
      setCommunityUserRestriction({
        reportId: body.reportId ?? null,
        targetUserId: body.targetId,
        action: body.action as "mute" | "unmute" | "ban" | "unban",
        reason: body.reason,
        actor: auth.actor,
      });
    } else {
      moderateCommunityContent({
        reportId: body.reportId ?? null,
        targetType: body.targetType,
        targetId: body.targetId,
        action: body.action as "hide" | "remove" | "restore" | "lock",
        reason: body.reason,
        actor: auth.actor,
      });
    }
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
