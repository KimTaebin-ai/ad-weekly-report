// 로그인한 사용자와 그 사용자의 workspace·역할. 데모는 사용자 1명 = workspace 1개로 본다 (첫 membership).
import type { SupabaseClient, User } from "@supabase/supabase-js";

export type Role = "admin" | "member";

export interface Membership {
  user: User;
  workspaceId: string;
  role: Role;
}

export async function getMembership(supabase: SupabaseClient): Promise<Membership | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("members")
    .select("workspace_id, role")
    .eq("user_id", user.id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return { user, workspaceId: data.workspace_id, role: data.role as Role };
}

/** 특정 workspace에서의 역할. 멤버가 아니면 null */
export async function roleIn(supabase: SupabaseClient, userId: string, workspaceId: string): Promise<Role | null> {
  const { data } = await supabase
    .from("members")
    .select("role")
    .eq("user_id", userId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  return (data?.role as Role | undefined) ?? null;
}

export type ActionResult = { ok: true } | { ok: false; error: string };
