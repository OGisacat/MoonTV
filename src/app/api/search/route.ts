import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getAvailableApiSites, getConfig } from '@/lib/config';

import { searchHeaders, searchSite } from './search-site';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const query = new URL(request.url).searchParams.get('q')?.trim();
  if (!query) {
    return NextResponse.json({ results: [] }, { headers: searchHeaders });
  }

  try {
    const { SiteConfig } = await getConfig();
    const sites = await getAvailableApiSites(authInfo.username);
    const responses = await Promise.allSettled(
      sites.map((site) => searchSite(site, query, SiteConfig, request.signal))
    );
    const results = responses.flatMap((response) =>
      response.status === 'fulfilled' ? response.value : []
    );
    return NextResponse.json({ results }, { headers: searchHeaders });
  } catch {
    return NextResponse.json({ error: '搜索失败' }, { status: 500 });
  }
}
