import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { UseQueryResult } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  cleanedFacetName,
  FilterGroup,
  type FilterGroupProps,
  mergeJsonFacets,
} from '@/components/DBSearchPageFilters';
import { NestedFilterGroup } from '@/components/DBSearchPageFilters/NestedFilterGroup';
import {
  cleanClickHouseExpression,
  groupFacetsByBaseName,
  parseMapFieldName,
} from '@/components/DBSearchPageFilters/utils';
import {
  useGetValueCounts,
  useGetValuesDistribution,
} from '@/hooks/useMetadata';
import { usePermissions } from '@/usePermissions';

jest.mock('@/usePermissions', () => ({
  usePermissions: jest.fn(() => ({ canManageShared: true })),
}));

describe('cleanClickHouseExpression', () => {
  it('labels Lucene JSON string and numeric extraction with the original field path', () => {
    expect(
      cleanedFacetName(
        "if(JSONType(log, 'request.id') = 'String', JSONExtractString(log, 'request.id'), JSONExtractRaw(log, 'request.id'))",
      ),
    ).toBe('log.request.id');
  });
  it('gives extracted custom fields readable labels without changing their SQL', () => {
    expect(cleanedFacetName("JSONExtractString(log, 'request.id')")).toBe(
      'log.request.id',
    );
    expect(cleanedFacetName("arrayElement(json_payload, 'status_code')")).toBe(
      'json_payload.status_code',
    );
    expect(
      parseMapFieldName("JSONExtractString(log, 'request.id')"),
    ).toBeNull();
  });
  it('should remove toString wrapper', () => {
    expect(cleanClickHouseExpression('toString(ResourceAttributes)')).toBe(
      'ResourceAttributes',
    );
    expect(cleanClickHouseExpression('toString(user_data.name)')).toBe(
      'user_data.name',
    );
  });

  it('should convert backtick notation to clean dot notation', () => {
    expect(cleanClickHouseExpression('`host`.`arch`')).toBe('host.arch');
    expect(cleanClickHouseExpression('`host`.`os`.`type`')).toBe(
      'host.os.type',
    );
  });

  it('should handle mixed expressions', () => {
    expect(cleanClickHouseExpression('toString(`host`.`arch`)')).toBe(
      'host.arch',
    );
    expect(
      cleanClickHouseExpression('toString(`process`.`executable`.`name`)'),
    ).toBe('process.executable.name');
  });

  it('should return unchanged for already clean expressions', () => {
    expect(cleanClickHouseExpression("ResourceAttributes['host.arch']")).toBe(
      "ResourceAttributes['host.arch']",
    );
    expect(cleanClickHouseExpression('user_data.name')).toBe('user_data.name');
  });
});

jest.mock('@/hooks/useMetadata', () => ({
  useGetValueCounts: jest
    .fn()
    .mockReturnValue({ data: undefined, isFetching: false, error: undefined }),
  useGetValuesDistribution: jest
    .fn()
    .mockReturnValue({ data: undefined, isFetching: false, error: undefined }),
}));

describe('cleanedFacetName', () => {
  describe('basic functionality', () => {
    it('should return non-toString strings unchanged', () => {
      expect(cleanedFacetName('simple.field')).toBe('simple.field');
      expect(cleanedFacetName('column_name')).toBe('column_name');
      expect(cleanedFacetName('ResourceAttributes.service.name')).toBe(
        'ResourceAttributes.service.name',
      );
    });

    it('should handle empty strings', () => {
      expect(cleanedFacetName('')).toBe('');
    });

    it('should handle strings that do not start with toString', () => {
      expect(cleanedFacetName('notToString(field)')).toBe('notToString(field)');
      expect(cleanedFacetName("JSONExtractString(data, 'field')")).toBe(
        'data.field',
      );
    });
  });

  describe('JSON column cleaning', () => {
    it('should clean basic ResourceAttributes paths', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.`name`)'),
      ).toBe('ResourceAttributes.service.name');

      expect(
        cleanedFacetName('toString(ResourceAttributes.`hdx`.`sdk`.`version`)'),
      ).toBe('ResourceAttributes.hdx.sdk.version');
    });

    it('should handle mixed quoted and unquoted ResourceAttributes', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.name)'),
      ).toBe('ResourceAttributes.service.name');

      expect(
        cleanedFacetName('toString(ResourceAttributes.service.`name`)'),
      ).toBe('ResourceAttributes.service.name');
    });

    it('should handle deeply nested ResourceAttributes', () => {
      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`telemetry`.`sdk`.`language`)',
        ),
      ).toBe('ResourceAttributes.telemetry.sdk.language');

      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`cloud`.`provider`.`account`.`id`)',
        ),
      ).toBe('ResourceAttributes.cloud.provider.account.id');
    });

    it('should handle ResourceAttributes with special characters', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service-name`)'),
      ).toBe('ResourceAttributes.service-name');

      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.`version`)'),
      ).toBe('ResourceAttributes.service.version');

      expect(
        cleanedFacetName('toString(ResourceAttributes.`k8s`.`pod`.`name`)'),
      ).toBe('ResourceAttributes.k8s.pod.name');
    });

    it('should clean basic LogAttributes paths', () => {
      expect(
        cleanedFacetName('toString(LogAttributes.`severity`.`text`)'),
      ).toBe('LogAttributes.severity.text');

      expect(cleanedFacetName('toString(LogAttributes.`level`)')).toBe(
        'LogAttributes.level',
      );
    });

    it('should handle deeply nested LogAttributes', () => {
      expect(
        cleanedFacetName('toString(LogAttributes.`context`.`user`.`id`)'),
      ).toBe('LogAttributes.context.user.id');

      expect(
        cleanedFacetName('toString(LogAttributes.`http`.`request`.`method`)'),
      ).toBe('LogAttributes.http.request.method');
    });

    it('should handle Map access in ResourceAttributes', () => {
      expect(
        cleanedFacetName(
          "ResourceAttributes['http.request.headers.user-agent']",
        ),
      ).toBe('ResourceAttributes.http.request.headers.user-agent');
    });
  });

  describe('edge cases with Attributes', () => {
    it('should handle attributes with spaces', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service name`)'),
      ).toBe('ResourceAttributes.service name');

      expect(cleanedFacetName('toString(LogAttributes.`error message`)')).toBe(
        'LogAttributes.error message',
      );
    });

    it('should handle attributes with numbers', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.`v2`)'),
      ).toBe('ResourceAttributes.service.v2');

      expect(
        cleanedFacetName('toString(LogAttributes.`error`.`code`.`404`)'),
      ).toBe('LogAttributes.error.code.404');
    });
  });

  describe('real-world OpenTelemetry patterns', () => {
    // Common OTEL semantic conventions
    it('should handle service attributes', () => {
      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.`name`)'),
      ).toBe('ResourceAttributes.service.name');

      expect(
        cleanedFacetName('toString(ResourceAttributes.`service`.`version`)'),
      ).toBe('ResourceAttributes.service.version');

      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`service`.`instance`.`id`)',
        ),
      ).toBe('ResourceAttributes.service.instance.id');
    });

    it('should handle telemetry SDK attributes', () => {
      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`telemetry`.`sdk`.`name`)',
        ),
      ).toBe('ResourceAttributes.telemetry.sdk.name');

      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`telemetry`.`sdk`.`language`)',
        ),
      ).toBe('ResourceAttributes.telemetry.sdk.language');

      expect(
        cleanedFacetName(
          'toString(ResourceAttributes.`telemetry`.`sdk`.`version`)',
        ),
      ).toBe('ResourceAttributes.telemetry.sdk.version');
    });

    it('should handle HTTP attributes', () => {
      expect(cleanedFacetName('toString(LogAttributes.`http`.`method`)')).toBe(
        'LogAttributes.http.method',
      );

      expect(
        cleanedFacetName('toString(LogAttributes.`http`.`status_code`)'),
      ).toBe('LogAttributes.http.status_code');

      expect(cleanedFacetName('toString(LogAttributes.`http`.`url`)')).toBe(
        'LogAttributes.http.url',
      );
    });
  });
});

describe('mergeJsonFacets', () => {
  it('merges raw and normalized native JSON keys into one field', () => {
    expect(
      mergeJsonFacets(
        [
          { key: 'Body.`service`.`name`', value: ['api'] },
          { key: 'toString(Body.`service`.`name`)', value: ['worker'] },
        ],
        ['Body'],
      ),
    ).toEqual([
      {
        key: 'toString(Body.`service`.`name`)',
        value: ['api', 'worker'],
      },
    ]);
  });

  it('does not treat similarly prefixed flat columns as JSON paths', () => {
    expect(
      mergeJsonFacets([{ key: 'BodyText', value: ['message'] }], ['Body']),
    ).toEqual([{ key: 'BodyText', value: ['message'] }]);
  });
});

describe('parseMapFieldName', () => {
  it('should parse ResourceAttributes map access', () => {
    expect(parseMapFieldName("ResourceAttributes['service.name']")).toEqual({
      baseName: 'ResourceAttributes',
      propertyPath: 'service.name',
    });
  });

  it('should parse SpanAttributes map access', () => {
    expect(parseMapFieldName("SpanAttributes['http.method']")).toEqual({
      baseName: 'SpanAttributes',
      propertyPath: 'http.method',
    });
  });

  it('should parse single property access', () => {
    expect(parseMapFieldName("ResourceAttributes['service']")).toEqual({
      baseName: 'ResourceAttributes',
      propertyPath: 'service',
    });
  });

  it('should handle double quotes', () => {
    expect(parseMapFieldName('ResourceAttributes["service.name"]')).toEqual({
      baseName: 'ResourceAttributes',
      propertyPath: 'service.name',
    });
  });

  it('should parse dot notation JSON access', () => {
    expect(parseMapFieldName('user_data.name')).toEqual({
      baseName: 'user_data',
      propertyPath: 'name',
    });
  });

  it('should parse nested dot notation JSON access', () => {
    expect(parseMapFieldName('user_data.address.city')).toEqual({
      baseName: 'user_data',
      propertyPath: 'address.city',
    });
  });

  it('should handle ClickHouse expressions with toString wrapper', () => {
    expect(parseMapFieldName('toString(`host`.`arch`)')).toEqual({
      baseName: 'host',
      propertyPath: 'arch',
    });
    expect(
      parseMapFieldName('toString(`process`.`executable`.`name`)'),
    ).toEqual({
      baseName: 'process',
      propertyPath: 'executable.name',
    });
  });

  it('should handle ClickHouse backtick dot notation', () => {
    expect(parseMapFieldName('`host`.`arch`')).toEqual({
      baseName: 'host',
      propertyPath: 'arch',
    });
    expect(parseMapFieldName('`os`.`type`')).toEqual({
      baseName: 'os',
      propertyPath: 'type',
    });
    expect(parseMapFieldName('`process`.`executable`.`path`')).toEqual({
      baseName: 'process',
      propertyPath: 'executable.path',
    });
  });

  it('should return null for non-map fields', () => {
    expect(parseMapFieldName('service')).toBeNull();
    expect(parseMapFieldName('')).toBeNull();
    expect(parseMapFieldName('simple_field')).toBeNull();
  });
});

describe('groupFacetsByBaseName', () => {
  it('should group map-like facets by base name', () => {
    const facets = [
      { key: "ResourceAttributes['service.name']", value: ['web', 'api'] },
      { key: "ResourceAttributes['service.version']", value: ['1.0', '2.0'] },
      { key: "SpanAttributes['http.method']", value: ['GET', 'POST'] },
      { key: 'level', value: ['info', 'error'] },
    ];

    const result = groupFacetsByBaseName(facets);

    expect(result.grouped).toHaveLength(2);
    expect(result.nonGrouped).toHaveLength(1);
    expect(result.nonGrouped[0]).toEqual({
      key: 'level',
      value: ['info', 'error'],
    });

    // Check ResourceAttributes group
    const resourceAttrsGroup = result.grouped.find(
      g => g.key === 'ResourceAttributes',
    );
    expect(resourceAttrsGroup).toBeDefined();
    expect(resourceAttrsGroup!.children).toHaveLength(2);
    expect(resourceAttrsGroup!.children[0]).toEqual({
      key: "ResourceAttributes['service.name']",
      value: ['web', 'api'],
      propertyPath: 'service.name',
    });
    expect(resourceAttrsGroup!.children[1]).toEqual({
      key: "ResourceAttributes['service.version']",
      value: ['1.0', '2.0'],
      propertyPath: 'service.version',
    });

    // Check SpanAttributes group
    const spanAttrsGroup = result.grouped.find(g => g.key === 'SpanAttributes');
    expect(spanAttrsGroup).toBeDefined();
    expect(spanAttrsGroup!.children).toHaveLength(1);
    expect(spanAttrsGroup!.children[0]).toEqual({
      key: "SpanAttributes['http.method']",
      value: ['GET', 'POST'],
      propertyPath: 'http.method',
    });
  });

  it('should return empty groups when no map-like facets exist', () => {
    const facets = [
      { key: 'level', value: ['info', 'error'] },
      { key: 'service', value: ['web', 'api'] },
    ];

    const result = groupFacetsByBaseName(facets);

    expect(result.grouped).toHaveLength(0);
    expect(result.nonGrouped).toEqual(facets);
  });

  it('should handle empty facet list', () => {
    const result = groupFacetsByBaseName([]);

    expect(result.grouped).toHaveLength(0);
    expect(result.nonGrouped).toHaveLength(0);
  });
});

describe('FilterGroup', () => {
  const defaultProps: FilterGroupProps = {
    name: 'Test Filter',
    options: [
      { value: 'zebra', label: 'zebra' },
      { value: 'apple', label: 'apple' },
      { value: 'banana', label: 'banana' },
    ],
    selectedValues: { included: new Set(), excluded: new Set() },
    onChange: jest.fn(),
    onClearClick: jest.fn(),
    onOnlyClick: jest.fn(),
    onExcludeClick: jest.fn(),
    valuePins: {
      onPinClick: jest.fn(),
      isPinned: jest.fn().mockReturnValue(false),
    },
    onLoadMore: jest.fn(),
    loadMoreLoading: false,
    hasLoadedMore: false,
    isDefaultExpanded: true,
    chartConfig: {
      from: {
        databaseName: 'test_db',
        tableName: 'test_table',
      },
      select: '',
      where: '',
      whereLanguage: 'sql',
      timestampValueExpression: '',
      connection: 'test_connection',
      dateRange: [new Date('2024-01-01'), new Date('2024-01-02')],
    },
  };

  it('requests facet values when a collapsed field is expanded', async () => {
    const onExpand = jest.fn();
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        isDefaultExpanded={false}
        onExpand={onExpand}
      />,
    );

    await userEvent.click(screen.getByTestId('filter-group-control'));

    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('requests facet values for a field that starts expanded', () => {
    const onExpand = jest.fn();
    renderWithMantine(<FilterGroup {...defaultProps} onExpand={onExpand} />);

    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('stays collapsed when live results refresh or remount the field', async () => {
    const onExpandedChange = jest.fn();
    const { rerender, unmount } = renderWithMantine(
      <FilterGroup {...defaultProps} onExpandedChange={onExpandedChange} />,
    );
    const control = () => screen.getByTestId('filter-group-control');
    await userEvent.click(control());

    rerender(
      <MantineProvider>
        <Notifications />
        <FilterGroup {...defaultProps} onExpand={jest.fn()} />
      </MantineProvider>,
    );
    expect(control()).toHaveAttribute('aria-expanded', 'false');
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);

    unmount();
    renderWithMantine(
      <FilterGroup {...defaultProps} rememberedExpanded={false} />,
    );
    expect(control()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens an untouched field when a filter is applied and leaves it open', () => {
    const { rerender } = renderWithMantine(
      <FilterGroup {...defaultProps} isDefaultExpanded={false} />,
    );
    for (const isDefaultExpanded of [true, false]) {
      rerender(
        <MantineProvider>
          <Notifications />
          <FilterGroup
            {...defaultProps}
            isDefaultExpanded={isDefaultExpanded}
          />
        </MantineProvider>,
      );
      expect(screen.getByTestId('filter-group-control')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    }
  });

  it('requests facet values when distribution expands a collapsed field', async () => {
    const onExpand = jest.fn();
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        isDefaultExpanded={false}
        onExpand={onExpand}
      />,
    );

    await userEvent.click(
      screen.getByTestId('toggle-distribution-button-Test Filter'),
    );

    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('does not label a lazy field as having zero values before it loads', () => {
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        options={[]}
        isDefaultExpanded={false}
        showFilterCounts
      />,
    );

    expect(screen.getByText('Test Filter')).toBeInTheDocument();
    expect(screen.queryByText('(0)')).not.toBeInTheDocument();
  });

  it('shows loading instead of an empty result while lazy values are fetched', () => {
    renderWithMantine(
      <FilterGroup {...defaultProps} options={[]} optionsLoading />,
    );

    expect(
      screen.getByRole('status', { name: 'Loading values' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('No options found')).not.toBeInTheDocument();
  });

  it('keeps selected values first and reorders the remainder on count refresh', () => {
    const counts = jest.mocked(useGetValueCounts);
    counts.mockReturnValue({
      data: new Map([
        ['apple', '3'],
        ['banana', '54'],
        ['zebra', '173'],
      ]),
      isFetching: false,
      error: null,
    } as ReturnType<typeof useGetValueCounts>);
    const props = {
      ...defaultProps,
      showLogCounts: true,
      selectedValues: {
        included: new Set<string | boolean>(['apple']),
        excluded: new Set<string | boolean>(),
      },
    };
    const { rerender } = renderWithMantine(<FilterGroup {...props} />);
    const labels = () =>
      screen.getAllByText(/^(apple|banana|zebra)$/).map(e => e.textContent);
    expect(labels()).toEqual(['apple', 'zebra', 'banana']);
    counts.mockReturnValue({
      data: new Map([
        ['apple', '9007199254740993'],
        ['banana', '9007199254740992'],
        ['zebra', '0'],
      ]),
      isFetching: false,
      error: null,
    } as ReturnType<typeof useGetValueCounts>);
    rerender(
      <MantineProvider>
        <FilterGroup {...props} />
      </MantineProvider>,
    );
    expect(labels()).toEqual(['apple', 'banana', 'zebra']);
    counts.mockReturnValue({
      data: undefined,
      isFetching: false,
      error: null,
    } as ReturnType<typeof useGetValueCounts>);
  });

  it('falls back to alphabetical order when log counts are unavailable', () => {
    renderWithMantine(<FilterGroup {...defaultProps} />);

    const options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(3);
    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('apple');
    expect(labels[1]).toHaveTextContent('banana');
    expect(labels[2]).toHaveTextContent('zebra');
  });

  it('shows exact counts including zero without rounding large values', () => {
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([
        ['apple', '9007199254740993'],
        ['banana', '0'],
        ['zebra', '23'],
      ]),
      isFetching: false,
      error: null,
    } as any);
    renderWithMantine(<FilterGroup {...defaultProps} />);
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveTextContent('9,007,199,254,740,993');
    expect(
      screen.getByTestId('filter-count-Test Filter-banana'),
    ).toHaveTextContent('0');
    expect(
      screen.getByTestId('filter-count-Test Filter-zebra'),
    ).toHaveTextContent('23');
  });

  it('sorts unselected values by matching log count', () => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([
        ['apple', '9007199254740992'],
        ['banana', '9007199254740993'],
        ['zebra', '5'],
      ]),
      isFetching: false,
      error: null,
    } as unknown as ReturnType<typeof useGetValueCounts>);

    renderWithMantine(<FilterGroup {...defaultProps} />);

    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('banana');
    expect(labels[1]).toHaveTextContent('apple');
    expect(labels[2]).toHaveTextContent('zebra');
  });

  it('keeps selected values above higher-count unselected values', () => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([
        ['apple', '1'],
        ['banana', '5'],
        ['zebra', '10'],
      ]),
      isFetching: false,
      error: null,
    } as unknown as ReturnType<typeof useGetValueCounts>);

    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(['apple']),
          excluded: new Set(),
        }}
      />,
    );

    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('apple');
    expect(labels[1]).toHaveTextContent('zebra');
    expect(labels[2]).toHaveTextContent('banana');
  });

  it('retains previous counts with a refresh failure explanation', () => {
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([['apple', '12']]),
      isFetching: false,
      error: new Error('Limit exceeded'),
    } as any);
    renderWithMantine(<FilterGroup {...defaultProps} />);
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveTextContent('12');
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveAttribute('aria-label', expect.stringContaining('Refresh failed'));
  });

  it('does not request counts for collapsed fields or when disabled', () => {
    jest.mocked(useGetValueCounts).mockClear();
    const { unmount } = renderWithMantine(
      <FilterGroup {...defaultProps} isDefaultExpanded={false} />,
    );
    expect(useGetValueCounts).not.toHaveBeenCalled();
    unmount();
    renderWithMantine(<FilterGroup {...defaultProps} showLogCounts={false} />);
    expect(useGetValueCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false }),
    );
    expect(
      screen.queryByTestId('filter-count-Test Filter-apple'),
    ).not.toBeInTheDocument();
  });

  it('keeps numbers visible during refresh without a per-value spinner', () => {
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([['apple', '12']]),
      isFetching: true,
      error: null,
    } as any);
    renderWithMantine(<FilterGroup {...defaultProps} />);
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Updating; showing the previous completed count'),
    );
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveTextContent('12');
    expect(
      screen.getByTestId('filter-count-Test Filter-apple').querySelector('svg'),
    ).toBeNull();
  });

  it('displays accumulating counts as lower bounds, including partial zero', () => {
    jest.mocked(useGetValueCounts).mockReturnValueOnce({
      data: new Map([
        ['apple', '12'],
        ['banana', '0'],
      ]),
      isFetching: true,
      isPartial: true,
      error: null,
    } as any);
    renderWithMantine(<FilterGroup {...defaultProps} />);
    expect(
      screen.getByTestId('filter-count-Test Filter-apple'),
    ).toHaveTextContent('≥12');
    expect(
      screen.getByTestId('filter-count-Test Filter-banana'),
    ).toHaveTextContent('≥0');
    expect(
      screen.getByText('Counts so far · counting older logs'),
    ).toBeInTheDocument();
  });

  it('should show selected items first, then sort alphabetically', () => {
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(['zebra', 'apple']),
          excluded: new Set(),
        }}
      />,
    );

    const options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(3);
    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('apple');
    expect(labels[1]).toHaveTextContent('zebra');
    expect(labels[2]).toHaveTextContent('banana');
  });

  it('should show selected items first, then sort by counts, if percentages when they are enabled', () => {
    jest.mocked(useGetValuesDistribution).mockReturnValue({
      data: new Map([
        ['apple', 30],
        ['banana', 20],
        ['zebra', 50],
      ]),
      isFetching: false,
      error: null,
    } as UseQueryResult<Map<string, number>>);

    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(['banana']),
          excluded: new Set(),
        }}
      />,
    );

    const options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(3);
    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('banana'); // Selected
    expect(labels[1]).toHaveTextContent('zebra'); // 50%
    expect(labels[2]).toHaveTextContent('apple'); // 30%
  });

  it('should show percentages, if enabled', async () => {
    jest.mocked(useGetValuesDistribution).mockReturnValue({
      data: new Map([
        ['apple', 99.2],
        ['zebra', 0.6],
      ]),
      isFetching: false,
      error: null,
    } as UseQueryResult<Map<string, number>>);

    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(),
          excluded: new Set(),
        }}
      />,
    );

    const showPercentages = screen.getByTestId(
      'toggle-distribution-button-Test Filter',
    );
    await userEvent.click(showPercentages);

    const options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(3);
    const labels = screen.getAllByText(/%/);
    expect(labels[0]).toHaveTextContent('~99%'); // apple
    expect(labels[1]).toHaveTextContent('<1%'); // zebra
    expect(labels[2]).toHaveTextContent('<1%'); // banana
  });

  it('keeps developer columns fixed while leaving personal filters available', () => {
    jest.mocked(usePermissions).mockReturnValueOnce({ canManageShared: false });
    const onColumnToggle = jest.fn();
    renderWithMantine(
      <FilterGroup {...defaultProps} onColumnToggle={onColumnToggle} />,
    );
    expect(
      screen.queryByTestId('toggle-distribution-button-Test Filter'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('toggle-column-button-Test Filter'),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByTestId(/filter-checkbox-.+-input/).length,
    ).toBeGreaterThan(0);
    expect(onColumnToggle).not.toHaveBeenCalled();
  });

  it('should handle excluded items', () => {
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(['apple']),
          excluded: new Set(['zebra']),
        }}
      />,
    );

    const options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(3);
    const labels = screen.getAllByText(/apple|banana|zebra/);
    expect(labels[0]).toHaveTextContent('apple'); // included first
    expect(labels[1]).toHaveTextContent('zebra'); // excluded second
    expect(labels[2]).toHaveTextContent('banana'); // unselected last

    // Check that zebra is marked as excluded
    const excludedCheckbox = options[1];
    expect(excludedCheckbox).toHaveAttribute('data-indeterminate', 'true');
    expect(labels[1]).toHaveStyle({ color: 'var(--color-text-danger)' });
  });

  it('should handle more than MAX_FILTER_GROUP_ITEMS', async () => {
    const manyOptions = Array.from({ length: 15 }, (_, i) => ({
      value: `item${i}`,
      label: `item${i}`,
    }));

    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        options={manyOptions}
        selectedValues={{
          included: new Set(['item14']),
          excluded: new Set(['item13']),
        }}
      />,
    );

    // Should show MAX_FILTER_GROUP_ITEMS (10) by default
    let options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(10);

    // Selected items should be visible even if they would be beyond MAX_FILTER_GROUP_ITEMS
    const labels = screen.getAllByText(/item13|item14/);
    expect(labels[0]).toHaveTextContent('item14'); // included first
    expect(labels[1]).toHaveTextContent('item13'); // excluded second

    // Click "Show more"
    const showMoreButton = screen.getByText(/Show more/);
    await userEvent.click(showMoreButton);

    // Should show all items
    options = screen.getAllByTestId(/filter-checkbox-.+-input/);
    expect(options).toHaveLength(15);
  });

  it('should clear excluded values when clicking Only', async () => {
    const onOnlyClick = jest.fn();
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        selectedValues={{
          included: new Set(['apple']),
          excluded: new Set(['zebra']),
        }}
        onOnlyClick={onOnlyClick}
      />,
    );

    // Find and click the "Only" button for banana
    const bananaRow = screen
      .getByText('banana')
      .closest('.filterCheckbox') as HTMLElement;
    const onlyButton = within(bananaRow).getByText('Only');
    await userEvent.click(onlyButton);

    // Verify onOnlyClick was called
    expect(onOnlyClick).toHaveBeenCalledWith('banana');
  });

  it('should filter options when searching', async () => {
    renderWithMantine(
      <FilterGroup
        {...defaultProps}
        isDefaultExpanded={true}
        options={[
          { value: 'apple123', label: 'apple123' },
          { value: 'apple456', label: 'apple456' },
          { value: 'banana', label: 'banana' },
          { value: 'cherry', label: 'cherry' },
          { value: 'date', label: 'date' },
          { value: 'elderberry', label: 'elderberry' },
        ]}
      />,
    );

    // Type in search box (shown when expanded and >5 options)
    const searchInput = screen.getByPlaceholderText('Search values...');
    await userEvent.type(searchInput, 'apple');

    const labels = screen.getAllByText(/apple123|apple456/);
    expect(labels).toHaveLength(2);
    expect(labels[0]).toHaveTextContent('apple123');
    expect(labels[1]).toHaveTextContent('apple456');

    // Verify banana is not shown
    expect(screen.queryByText('banana')).not.toBeInTheDocument();
  });

  it('Should allow opening the filter group', async () => {
    renderWithMantine(
      <FilterGroup {...defaultProps} isDefaultExpanded={false} />,
    );

    // Verify the filter group is closed
    expect(
      (await screen.findByTestId('filter-group-panel')).getAttribute(
        'aria-hidden',
      ),
    ).toBe('true');

    // Find and click the filter group header
    const header = await screen.findByTestId('filter-group-control');
    await userEvent.click(header);

    // Verify the filter group is open
    expect(
      (await screen.findByTestId('filter-group-panel')).getAttribute(
        'aria-hidden',
      ),
    ).toBe('false');
  });

  it('should not render children when collapsed', () => {
    renderWithMantine(
      <FilterGroup {...defaultProps} isDefaultExpanded={false} />,
    );

    // Checkboxes should not be in the DOM when collapsed
    expect(screen.queryAllByTestId(/filter-checkbox-input/)).toHaveLength(0);
  });

  it('should render children when expanded', () => {
    renderWithMantine(
      <FilterGroup {...defaultProps} isDefaultExpanded={true} />,
    );

    expect(screen.getAllByTestId(/filter-checkbox-.+-input/)).toHaveLength(3);
  });

  // https://github.com/hyperdxio/hyperdx/issues/2576 — an empty map attribute
  // key (e.g. LogAttributes['']) yields an empty name, which Mantine rejects
  // as an Accordion.Item value and crashes the filter panel.
  it('should render a placeholder instead of crashing when name is empty', () => {
    renderWithMantine(<FilterGroup {...defaultProps} name="" />);

    expect(screen.getByText('(empty)')).toBeInTheDocument();
  });
});

describe('NestedFilterGroup', () => {
  const defaultNestedProps = {
    name: 'ResourceAttributes',
    childFilters: [
      { key: 'attr1', value: ['val1', 'val2'], propertyPath: 'service.name' },
      { key: 'attr2', value: ['val3'], propertyPath: 'host.name' },
    ],
    onChange: jest.fn(),
    onClearClick: jest.fn(),
    onOnlyClick: jest.fn(),
    onExcludeClick: jest.fn(),
    onPinClick: jest.fn(),
    isPinned: jest.fn().mockReturnValue(false),
    onLoadMore: jest.fn(),
    loadMoreLoading: {} as Record<string, boolean>,
    hasLoadedMore: {} as Record<string, boolean>,
    chartConfig: {
      from: { databaseName: 'test_db', tableName: 'test_table' },
      select: '',
      where: '',
      whereLanguage: 'sql',
      timestampValueExpression: '',
      connection: 'test_connection',
      dateRange: [new Date('2024-01-01'), new Date('2024-01-02')],
    },
  };

  it('should not render child FilterGroups when collapsed', () => {
    renderWithMantine(
      <NestedFilterGroup {...defaultNestedProps} isDefaultExpanded={false} />,
    );

    expect(screen.queryAllByTestId(/nested-filter-group-attr/)).toHaveLength(0);
  });

  it('should allow reopening after close (panel stays accessible)', async () => {
    renderWithMantine(
      <NestedFilterGroup {...defaultNestedProps} isDefaultExpanded={false} />,
    );

    // Initially closed
    const panel = screen.getByTestId('nested-filter-group-panel');
    expect(panel).toHaveAttribute('aria-hidden', 'true');

    // Open the group
    const control = screen.getByTestId('nested-filter-group-control');
    await userEvent.click(control);
    expect(panel).toHaveAttribute('aria-hidden', 'false');

    // Close the group
    await userEvent.click(control);
    expect(panel).toHaveAttribute('aria-hidden', 'true');

    // Reopen the group — should not be stuck closed
    await userEvent.click(control);
    expect(panel).toHaveAttribute('aria-hidden', 'false');
  });
});

describe('first-results priority for saved filter values', () => {
  it('does not start value counts for an expanded pinned field before log results are ready', () => {
    jest.mocked(useGetValueCounts).mockClear();
    renderWithMantine(
      <FilterGroup
        name="pod_name"
        options={[{ value: 'saved-pod', label: 'saved-pod' }]}
        selectedValues={{
          included: new Set(['saved-pod']),
          excluded: new Set(),
        }}
        onChange={jest.fn()}
        onClearClick={jest.fn()}
        onOnlyClick={jest.fn()}
        onExcludeClick={jest.fn()}
        valuePins={{ isPinned: () => true, onPinClick: jest.fn() }}
        onLoadMore={jest.fn()}
        loadMoreLoading={false}
        hasLoadedMore={false}
        isDefaultExpanded
        showLogCounts
        queryEnabled={false}
        chartConfig={{
          connection: 'conn',
          from: { databaseName: 'db', tableName: 'logs' },
          timestampValueExpression: 'timestamp',
          select: '',
          where: '',
          dateRange: [new Date(0), new Date(1000)],
        }}
      />,
    );
    expect(useGetValueCounts).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });
});
