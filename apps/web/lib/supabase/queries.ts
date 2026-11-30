import { createPublicClient } from "./server";
import { unstable_cache } from "next/cache";
import type { Product } from "@deer-drone/types";
import { mapProductRecord } from "./catalog";
import { productSearchFilter } from "./search";
import type { SortOption } from "../products-config";
import { normalizeProductMedia, type ProductMedia } from "../product-media";

export const getProducts = unstable_cache(
  async (options: {
    categorySlug?: string;
    brand?: string;
    search?: string;
    sort?: SortOption;
    limit?: number;
    offset?: number;
  } = {}): Promise<Product[]> => {
    const supabase = await createPublicClient();

    let query = supabase
      .from("products")
      .select(`
        *,
        category:categories(*),
        images:product_images(*),
        specs:product_specs(*)
      `);

    if (options.categorySlug) {
      const { data: cat } = await supabase
        .from("categories")
        .select("id")
        .eq("slug", options.categorySlug)
        .single();

      if (cat?.id) {
        query = query.eq("category_id", cat.id);
      }
    }

    if (options.brand) {
      query = query.eq("brand", options.brand);
    }

    const searchFilter = options.search ? productSearchFilter(options.search) : null;
    if (searchFilter) {
      query = query.or(searchFilter);
    }

    // Sorting
    switch (options.sort) {
      case "price_asc":
        query = query.order("price", { ascending: true });
        break;
      case "price_desc":
        query = query.order("price", { ascending: false });
        break;
      case "name_asc":
        query = query.order("name", { ascending: true });
        break;
      default:
        query = query.order("created_at", { ascending: false });
    }

    // In-stock items come first, so sold-out ones sort after them on every page.
    // PostgREST can't order by `stock_qty > 0`, so the (small) catalog is fetched
    // whole and paged here; the stable sort keeps the chosen order inside each group.
    const { data, error } = await query;

    if (error) {
      console.error("Error fetching products:", error);
      return [];
    }

    const products = data
      .map((item: any) => mapProductRecord(item))
      .sort((a: Product, b: Product) => Number(b.stockQty > 0) - Number(a.stockQty > 0));

    if (options.limit === undefined) return products;
    const from = options.offset ?? 0;
    return products.slice(from, from + options.limit);
  },
  ["products-query"],
  { revalidate: 86400, tags: ["products"] }
);

export const getCategories = unstable_cache(
  async () => {
    const supabase = await createPublicClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .order("name");

    if (error) {
      console.error("Error fetching categories:", error);
      return [];
    }

    return data;
  },
  ["categories-query"],
  { revalidate: 86400, tags: ["categories"] }
);

export const getBrands = unstable_cache(
  async () => {
    const supabase = await createPublicClient();
    const { data, error } = await supabase
      .from("products")
      .select("brand")
      .not("brand", "is", null);

    if (error) return [];

    const brands = Array.from(new Set(data.map(p => p.brand))).filter(Boolean) as string[];
    return brands.sort();
  },
  ["brands-query"],
  { revalidate: 86400, tags: ["brands"] }
);

export const getProductBySlug = unstable_cache(
  async (slug: string) => {
    const supabase = await createPublicClient();

    const { data, error } = await supabase
      .from("products")
      .select(`
        *,
        category:categories(*),
        images:product_images(*),
        specs:product_specs(*)
      `)
      .eq("slug", slug)
      .maybeSingle();

    // Throw on a failed query so a temporary database error is not cached as "product not found" (404) for a day.
    if (error) {
      throw new Error(`getProductBySlug(${slug}) failed: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    return mapProductRecord(data as any);
  },
  ["product-by-slug"],
  { revalidate: 86400, tags: ["products"] }
);

export const getSimilarProducts = unstable_cache(
  async (categoryId: string, currentProductId: string): Promise<Product[]> => {
    const supabase = await createPublicClient();

    const { data, error } = await supabase
      .from("products")
      .select(`
        *,
        category:categories(*),
        images:product_images(*),
        specs:product_specs(*)
      `)
      .eq("category_id", categoryId)
      .neq("id", currentProductId)
      .limit(8);

    if (error || !data) {
      return [];
    }

    return data.map((item: any) => mapProductRecord(item));
  },
  ["similar-products"],
  { revalidate: 86400, tags: ["products"] }
);

export const getSiteSettings = unstable_cache(
  async (): Promise<Record<string, string>> => {
    const supabase = await createPublicClient();
    const { data, error } = await supabase
      .from("site_settings")
      .select("key, value");

    if (error || !data) {
      return {};
    }

    return data.reduce((acc, curr) => {
      if (curr.value) acc[curr.key] = curr.value;
      return acc;
    }, {} as Record<string, string>);
  },
  ["site-settings"],
  { revalidate: 86400, tags: ["settings"] }
);

/** Rich page content saved from the admin; null when the product keeps its built-in configuration. */
export const getProductMediaOverride = unstable_cache(
  async (slug: string): Promise<ProductMedia | null> => {
    const supabase = await createPublicClient();
    const { data, error } = await supabase
      .from("product_media")
      .select("data")
      .eq("slug", slug)
      .maybeSingle();

    if (error || !data) return null;
    return normalizeProductMedia(data.data);
  },
  ["product-media-override"],
  { revalidate: 86400, tags: ["product-media"] }
);
