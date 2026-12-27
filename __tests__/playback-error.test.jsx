/* eslint-env jest */
import { fireEvent, render, screen } from '@testing-library/react';
import Artplayer from 'artplayer';

import PlayPage from '@/app/play/page';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
let mockParams;
jest.mock('artplayer', () => jest.fn());
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockParams,
}));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);

const originalFetch = global.fetch;
const originalLocation = Object.getOwnPropertyDescriptor(window, 'location');
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  global.fetch = jest.fn().mockResolvedValue({ ok: false });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload: jest.fn() },
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
  Object.defineProperty(window, 'location', originalLocation);
});

it('returns to an encoded search or reloads the page after a failed lookup', async () => {
  mockParams = new URLSearchParams({ title: 'A & B' });
  render(<PlayPage />);
  fireEvent.click(await screen.findByRole('button', { name: /重新尝试/ }));
  expect(Artplayer).not.toHaveBeenCalled();
  expect(window.location.reload).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: /返回搜索/ }));
  expect(mockRouter.push).toHaveBeenCalledWith('/search?q=A%20%26%20B');
  expect(mockRouter.back).not.toHaveBeenCalled();
});

it('returns to the previous page when there is no title to search', async () => {
  jest.spyOn(window.history, 'length', 'get').mockReturnValue(2);
  mockParams = new URLSearchParams();
  render(<PlayPage />);
  fireEvent.click(await screen.findByRole('button', { name: /返回上页/ }));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  expect(mockRouter.push).not.toHaveBeenCalled();
});

it('returns home instead of trapping a direct visitor on the error screen', async () => {
  jest.spyOn(window.history, 'length', 'get').mockReturnValue(1);
  mockParams = new URLSearchParams();
  render(<PlayPage />);
  fireEvent.click(await screen.findByRole('button', { name: /返回上页/ }));
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  expect(mockRouter.back).not.toHaveBeenCalled();
});
