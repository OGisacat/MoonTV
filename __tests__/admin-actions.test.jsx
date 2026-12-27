/* eslint-env jest */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import DataMigration from '@/components/DataMigration';

import AdminPage from '@/app/admin/page';

jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);
jest.mock('@/lib/auth', () => ({ getAuthInfoFromBrowserCookie: () => null }));

const originalFetch = global.fetch;
const builtIn = { key: 'stock', name: '内置源', from: 'config' };
const custom = { key: 'local', name: '自定义源', from: 'custom' };
const config = (sources) => ({
  ok: true,
  json: async () => ({ Role: 'owner', Config: { SourceConfig: sources } }),
});

beforeEach(() => {
  global.fetch = jest.fn();
});

afterEach(() => {
  global.fetch = originalFetch;
});

it('shows a failed configuration request and retries without reloading the page', async () => {
  fetch
    .mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ error: '服务暂时不可用' }),
    })
    .mockResolvedValueOnce(config([]));
  render(<AdminPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('服务暂时不可用');
  fireEvent.click(screen.getByText('重试'));
  expect(await screen.findByText('视频源配置')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps drag announcements outside the three sortable tables', async () => {
  fetch.mockResolvedValueOnce(config([builtIn]));
  render(<AdminPage />);
  for (const tab of ['视频源配置', '直播源配置', '分类配置']) {
    fireEvent.click(await screen.findByText(tab));
  }
  const tables = screen.getAllByRole('table');
  expect(tables).toHaveLength(3);
  for (const table of tables) {
    expect(table.querySelector(':scope > div')).toBeNull();
  }
});

async function selectAll() {
  render(<AdminPage />);
  fireEvent.click(await screen.findByText('视频源配置'));
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.click(screen.getByText('批量删除'));
}

it('shows a dismissible warning instead of deleting configuration sources', async () => {
  fetch.mockResolvedValueOnce(config([builtIn]));
  await selectAll();
  expect(screen.getByText('没有可删除的视频源')).toBeInTheDocument();
  fireEvent.click(screen.getByText('确定'));
  expect(screen.queryByText('没有可删除的视频源')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('counts and submits only deletable sources in a mixed selection', async () => {
  fetch
    .mockResolvedValueOnce(config([builtIn, custom]))
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce(config([builtIn]));
  await selectAll();
  expect(screen.getByText(/确定删除 1 个自定义视频源/)).toHaveTextContent(
    '跳过 1 个'
  );
  fireEvent.click(screen.getByText('确认'));
  expect(await screen.findByText('批量删除成功')).toBeInTheDocument();
  expect(fetch.mock.calls[1][0]).toBe('/api/admin/source');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    action: 'batch_delete',
    keys: ['local'],
  });
  expect(screen.getByText('内置源')).toBeInTheDocument();
  expect(screen.queryByText('自定义源')).toBeNull();
});

it('waits for explicit confirmation before sending a backup and allows cancellation', async () => {
  fetch.mockResolvedValue({
    ok: false,
    json: async () => ({ error: '测试请求' }),
  });
  const { container } = render(<DataMigration />);
  const file = new File(['sample'], 'sample.dat');
  fireEvent.change(container.querySelector('input[type="file"]'), {
    target: { files: [file] },
  });
  fireEvent.change(screen.getByPlaceholderText('输入导出时的加密密码'), {
    target: { value: 'sample' },
  });
  fireEvent.click(screen.getByText('导入数据'));
  expect(screen.getByText(/sample.dat.*清空/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('取消'));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('导入数据'));
  fireEvent.click(screen.getByText('确认覆盖并导入'));
  await waitFor(() => expect(screen.getByText('导入失败')).toBeInTheDocument());
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('/api/admin/data_migration/import');
  expect(fetch.mock.calls[0][1].body.get('file').name).toBe('sample.dat');
});
