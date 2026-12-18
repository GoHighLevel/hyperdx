import { format } from '@hyperdx/common-utils/dist/sqlFormatter';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';

import { SQLPreview } from '@/components/ChartSQLPreview';

jest.mock('@hyperdx/common-utils/dist/sqlFormatter', () => ({
  format: jest.fn((text: string) => `formatted: ${text}`),
}));
jest.mock('@/hooks/useChartConfig', () => ({
  useRenderedSqlChartConfig: jest.fn(),
}));
jest.mock('@/utils/codeMirror', () => ({ clickhouseSql: jest.fn(() => []) }));
jest.mock('@uiw/react-codemirror', () => ({
  __esModule: true,
  default: ({ value }: { value: string }) => (
    <pre data-testid="editor">{value}</pre>
  ),
  EditorView: { lineWrapping: {} },
}));
jest.mock('../PreviewCopyButton', () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => (
    <button onClick={() => navigator.clipboard.writeText(text)}>Copy</button>
  ),
}));

describe('SQLPreview bounded rendering', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
    });
  });

  function preview(data: string, enableCopy = true) {
    return render(
      <MantineProvider>
        <SQLPreview data={data} enableCopy={enableCopy} />
      </MantineProvider>,
    );
  }

  it('preserves the formatted editor for ordinary SQL', () => {
    preview('SELECT 1');
    expect(screen.getByTestId('editor').textContent).toBe(
      'formatted: SELECT 1',
    );
    expect(format).toHaveBeenCalledWith('SELECT 1');
  });

  it('never formats or highlights a 5 MB statement, and copies all of it', () => {
    const sql = `SELECT '${'x'.repeat(5_000_000)}'`;
    preview(sql);
    expect(jest.mocked(format).mock.calls.length).toBe(0);
    expect(screen.queryByTestId('editor')).toBeNull();
    const region = screen.getByRole('region', {
      name: 'SQL preview (truncated)',
    });
    expect(region.textContent!.length).toBeLessThanOrEqual(20_000);
    expect(region.getAttribute('tabindex')).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(sql);
  });

  it('bounds short statements with excessive lines before formatting', () => {
    preview('x\n'.repeat(50_000));
    expect(jest.mocked(format).mock.calls.length).toBe(0);
    const region = screen.getByRole('region', {
      name: 'SQL preview (truncated)',
    });
    expect(region.textContent!.split('\n').length).toBeLessThanOrEqual(500);
  });

  it('retains full-content access for an oversized preview without the optional copy control', () => {
    preview('x'.repeat(20_001), false);
    expect(
      screen.getByRole('button', { name: 'Download full text' }),
    ).toBeTruthy();
  });
});
