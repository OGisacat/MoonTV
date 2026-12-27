/* eslint-env jest */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useSearchParams } from 'next/navigation';

import SearchPage from '@/app/search/page';

jest.mock('next/navigation', () => ({
  useSearchParams: jest.fn(),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@/lib/db.client', () => ({
  addSearchHistory: jest.fn(),
  getSearchHistory: async () => [],
  subscribeToDataUpdates: () => () => undefined,
}));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);
jest.mock('@/components/SearchSuggestions', () => () => null);
jest.mock('@/components/SearchResultFilter', () => () => null);
jest.mock('@/components/VideoCard', () => () => null);
jest.mock(
  '@/components/VirtualGrid',
  () =>
    ({ items }) =>
      items.map((item) => <div key={item.id}>{item.title}</div>)
);

const result = (title) => ({
  id: title,
  title,
  year: '2026',
  episodes: ['demo'],
});

beforeEach(() => {
  localStorage.setItem('defaultAggregateSearch', 'false');
  useSearchParams.mockReturnValue(new URLSearchParams('q=first'));
});

afterEach(() => {
  localStorage.clear();
  delete global.EventSource;
  delete global.fetch;
});

it('cancels superseded searches and ignores late replies for the same keyword', async () => {
  localStorage.setItem('fluidSearch', 'false');
  const requests = [];
  global.fetch = jest.fn(
    (url, options) =>
      new Promise((resolve) => {
        requests.push({
          signal: options?.signal,
          resolve: (title) =>
            resolve({
              ok: true,
              json: async () => ({ results: [result(title)] }),
            }),
        });
      })
  );
  const { rerender } = render(<SearchPage />);
  for (const q of ['second', 'first']) {
    useSearchParams.mockReturnValue(new URLSearchParams({ q }));
    rerender(<SearchPage />);
  }
  await act(async () => requests[2].resolve('current'));
  await act(async () => requests[0].resolve('old'));
  expect(screen.getByText('current')).toBeInTheDocument();
  expect(screen.queryByText('old')).toBeNull();
  expect(requests[0].signal.aborted).toBe(true);
  expect(requests[1].signal.aborted).toBe(true);
});

it('retries an unchanged keyword and closes the stream on history navigation', async () => {
  const streams = [];
  global.EventSource = class {
    constructor() {
      this.close = jest.fn();
      streams.push(this);
    }
  };
  const { rerender } = render(<SearchPage />);
  await act(async () => {
    streams[0].onmessage({ data: JSON.stringify({ type: 'complete' }) });
  });
  fireEvent.submit(screen.getByRole('textbox').form);
  expect(streams).toHaveLength(2);
  useSearchParams.mockReturnValue(new URLSearchParams());
  rerender(<SearchPage />);
  expect(streams[1].close).toHaveBeenCalledTimes(1);
});
