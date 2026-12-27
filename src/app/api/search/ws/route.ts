import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getAvailableApiSites, getConfig } from '@/lib/config';

import { searchHeaders, searchSite } from '../search-site';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const query = new URL(request.url).searchParams.get('q')?.trim();
  if (!query) {
    return NextResponse.json({ error: '搜索关键词不能为空' }, { status: 400 });
  }

  const { SiteConfig } = await getConfig();
  const sites = await getAvailableApiSites(authInfo.username);
  const cancellation = new AbortController();
  const abort = () => cancellation.abort();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: Record<string, unknown>) => {
        if (cancellation.signal.aborted) return;
        const data = JSON.stringify({ ...event, timestamp: Date.now() });
        controller.enqueue(encoder.encode(`data: ${data}\n\n`));
      };

      try {
        if (request.signal.aborted) return;
        request.signal.addEventListener('abort', abort, { once: true });
        send({ type: 'start', query, totalSources: sites.length });
        let totalResults = 0;
        await Promise.all(
          sites.map(async (site) => {
            const source = { source: site.key, sourceName: site.name };
            try {
              const results = await searchSite(
                site,
                query,
                SiteConfig,
                cancellation.signal
              );
              send({ type: 'source_result', ...source, results });
              totalResults += results.length;
            } catch (error) {
              send({
                type: 'source_error',
                ...source,
                error: error instanceof Error ? error.message : '搜索失败',
              });
            }
          })
        );
        // 即使没有可用源，也要发送完成事件并结束连接。
        send({
          type: 'complete',
          totalResults,
          completedSources: sites.length,
        });
      } finally {
        request.signal.removeEventListener('abort', abort);
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      abort();
    },
  });

  return new Response(stream, {
    headers: {
      ...searchHeaders,
      'Content-Type': 'text/event-stream',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
