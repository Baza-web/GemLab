import { SetMetadata } from "@nestjs/common";

export const PERMISSION_KEY = "gemlab:required-permission";

/** Marks a handler as requiring a `module:action` permission
 * (docs/permission-matrix.md). Enforced by PermissionGuard. */
export const RequirePermission = (permission: string) => SetMetadata(PERMISSION_KEY, permission);
