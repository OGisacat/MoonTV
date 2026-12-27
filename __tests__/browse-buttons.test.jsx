/* eslint-env jest */
import { act, fireEvent, render, screen } from '@testing-library/react';

import DoubanSelector from '@/components/DoubanSelector';
import ScrollableRow from '@/components/ScrollableRow';
import VideoCard from '@/components/VideoCard';

import HomePage from '@/app/page';
import SearchPage from '@/app/search/page';

const mockPush = jest.fn();
let mockParams;
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockParams,
}));
jest.mock('next/image', () => ({ alt }) => (
  <span role='img' aria-label={alt} />
));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);
jest.mock('@/components/SiteProvider', () => ({
  useSite: () => ({ announcement: '测试公告' }),
}));
jest.mock('@/lib/utils', () => ({ processImageUrl: (value) => value }));
jest.mock('@/lib/bangumi.client', () => ({
  GetBangumiCalendarData: async () => [],
}));
jest.mock('@/lib/douban.client', () => ({
  getDoubanCategories: async () => ({ code: 200, list: [] }),
}));
jest.mock('@/components/VirtualGrid', () => ({ items, renderItem }) => (
  <section data-testid='results'>{items.map(renderItem)}</section>
));
const originalFetch = global.fetch;
const originalResize = global.ResizeObserver;
const testCard = {
  title: 'A & B',
  source: 'a',
  id: '1',
  source_name: '甲',
  episodes: 2,
  from: 'playrecord',
};
const tapStart = (node) =>
  fireEvent.touchStart(node, { touches: [{ clientX: 15, clientY: 20 }] });
const byButton = (name) => screen.getByRole('button', { name });
const click = async (node) => {
  await act(async () => {
    fireEvent.click(node);
  });
};
beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  mockParams = new URLSearchParams();
  global.ResizeObserver = class {
    observe = jest.fn();
    disconnect = jest.fn();
  };
  jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  jest.spyOn(window, 'open').mockImplementation(() => undefined);
});
afterEach(() => {
  global.ResizeObserver = originalResize;
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('closes either announcement control and navigates home, history and favorites', async () => {
  const data = {
    'a+1': {
      ...testCard,
      cover: '/poster.png',
      year: '2026',
      total_episodes: 2,
      save_time: 1,
      index: 2,
      play_time: 33,
      total_time: 120,
    },
  };
  localStorage.setItem('moontv_play_records', JSON.stringify(data));
  localStorage.setItem('moontv_favorites', JSON.stringify(data));
  const view = render(<HomePage />);
  const close = await screen.findByRole('button', { name: '关闭' });
  expect(close.querySelector('svg')).toBeTruthy();
  await click(close);
  expect(localStorage.getItem('hasSeenAnnouncement')).toBe('测试公告');
  expect(
    screen
      .getAllByRole('link', { name: '查看更多' })
      .map((el) => el.getAttribute('href'))
  ).toEqual([
    '/douban?type=movie',
    '/douban?type=tv',
    '/douban?type=anime',
    '/douban?type=show',
  ]);
  await click(screen.getByText('2/2'));
  expect(mockPush).toHaveBeenCalledWith(
    expect.stringContaining('/play?source=a&id=1')
  );
  await click(byButton('清空'));
  expect(screen.queryByText('继续观看')).toBeNull();
  await click(byButton('收藏夹'));
  expect(screen.getByText('我的收藏')).toBeInTheDocument();
  await click(byButton('清空'));
  expect(screen.getByText('暂无收藏内容')).toBeInTheDocument();
  await click(byButton('首页'));
  view.unmount();
  localStorage.removeItem('hasSeenAnnouncement');
  render(<HomePage />);
  await click(await screen.findByRole('button', { name: '我知道了' }));
  expect(screen.queryByText('测试公告')).toBeNull();
});

it('short taps play once, nested action taps stay on the card, and cancelled touches never trigger long press', async () => {
  jest.useFakeTimers();
  const view = render(<VideoCard {...testCard} />);
  const overlay = view.container.querySelector(
    '.lucide-circle-play, .lucide-play-circle'
  ).parentElement;
  tapStart(overlay);
  fireEvent.touchEnd(overlay);
  expect(mockPush).toHaveBeenCalledTimes(1);
  const heart = view.container.querySelector('.lucide-heart path');
  tapStart(heart);
  expect(fireEvent.touchEnd(heart)).toBe(true);
  await click(heart);
  expect(
    JSON.parse(localStorage.getItem('moontv_favorites'))['a+1'].title
  ).toBe(testCard.title);
  expect(mockPush).toHaveBeenCalledTimes(1);
  tapStart(overlay);
  fireEvent.touchCancel(overlay);
  act(() => jest.advanceTimersByTime(600));
  expect(screen.queryByRole('dialog')).toBeNull();
  tapStart(overlay);
  fireEvent.touchMove(overlay, { touches: [{ clientX: 20, clientY: 80 }] });
  fireEvent.touchEnd(overlay);
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it('long press and context menus escape transformed rows and support dismiss, new tab, play, and delete', async () => {
  jest.useFakeTimers();
  const onDelete = jest.fn();
  const { container } = render(
    <div style={{ transform: 'translateY(90px)' }}>
      <VideoCard {...testCard} onDelete={onDelete} />
    </div>
  );
  const title = screen.getAllByText(testCard.title)[0];
  tapStart(title);
  await act(async () => jest.advanceTimersByTime(600));
  fireEvent.touchEnd(title);
  expect(mockPush).not.toHaveBeenCalled();
  expect(container.contains(screen.getByRole('dialog'))).toBe(false);
  await click(byButton('关闭操作菜单'));
  act(() => jest.advanceTimersByTime(300));
  expect(screen.queryByRole('dialog')).toBeNull();
  for (const operation of ['新标签页播放', '播放', '删除记录']) {
    fireEvent.contextMenu(title);
    await click(byButton(operation));
    act(() => jest.advanceTimersByTime(300));
  }
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(window.open).toHaveBeenCalledWith(mockPush.mock.calls[0][0], '_blank');
  expect(onDelete).toHaveBeenCalledTimes(1);
});

it('deletes, replays and clears search history and selects one suggestion', async () => {
  localStorage.setItem('moontv_search_history', JSON.stringify(['甲', '乙']));
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ suggestions: [{ text: 'A & B' }] }),
  });
  render(<SearchPage />);
  await click(await screen.findByRole('button', { name: '乙' }));
  expect(mockPush).toHaveBeenCalledWith(
    '/search?q=' + encodeURIComponent('乙')
  );
  await click(screen.getAllByLabelText('删除搜索历史')[0]);
  expect(screen.queryByRole('button', { name: '甲' })).toBeNull();
  await click(byButton('清空'));
  expect(screen.queryByText('搜索历史')).toBeNull();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A' } });
  const suggestion = await screen.findByRole('button', { name: 'A & B' });
  expect(fireEvent.keyDown(suggestion, { key: 'Enter' })).toBe(true);
  await click(suggestion);
  expect(mockPush).toHaveBeenCalledTimes(2);
  expect(mockPush).toHaveBeenLastCalledWith('/search?q=A%20%26%20B');
  await click(byButton('清除搜索内容'));
  expect(screen.getByRole('textbox')).toHaveValue('');
});

it('applies source, title, year, sorting, aggregation and back-to-top controls', async () => {
  localStorage.setItem('defaultAggregateSearch', 'false');
  localStorage.setItem('fluidSearch', 'false');
  mockParams = new URLSearchParams('q=test');
  const a = { ...testCard, year: '2026', episodes: ['a'] };
  const b = {
    ...a,
    title: 'Older',
    year: '2025',
    source: 'b',
    source_name: '乙',
  };
  global.fetch = jest
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ results: [a, b] }) });
  render(<SearchPage />);
  const titles = () =>
    Array.from(
      screen.getByTestId('results').querySelectorAll('[role=img]')
    ).map((el) => el.getAttribute('aria-label'));
  await screen.findByTestId('results');
  for (const [key, choice, reset] of [
    ['来源', '乙', '全部来源'],
    ['标题', 'Older', '全部标题'],
    ['年份', '2025', '全部年份'],
  ]) {
    await click(byButton(key));
    await click(byButton(choice));
    expect(titles()).toEqual(['Older']);
    await click(byButton(choice));
    await click(byButton(reset));
    expect(titles()).toHaveLength(2);
  }
  await click(byButton('按年份排序'));
  expect(titles()).toEqual(['A & B', 'Older']);
  await click(byButton('按年份降序排序'));
  expect(titles()).toEqual(['Older', 'A & B']);
  await click(byButton('按年份升序排序'));
  expect(byButton('按年份排序')).toBeInTheDocument();
  await click(screen.getByRole('checkbox'));
  expect(screen.getByRole('checkbox')).toBeChecked();
  document.body.scrollTop = 500;
  fireEvent.scroll(document.body);
  await click(byButton('返回顶部'));
  expect(document.body.scrollTop).toBe(0);
});

it('scrolls a recommendation row in both directions', () => {
  const view = render(<ScrollableRow>items</ScrollableRow>);
  const row = screen.getByText('items');
  Object.defineProperties(row, {
    scrollWidth: { value: 400 },
    clientWidth: { value: 100 },
    scrollLeft: { value: 50 },
  });
  row.scrollBy = jest.fn();
  fireEvent.mouseEnter(row.parentElement);
  view.container
    .querySelectorAll('button')
    .forEach((btn) => fireEvent.click(btn));
  expect(row.scrollBy.mock.calls.map(([options]) => options.left)).toEqual([
    -1000, 1000,
  ]);
});

it('updates Douban categories, movie filters and weekday controls', async () => {
  const callbacks = {
    onPrimaryChange: jest.fn(),
    onSecondaryChange: jest.fn(),
    onMultiLevelChange: jest.fn(),
    onWeekdayChange: jest.fn(),
  };
  const view = render(
    <DoubanSelector {...callbacks} type='movie' primarySelection='热门' />
  );
  await click(byButton('最新电影'));
  expect(callbacks.onPrimaryChange).toHaveBeenCalledWith('最新');
  await click(byButton('日本'));
  expect(callbacks.onSecondaryChange).toHaveBeenCalledWith('日本');
  view.rerender(
    <DoubanSelector {...callbacks} type='movie' primarySelection='全部' />
  );
  await click(byButton('类型'));
  await click(byButton('喜剧'));
  expect(callbacks.onMultiLevelChange).toHaveBeenCalledWith(
    expect.objectContaining({ type: '喜剧' })
  );
  view.rerender(
    <DoubanSelector {...callbacks} type='anime' primarySelection='每日放送' />
  );
  await click(byButton('周一'));
  expect(callbacks.onWeekdayChange).toHaveBeenLastCalledWith('Mon');
});

it('adds and removes a search result favorite, then opens its details without playing', async () => {
  jest.useFakeTimers();
  render(<VideoCard {...testCard} from='search' douban_id={42} />);
  const title = screen.getAllByText(testCard.title)[0];
  for (const action of ['添加收藏', '取消收藏', '豆瓣详情']) {
    await act(async () => {
      fireEvent.contextMenu(title);
    });
    await click(byButton(action));
    act(() => jest.advanceTimersByTime(300));
    if (action !== '豆瓣详情') {
      const favorites = JSON.parse(localStorage.getItem('moontv_favorites'));
      expect(Boolean(favorites['a+1'])).toBe(action === '添加收藏');
    }
  }
  expect(window.open).toHaveBeenCalledWith(
    'https://movie.douban.com/subject/42',
    '_blank',
    'noopener,noreferrer'
  );
  expect(mockPush).not.toHaveBeenCalled();
});
