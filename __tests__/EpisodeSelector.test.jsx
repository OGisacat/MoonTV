/* eslint-env jest */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';

import { getVideoResolutionFromM3u8 } from '@/lib/utils';

import EpisodeSelector from '@/components/EpisodeSelector';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/lib/utils', () => ({
  getVideoResolutionFromM3u8: jest.fn(),
  processImageUrl: (url) => url,
}));

const props = { episodes_titles: [], totalEpisodes: 120 };
const sources = [
  {
    source: 'a',
    id: '1',
    source_name: '源甲',
    title: 'A & B',
    episodes: ['a1.m3u8', 'a2.m3u8'],
  },
  {
    source: 'b',
    id: '1',
    source_name: '源乙',
    title: 'A & B',
    episodes: ['b1.m3u8', 'b2.m3u8'],
  },
];
const panel = {
  ...props,
  currentSource: 'b',
  currentId: '1',
  videoTitle: 'A & B',
  availableSources: sources,
};
const speed = { quality: '1080p', loadSpeed: '3 MB/s', pingTime: 12 };

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  getVideoResolutionFromM3u8.mockResolvedValue(speed);
});

beforeAll(() => {
  // jsdom does not implement scrolling the page tabs into view.
  HTMLElement.prototype.scrollTo = jest.fn();
});

afterAll(() => {
  delete HTMLElement.prototype.scrollTo;
});

it('follows playback across a page boundary in both directions', () => {
  const { rerender } = render(<EpisodeSelector {...props} value={50} />);
  expect(screen.getByText('50')).toBeInTheDocument();
  rerender(<EpisodeSelector {...props} value={51} />);
  expect(screen.getByText('51')).toBeInTheDocument();
  expect(screen.queryByText('50')).not.toBeInTheDocument();
  rerender(<EpisodeSelector {...props} value={50} />);
  expect(screen.getByText('50')).toBeInTheDocument();
});

it('preserves manual browsing on unrelated updates and follows a new episode', () => {
  const onChange = jest.fn();
  const { rerender } = render(
    <EpisodeSelector {...props} value={2} onChange={onChange} />
  );
  fireEvent.click(screen.getByText('101-120'));
  rerender(
    <EpisodeSelector
      {...props}
      value={2}
      onChange={onChange}
      watchedEpisodes={{ 106: Date.now() }}
    />
  );
  fireEvent.click(screen.getByText('106'));
  expect(onChange).toHaveBeenCalledWith(105);
  rerender(<EpisodeSelector {...props} value={3} />);
  expect(screen.getByText('3')).toBeInTheDocument();
});

it('keeps a valid page when changing sources or restoring stale history', () => {
  const { rerender } = render(<EpisodeSelector {...props} value={110} />);
  expect(screen.getByText('110')).toBeInTheDocument();
  fireEvent.click(screen.getByText('换源'));
  rerender(<EpisodeSelector {...props} totalEpisodes={30} value={110} />);
  fireEvent.click(screen.getByText('选集'));
  expect(screen.getByText('1')).toBeInTheDocument();
  expect(screen.getByText('30')).toBeInTheDocument();
  rerender(<EpisodeSelector {...props} totalEpisodes={1} value={1} />);
  expect(screen.queryByText('选集')).not.toBeInTheDocument();
  expect(screen.getByText('暂无可用的换源')).toBeInTheDocument();
});

it('uses the correct page when reversed and when the page size changes', () => {
  const { rerender } = render(<EpisodeSelector {...props} value={42} />);
  fireEvent.click(screen.getByLabelText('倒序显示'));
  fireEvent.click(screen.getByText('120-101'));
  expect(screen.getByText('120')).toBeInTheDocument();
  rerender(<EpisodeSelector {...props} value={42} episodesPerPage={20} />);
  expect(screen.getByText('42')).toBeInTheDocument();
  expect(screen.getByText('60')).toBeInTheDocument();
  expect(screen.queryByText('40')).not.toBeInTheDocument();
});

it('switches sources without reordering the input, then returns to search', () => {
  localStorage.setItem('enableOptimization', 'false');
  const onSourceChange = jest.fn();
  const available = [...sources];
  render(
    <EpisodeSelector
      {...panel}
      availableSources={available}
      onSourceChange={onSourceChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '换源' }));
  expect(screen.getAllByText(/^源/)[0]).toHaveTextContent('源乙');
  expect(available).toEqual(sources);
  const current = screen.getByRole('button', { name: '当前播放源 源乙' });
  expect(current).toBeDisabled();
  fireEvent.click(current);
  expect(onSourceChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '切换到 源甲' }));
  expect(onSourceChange).toHaveBeenCalledWith('a', '1', 'A & B');
  expect(getVideoResolutionFromM3u8).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/点击去搜索/));
  expect(mockPush).toHaveBeenCalledWith('/search?q=A%20%26%20B');
});

it('switches both sort directions and selects a named episode by index', () => {
  const onChange = jest.fn();
  render(
    <EpisodeSelector
      {...props}
      totalEpisodes={4}
      episodesPerPage={2}
      episodes_titles={['第1集', '第2集', '第3集', '尾声']}
      onChange={onChange}
    />
  );
  fireEvent.click(screen.getByLabelText('倒序显示'));
  fireEvent.click(screen.getByText('4-3'));
  expect(screen.getAllByText(/^(尾声|3)$/)[0]).toHaveTextContent('尾声');
  fireEvent.click(screen.getByText('尾声'));
  expect(onChange).toHaveBeenCalledWith(3);
  fireEvent.click(screen.getByLabelText('正序显示'));
  expect(screen.getAllByText(/^(尾声|3)$/)[0]).toHaveTextContent('3');
  fireEvent.click(screen.getByText('1-2'));
  fireEvent.click(screen.getByText('1'));
  expect(onChange).toHaveBeenLastCalledWith(0);
});

it('reuses successful measurements and keeps a failed source selectable', async () => {
  getVideoResolutionFromM3u8.mockRejectedValueOnce(new Error('timeout'));
  const onSourceChange = jest.fn();
  render(
    <EpisodeSelector
      {...panel}
      precomputedVideoInfo={new Map([['b-1', speed]])}
      onSourceChange={onSourceChange}
    />
  );
  expect(getVideoResolutionFromM3u8).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('换源'));
  expect(await screen.findByText('检测失败')).toBeInTheDocument();
  expect(screen.getByText('1080p')).toBeInTheDocument();
  expect(screen.getByText('3 MB/s')).toBeInTheDocument();
  expect(screen.getByText('12ms')).toBeInTheDocument();
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledTimes(1);
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledWith('a2.m3u8');
  fireEvent.click(screen.getByText('源甲'));
  expect(onSourceChange).toHaveBeenCalledWith('a', '1', 'A & B');
});

it('does not launch queued measurements after leaving the sources tab', async () => {
  let finish;
  getVideoResolutionFromM3u8.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  render(<EpisodeSelector {...panel} />);
  fireEvent.click(screen.getByText('换源'));
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('选集'));
  await act(async () => finish(speed));
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledTimes(1);
  getVideoResolutionFromM3u8.mockResolvedValueOnce({ ...speed, quality: '4K' });
  fireEvent.click(screen.getByText('换源'));
  expect(await screen.findByText('4K')).toBeInTheDocument();
  expect(screen.getByText('1080p')).toBeInTheDocument();
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledTimes(2);
});

it('measures a single-episode source only once on strict-mode mount', async () => {
  const movie = { ...sources[0], episodes: ['movie.m3u8'] };
  render(
    <StrictMode>
      <EpisodeSelector
        {...panel}
        totalEpisodes={1}
        availableSources={[movie]}
      />
    </StrictMode>
  );
  expect(await screen.findByText('1080p')).toBeInTheDocument();
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledTimes(1);
  expect(getVideoResolutionFromM3u8).toHaveBeenCalledWith('movie.m3u8');
});
