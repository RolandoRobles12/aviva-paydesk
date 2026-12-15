import type { AdminCaller } from "../auth/adminGuard";
import type { Actor } from "./lib/activityLog";

export const actorAdmin = (c: AdminCaller): Actor => ({
  tipo: "usuario",
  uid: c.uid,
  email: c.email ?? c.uid,
});
export const porAdmin = (c: AdminCaller): string => c.email ?? c.uid;
