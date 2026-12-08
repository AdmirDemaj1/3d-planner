import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { Public } from "../auth/decorators.js";
import { ErrorResponse } from "../common/error-response.js";
import {
  PlannerVariantDto,
  PublicProductDto,
  SearchProductsQueryDto,
  SearchResultDto,
  SitemapEntryDto,
  SuggestionDto,
} from "./storefront.dto.js";
import { StorefrontService } from "./storefront.service.js";

/** Short shared caching for public catalog reads; the web app revalidates on the same cadence. */
const CACHE = "public, max-age=60, stale-while-revalidate=300";

@ApiTags("storefront")
@Public()
@Controller("products")
export class StorefrontController {
  constructor(private readonly storefront: StorefrontService) {}

  @Get()
  @Header("Cache-Control", CACHE)
  @ApiOperation({
    summary: "Search and filter published products (one result per product, best-matching variant)",
    operationId: "searchProducts",
  })
  @ApiOkResponse({ type: SearchResultDto })
  search(@Query() query: SearchProductsQueryDto): Promise<SearchResultDto> {
    return this.storefront.searchProducts(query);
  }

  @Get("suggest")
  @Header("Cache-Control", CACHE)
  @ApiQuery({ name: "q", required: true })
  @ApiOperation({ summary: "Search-as-you-type suggestions", operationId: "suggestProducts" })
  @ApiOkResponse({ type: SuggestionDto, isArray: true })
  suggest(@Query("q") q = ""): Promise<SuggestionDto[]> {
    return this.storefront.suggest(q.slice(0, 100));
  }

  @Get("variants")
  @Header("Cache-Control", CACHE)
  @ApiQuery({ name: "ids", required: true, description: "Comma-separated variant ids (max 200)" })
  @ApiOperation({
    summary: "Variant details for the planner (size, placement, model, price)",
    operationId: "plannerVariants",
  })
  @ApiOkResponse({ type: PlannerVariantDto, isArray: true })
  variants(@Query("ids") ids = ""): Promise<PlannerVariantDto[]> {
    const list = [...new Set(ids.split(",").map((s) => s.trim()))]
      .filter((s) => /^[0-9a-f-]{36}$/i.test(s))
      .slice(0, 200);
    return this.storefront.variants(list);
  }

  @Get("sitemap")
  @Header("Cache-Control", CACHE)
  @ApiOperation({
    summary: "Slugs of all published products, for the sitemap",
    operationId: "productSitemap",
  })
  @ApiOkResponse({ type: SitemapEntryDto, isArray: true })
  sitemap(): Promise<SitemapEntryDto[]> {
    return this.storefront.sitemap();
  }

  @Get(":slug")
  @Header("Cache-Control", CACHE)
  @ApiOperation({ summary: "A published product by slug", operationId: "getProductBySlug" })
  @ApiOkResponse({ type: PublicProductDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  product(@Param("slug") slug: string): Promise<PublicProductDto> {
    return this.storefront.product(slug);
  }
}
