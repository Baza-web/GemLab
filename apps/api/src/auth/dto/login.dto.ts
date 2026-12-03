import { IsEmail, IsString, MinLength } from "class-validator";

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

/** Tenant login requires the laboratory slug as an explicit disambiguator.
 * Email is unique only *within* a laboratory (docs/tenant-isolation.md), so
 * looking a user up by email alone would be ambiguous — and silently
 * resolving to "whichever laboratory matched first" would be a tenant
 * isolation bug, not just a UX issue. The customer-facing app resolves this
 * from the tenant's subdomain/branding instead of asking the user to type
 * it, but the API never infers it. */
export class TenantLoginDto extends LoginDto {
  @IsString()
  laboratorySlug!: string;
}
