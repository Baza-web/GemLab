import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CreateCustomerDto } from "./dto/create-customer.dto";
import { UpdateCustomerDto } from "./dto/update-customer.dto";

/**
 * Every method here takes `laboratoryId` explicitly, resolved by the caller
 * from the authenticated tenant JWT — never from a client-supplied body or
 * query param (docs/tenant-isolation.md, layer 2). A lookup for a record
 * belonging to a different laboratory returns NotFound, never Forbidden —
 * the API must not reveal that a record exists in another tenant at all.
 */
@Injectable()
export class CustomerService {
  constructor(private readonly prisma: PrismaService) {}

  async create(laboratoryId: string, dto: CreateCustomerDto) {
    if (!dto.fullName && !dto.companyName) {
      throw new BadRequestException("Either fullName or companyName is required");
    }

    return this.prisma.customer.create({
      data: { ...dto, laboratoryId },
    });
  }

  findAll(laboratoryId: string) {
    return this.prisma.customer.findMany({
      where: { laboratoryId },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOneOrThrow(laboratoryId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, laboratoryId },
    });
    if (!customer) {
      throw new NotFoundException("Customer not found");
    }
    return customer;
  }

  async update(laboratoryId: string, id: string, dto: UpdateCustomerDto) {
    await this.findOneOrThrow(laboratoryId, id);

    if (dto.fullName === "" && dto.companyName === "") {
      throw new BadRequestException("Either fullName or companyName is required");
    }

    return this.prisma.customer.update({
      where: { id },
      data: dto,
    });
  }
}
