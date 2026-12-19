import { useId, useMemo, useState } from 'react';
import { Button, Code, Group, Stack, Text } from '@mantine/core';

import PreviewCopyButton from './PreviewCopyButton';

export const MAX_PREVIEW_CHARS = 20_000;
const MAX_PREVIEW_LINES = 500;

/** Inspect only the preview prefix, even when the diagnostic is many megabytes. */
export function getTextPreview(text: string) {
  let end = Math.min(text.length, MAX_PREVIEW_CHARS);
  let lines = 1;
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n' && ++lines > MAX_PREVIEW_LINES) {
      end = i;
      break;
    }
  }
  if (end < text.length && end > 0) {
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
  }
  return { text: text.slice(0, end), truncated: end < text.length };
}

/** Full content remains available without mounting it in an editor or the DOM. */
export default function BoundedTextPreview({
  text,
  label = 'Error text',
  enableCopy = true,
  copyButtonSize = 'md',
}: {
  text: string;
  label?: string;
  enableCopy?: boolean;
  copyButtonSize?: 'xs' | 'md';
}) {
  const preview = useMemo(() => getTextPreview(text), [text]);
  const noticeId = useId();
  const [status, setStatus] = useState('');

  const download = () => {
    let url: string | undefined;
    try {
      url = URL.createObjectURL(
        new Blob([text], { type: 'text/plain;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'diagnostic.txt';
      link.click();
      setStatus('Download started');
    } catch {
      setStatus('Download failed. Try copying the full text.');
    } finally {
      if (url != null) {
        const objectUrl = url;
        // Let the browser begin consuming the object URL before releasing it.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  };

  return (
    <Stack gap="xs" w="100%" miw={0}>
      <Code
        block
        role="region"
        aria-label={`${label}${preview.truncated ? ' (truncated)' : ''}`}
        aria-describedby={preview.truncated ? noticeId : undefined}
        tabIndex={0}
        style={{
          whiteSpace: preview.truncated ? 'pre' : 'pre-wrap',
          maxHeight: '24rem',
          overflow: 'auto',
          maxWidth: '100%',
        }}
      >
        {preview.text}
      </Code>
      {preview.truncated && (
        <>
          <Text id={noticeId} size="sm" c="dimmed">
            Showing {preview.text.length.toLocaleString()} of{' '}
            {text.length.toLocaleString()} characters. Download
            {enableCopy ? ' or copy' : ''} the full text.
          </Text>
          <Group gap="xs">
            {enableCopy && (
              <div
                className="position-relative"
                style={{ minWidth: 100, minHeight: 36 }}
              >
                <PreviewCopyButton
                  text={text}
                  size={copyButtonSize}
                  onCopy={success =>
                    setStatus(
                      success
                        ? 'Copied full text'
                        : 'Copy failed. Download the full text instead.',
                    )
                  }
                />
              </div>
            )}
            <Button variant="secondary" size="sm" onClick={download}>
              Download full text
            </Button>
          </Group>
          <Text size="sm" role="status" aria-live="polite">
            {status}
          </Text>
        </>
      )}
    </Stack>
  );
}
