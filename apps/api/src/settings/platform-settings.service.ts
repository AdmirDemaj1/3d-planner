import { Global, Injectable, Module } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";

const TTL_MS = 30_000;

/** Reads platform_settings (configurable values) with a short in-memory cache. */
@Injectable()
export class PlatformSettingsService {
  private cache = new Map<string, { value: unknown; at: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const row = await this.prisma.platformSetting.findUnique({ where: { key } });
    const value = (row?.value ?? fallback) as T;
    this.cache.set(key, { value, at: Date.now() });
    return value;
  }

  async getInt(key: string, fallback: number): Promise<number> {
    const value = Number(await this.get<unknown>(key, fallback));
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }

  /** Delivery rule for the single merchant: flat fee, free from a subtotal threshold. */
  async delivery(): Promise<{ feeMinor: number; freeThresholdMinor: number }> {
    const [feeMinor, freeThresholdMinor] = await Promise.all([
      this.getInt("checkout.deliveryFeeMinor", 9900),
      this.getInt("checkout.freeDeliveryThresholdMinor", 200_000),
    ]);
    return { feeMinor, freeThresholdMinor };
  }

  deliveryFeeFor(
    subtotalMinor: number,
    rule: { feeMinor: number; freeThresholdMinor: number },
  ): number {
    return subtotalMinor === 0 || subtotalMinor >= rule.freeThresholdMinor ? 0 : rule.feeMinor;
  }
}

@Global()
@Module({ providers: [PlatformSettingsService], exports: [PlatformSettingsService] })
export class SettingsModule {}
