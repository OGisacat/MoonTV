/* eslint-env jest */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';

import { BackButton } from '@/components/BackButton';
import EpgScrollableRow from '@/components/EpgScrollableRow';
import MobileBottomNav from '@/components/MobileBottomNav';
import Sidebar from '@/components/Sidebar';

const mockRouter = { back: jest.fn(), replace: jest.fn() };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/',
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  delete window.RUNTIME_CONFIG;
  delete window.__sidebarCollapsed;
  delete document.documentElement.dataset.sidebarCollapsed;
  localStorage.clear();
});

it.each([true, false])(
  'uses the same navigation with live TV enabled = %s',
  (enabled) => {
    window.RUNTIME_CONFIG = {
      ENABLE_WEB_LIVE: enabled,
      CUSTOM_CATEGORIES: enabled ? [{}] : [],
    };
    const { container } = render(
      <StrictMode>
        <Sidebar />
        <MobileBottomNav />
      </StrictMode>
    );
    const sidebar = container.querySelector('aside');
    const bottom = container.querySelector('nav.md\\:hidden');
    for (const nav of [sidebar, bottom]) {
      const links = within(nav);
      for (const [name, path] of [
        ['首页', '/'],
        ['电影', '/douban?type=movie'],
        ['剧集', '/douban?type=tv'],
        ['动漫', '/douban?type=anime'],
        ['综艺', '/douban?type=show'],
      ])
        expect(links.getByRole('link', { name })).toHaveAttribute('href', path);
      for (const [name, path] of [
        ['直播', '/live'],
        ['自定义', '/douban?type=custom'],
      ]) {
        const link = links.queryByRole('link', { name });
        if (enabled) expect(link).toHaveAttribute('href', path);
        else expect(link).toBeNull();
      }
    }
    fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(screen.getByRole('link', { name: '搜索' })).toHaveAttribute(
      'href',
      '/search'
    );
    expect(localStorage.getItem('sidebarCollapsed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }));
    expect(localStorage.getItem('sidebarCollapsed')).toBe('false');
  }
);

it('goes home on a new tab and uses the previous page when available', () => {
  const historyLength = jest
    .spyOn(window.history, 'length', 'get')
    .mockReturnValue(1);
  render(<BackButton />);
  fireEvent.click(screen.getByRole('button'));
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  expect(mockRouter.back).not.toHaveBeenCalled();
  historyLength.mockReturnValue(2);
  fireEvent.click(screen.getByRole('button'));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

it('targets the currently airing program even after leaving the page open', () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:30Z'));
  const programs = [0, 1].map((i) => ({
    title: 'program ' + i,
    start: '2026-01-01T00:0' + i + ':00Z',
    end: '2026-01-01T00:0' + (i + 1) + ':00Z',
  }));
  const scroll = jest.fn();
  const original = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = scroll;
  try {
    render(<EpgScrollableRow programs={programs} />);
    const second = screen.getByTitle('program 1').parentElement;
    Object.defineProperty(second, 'offsetLeft', { value: 250 });
    act(() => jest.advanceTimersByTime(60000));
    scroll.mockClear();
    fireEvent.click(screen.getByTitle('滚动到当前播放位置'));
    expect(scroll).toHaveBeenCalledWith({ left: 250, behavior: 'smooth' });
  } finally {
    if (original) HTMLElement.prototype.scrollTo = original;
    else delete HTMLElement.prototype.scrollTo;
  }
});
