import { Cat, Clover, Film, Radio, Star, Tv } from 'lucide-react';
import { useEffect, useState } from 'react';

const categories = [
  { icon: Film, label: '电影', href: '/douban?type=movie' },
  { icon: Tv, label: '剧集', href: '/douban?type=tv' },
  { icon: Cat, label: '动漫', href: '/douban?type=anime' },
  { icon: Clover, label: '综艺', href: '/douban?type=show' },
];

// Desktop and mobile must show the same routes for a site's enabled features.
export function useMediaNavigation() {
  const [items, setItems] = useState(categories);
  useEffect(() => {
    const { RUNTIME_CONFIG: config } = window as Window & {
      RUNTIME_CONFIG?: {
        ENABLE_WEB_LIVE?: boolean;
        CUSTOM_CATEGORIES?: unknown[];
      };
    };
    const next = [...categories];
    if (config?.ENABLE_WEB_LIVE) {
      next.push({ icon: Radio, label: '直播', href: '/live' });
    }
    if (config?.CUSTOM_CATEGORIES?.length) {
      next.push({ icon: Star, label: '自定义', href: '/douban?type=custom' });
    }
    setItems(next);
  }, []);
  return items;
}
