export interface TenantJwtPayload {
  sub: string; // userId
  laboratoryId: string;
  scope: "tenant";
  roles: string[];
  permissions: string[];
}

export interface PlatformJwtPayload {
  sub: string; // platformUserId
  scope: "platform";
}

export type AnyJwtPayload = TenantJwtPayload | PlatformJwtPayload;
