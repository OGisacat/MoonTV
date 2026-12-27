/* eslint-env jest */
import { fireEvent, render, screen } from '@testing-library/react';

import EpisodeSelector from '@/components/EpisodeSelector';

jest.mock('next/navigation', () => ({ useRouter: () => ({}) }));
jest.mock('@/lib/utils', () => ({}));

const props = { episodes_titles: [], totalEpisodes: 120 };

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
