import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from "class-validator";

/**
 * Optional body of `POST /certificates/:id/issue`.
 *
 * `certificateNumber` absent or blank -> the laboratory's own sequence
 * allocates the number, exactly as before this field existed. Present ->
 * the staff member is supplying the number themselves ("or we put a
 * number"): it is trimmed, upper-cased and format-checked in
 * `CertificateService.issue` (see `normalizeManualCertificateNumber`)
 * rather than with a decorator here, so the rule is applied to the
 * normalised value and the caller gets one human-readable sentence back
 * instead of a class-validator constraint dump. The loose `MaxLength`
 * only stops an absurd payload before it reaches the service.
 */
export class IssueCertificateDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  certificateNumber?: string;

  /** Which of the laboratory's own designs this certificate is issued in.
   * Absent: every approved design for its type. Empty: none, so it prints in
   * the standard layouts only. The choice is permanent. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  styleIds?: string[];
}
