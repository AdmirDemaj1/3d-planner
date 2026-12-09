import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { OwnItem } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { MAX_IMAGE_BYTES, detectImageType } from "../storage/file-type.js";
import { StorageService } from "../storage/storage.service.js";
import type { CreateOwnItemDto, OwnItemDto, UpdateOwnItemDto } from "./own-items.dto.js";

export const MAX_OWN_ITEMS = 200;

function toDto(item: OwnItem): OwnItemDto {
  return {
    id: item.id,
    name: item.name,
    widthMm: item.widthMm,
    depthMm: item.depthMm,
    heightMm: item.heightMm,
    placement: item.placement,
    colour: item.colour,
    // Cache-busting by update time: the photo can be replaced.
    photoUrl: item.photoKey ? `/v1/my-items/${item.id}/photo?v=${item.updatedAt.getTime()}` : null,
    createdAt: item.createdAt.toISOString(),
  };
}

/**
 * Shoppers' own items: furniture they already have, kept in a private library and placed in
 * designs at their true size. Never priced, sold, indexed or shown to anyone else.
 */
@Injectable()
export class OwnItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async list(ownerId: string): Promise<OwnItemDto[]> {
    const items = await this.prisma.ownItem.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
    });
    return items.map(toDto);
  }

  async create(ownerId: string, dto: CreateOwnItemDto): Promise<OwnItemDto> {
    const count = await this.prisma.ownItem.count({ where: { ownerId } });
    if (count >= MAX_OWN_ITEMS)
      throw new ConflictException(`You can keep up to ${MAX_OWN_ITEMS} items`);
    const item = await this.prisma.ownItem.create({
      data: {
        ownerId,
        name: dto.name,
        widthMm: dto.widthMm,
        depthMm: dto.depthMm,
        heightMm: dto.heightMm,
        placement: dto.placement ?? "floor",
        colour: dto.colour?.toLowerCase() ?? null,
      },
    });
    return toDto(item);
  }

  async update(ownerId: string, id: string, dto: UpdateOwnItemDto): Promise<OwnItemDto> {
    await this.own(ownerId, id);
    const item = await this.prisma.ownItem.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.widthMm !== undefined ? { widthMm: dto.widthMm } : {}),
        ...(dto.depthMm !== undefined ? { depthMm: dto.depthMm } : {}),
        ...(dto.heightMm !== undefined ? { heightMm: dto.heightMm } : {}),
        ...(dto.placement !== undefined ? { placement: dto.placement } : {}),
        ...(dto.colour !== undefined ? { colour: dto.colour.toLowerCase() } : {}),
      },
    });
    return toDto(item);
  }

  async remove(ownerId: string, id: string): Promise<void> {
    // Designs keep their own copy of the size (scene `custom`), so deleting is always safe.
    const result = await this.prisma.ownItem.deleteMany({ where: { id, ownerId } });
    if (result.count === 0) throw new NotFoundException("Item not found");
  }

  async setPhoto(
    ownerId: string,
    id: string,
    file: Express.Multer.File | undefined,
  ): Promise<OwnItemDto> {
    await this.own(ownerId, id);
    if (!file || file.size === 0) throw new BadRequestException("Attach a photo");
    if (file.size > MAX_IMAGE_BYTES)
      throw new BadRequestException("The photo is larger than 10 MB");
    const type = detectImageType(file.buffer);
    if (!type) throw new BadRequestException("Upload a PNG, JPEG or WebP photo");
    const key = `own-items/${ownerId}/${id}.${type.ext}`;
    await this.storage.put(key, file.buffer, type.mime);
    return toDto(await this.prisma.ownItem.update({ where: { id }, data: { photoKey: key } }));
  }

  async photo(ownerId: string, id: string) {
    const item = await this.own(ownerId, id);
    if (!item.photoKey) throw new NotFoundException("No photo");
    return this.storage.get(item.photoKey);
  }

  private async own(ownerId: string, id: string): Promise<OwnItem> {
    const item = await this.prisma.ownItem.findFirst({ where: { id, ownerId } });
    if (!item) throw new NotFoundException("Item not found");
    return item;
  }
}
