import { CertificateType } from "@prisma/client";
import { GemstoneIdentificationDataDto } from "./dto/gemstone-identification-data.dto";
import { DiamondGradingDataDto } from "./dto/diamond-grading-data.dto";
import { ColoredStoneOriginDataDto } from "./dto/colored-stone-origin-data.dto";
import { JewelleryAppraisalDataDto } from "./dto/jewellery-appraisal-data.dto";
import { PearlIdentificationDataDto } from "./dto/pearl-identification-data.dto";

type DataDtoClass = new () => object;

/** The 5 launch certificate types each validate their `data` payload
 * against their own DTO shape (docs/certificate-engine.md "The 5 launch
 * certificate types") even though all 5 are stored in the same `data` Json
 * column — see CertificateService.validateData. Typed as a plain
 * constructor union rather than the 5 specific DTO types so indexing by a
 * runtime `CertificateType` value works with plainToInstance. */
export const CERTIFICATE_DATA_DTO_BY_TYPE: Record<CertificateType, DataDtoClass> = {
  [CertificateType.GEMSTONE_IDENTIFICATION]: GemstoneIdentificationDataDto,
  [CertificateType.DIAMOND_GRADING]: DiamondGradingDataDto,
  [CertificateType.COLORED_STONE_ORIGIN]: ColoredStoneOriginDataDto,
  [CertificateType.JEWELLERY_APPRAISAL]: JewelleryAppraisalDataDto,
  [CertificateType.PEARL_IDENTIFICATION]: PearlIdentificationDataDto,
} as const;
