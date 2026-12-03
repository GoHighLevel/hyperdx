import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';

import SearchTotalCountChart from '@/components/SearchTotalCountChart';
import { useQueriedChartConfig } from '@/hooks/useChartConfig';

let mockTeamParallelizeWhenPossible: boolean | undefined;

jest.mock('@/api', () => ({
  __esModule: true,
  default: {
    useMe: () => ({
      data: {
        team: { parallelizeWhenPossible: mockTeamParallelizeWhenPossible },
      },
      isLoading: false,
    }),
  },
}));
jest.mock('@/hooks/useChartConfig', () => ({
  useQueriedChartConfig: jest.fn(),
}));
const config = {
  connection: 'test',
  from: { databaseName: 'db', tableName: 'logs' },
  timestampValueExpression: 'timestamp',
  select: 'count()',
  where: '',
  dateRange: [new Date(0), new Date(1000)] as [Date, Date],
};

beforeEach(() => {
  mockTeamParallelizeWhenPossible = undefined;
  jest.clearAllMocks();
});

it.each([
  { component: true, team: true, expected: true },
  { component: true, team: false, expected: false },
  { component: true, team: undefined, expected: undefined },
  { component: false, team: true, expected: false },
  { component: undefined, team: true, expected: undefined },
])(
  'forwards effective parallel execution with component=$component and team=$team',
  ({ component, team, expected }) => {
    mockTeamParallelizeWhenPossible = team;
    jest.mocked(useQueriedChartConfig).mockReturnValue({
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useQueriedChartConfig>);
    render(
      <SearchTotalCountChart
        config={config}
        queryKeyPrefix="search"
        enableParallelQueries={component}
      />,
      { wrapper: MantineProvider },
    );
    expect(
      jest.mocked(useQueriedChartConfig).mock.calls.at(-1)?.[1]
        ?.enableParallelQueries,
    ).toBe(expected);
  },
);
it('waits without reporting zero results while the first log page has priority', () => {
  jest
    .mocked(useQueriedChartConfig)
    .mockReturnValue({ isLoading: false, isError: false } as ReturnType<
      typeof useQueriedChartConfig
    >);
  render(
    <SearchTotalCountChart
      config={config}
      queryKeyPrefix="search"
      enabled={false}
    />,
    { wrapper: MantineProvider },
  );
  expect(
    jest.mocked(useQueriedChartConfig).mock.calls.at(-1)?.[1]?.enabled,
  ).toBe(false);
  expect(screen.getByTestId('search-total-count')).not.toHaveTextContent(
    '0 Results',
  );
});
it('reports a count failure independently instead of claiming there are zero matching logs', () => {
  jest
    .mocked(useQueriedChartConfig)
    .mockReturnValue({ isLoading: false, isError: true } as ReturnType<
      typeof useQueriedChartConfig
    >);
  render(<SearchTotalCountChart config={config} queryKeyPrefix="search" />, {
    wrapper: MantineProvider,
  });
  expect(screen.getByTestId('search-total-count')).toHaveTextContent(
    'Count unavailable',
  );
});
