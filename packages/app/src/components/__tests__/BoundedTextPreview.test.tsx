import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';

import BoundedTextPreview, {
  getTextPreview,
  MAX_PREVIEW_CHARS,
} from '@/components/BoundedTextPreview';

describe('getTextPreview', () => {
  it.each(['', '   ', 'SELECT 1', 'x'.repeat(MAX_PREVIEW_CHARS)])(
    'preserves content within the limits (%#)',
    text => {
      expect(getTextPreview(text)).toEqual({ text, truncated: false });
    },
  );

  it('bounds the first character beyond the limit', () => {
    const result = getTextPreview('x'.repeat(MAX_PREVIEW_CHARS + 1));
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBe(MAX_PREVIEW_CHARS);
  });

  it('preserves 500 lines but clips a 501st line', () => {
    const text = 'x\n'.repeat(499) + 'x';
    expect(getTextPreview(text).truncated).toBe(false);
    expect(getTextPreview(text + '\nx')).toEqual({ text, truncated: true });
  });

  it('does not split a surrogate pair at the character boundary', () => {
    const prefix = 'x'.repeat(MAX_PREVIEW_CHARS - 1);
    expect(getTextPreview(prefix + '😀tail')).toEqual({
      text: prefix,
      truncated: true,
    });
  });
});

describe('BoundedTextPreview', () => {
  function preview(text: string) {
    return render(
      <MantineProvider>
        <BoundedTextPreview text={text} />
      </MantineProvider>,
    );
  }

  it('displays an HTML gateway response literally without creating executable elements', () => {
    const html =
      '<html><script>alert(1)</script><img src=x onerror=alert(1)>413 Request Entity Too Large</html>';
    const { container } = preview(html);
    expect(screen.getByRole('region', { name: 'Error text' }).textContent).toBe(
      html,
    );
    expect(container.querySelector('script, img, iframe')).toBeNull();
  });

  it('downloads the full original UTF-8 content and releases the object URL', async () => {
    jest.useFakeTimers();
    const text = '你好😀\n'.repeat(10_000);
    const createObjectURL = jest.fn((_blob: Blob) => 'blob:test');
    const revokeObjectURL = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL,
    });
    let downloadedName = '';
    const click = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download;
      });
    preview(text);
    fireEvent.click(screen.getByRole('button', { name: 'Download full text' }));
    expect(downloadedName).toBe('diagnostic.txt');
    const blob: Blob = createObjectURL.mock.calls[0][0];
    const read = new Promise<string>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(await read).toBe(text);
    expect(screen.getByRole('status').textContent).toBe('Download started');
    expect(revokeObjectURL).not.toHaveBeenCalled();
    act(() => jest.runAllTimers());
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
    click.mockRestore();
    jest.useRealTimers();
  });

  it('reports download failure rather than claiming success', () => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => {
        throw new Error('download blocked');
      },
    });
    preview('x'.repeat(20_001));
    fireEvent.click(screen.getByRole('button', { name: 'Download full text' }));
    expect(screen.getByRole('status').textContent).toContain('Download failed');
  });
});
