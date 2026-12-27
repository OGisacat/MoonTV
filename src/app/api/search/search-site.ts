import { AdminConfig } from '@/lib/admin.types';
import { ApiSite } from '@/lib/config';
import { searchFromApi } from '@/lib/downstream';
import { yellowWords } from '@/lib/yellow';

// 可用来源因人而异。只复用服务端单源分页缓存。
export const searchHeaders = { 'Cache-Control': 'private, no-store' };

export async function searchSite(
  site: ApiSite,
  query: string,
  config: AdminConfig['SiteConfig'],
  signal: AbortSignal
) {
  // 首次请求和并发分页各有 8 秒超时，覆盖响应正文读取。
  const results = await searchFromApi(site, query, {
    signal,
    maxPages: config.SearchDownstreamMaxPage,
  });
  if (config.DisableYellowFilter) return results;
  return results.filter(
    (item) => !yellowWords.some((word) => (item.type_name || '').includes(word))
  );
}
