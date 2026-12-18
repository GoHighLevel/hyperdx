import type { ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';

import PreviewCopyButton from '@/components/PreviewCopyButton';

let mockSuccess = true;
let mockCopiedText = '';
jest.mock('react-copy-to-clipboard', () => ({
  __esModule: true,
  default: ({
    text,
    onCopy,
    children,
  }: {
    text: string;
    onCopy: (text: string, success: boolean) => void;
    children: ReactNode;
  }) => (
    <div
      onClick={() => {
        mockCopiedText = text;
        onCopy(text, mockSuccess);
      }}
    >
      {children}
    </div>
  ),
}));

it.each([true, false])('reports the actual clipboard result (%s)', success => {
  mockSuccess = success;
  const onCopy = jest.fn();
  render(
    <MantineProvider>
      <PreviewCopyButton text="complete diagnostic" onCopy={onCopy} />
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  expect(mockCopiedText).toBe('complete diagnostic');
  expect(onCopy).toHaveBeenCalledWith(success);
  expect(screen.getByRole('button').textContent).toBe(
    success ? 'Copied!' : 'Copy',
  );
});
