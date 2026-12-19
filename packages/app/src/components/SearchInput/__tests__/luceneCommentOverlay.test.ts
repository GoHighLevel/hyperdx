import { syncLuceneCommentOverlay } from '@/components/SearchInput/luceneCommentOverlay';

it('matches native text metrics, wrapping width, position and scroll offsets', () => {
  const container = document.createElement('div');
  const input = document.createElement('textarea');
  const overlay = document.createElement('pre');
  container.append(input, overlay);
  document.body.append(container);
  input.style.cssText =
    'border:0;font-family:monospace;font-size:12px;line-height:18.6px;padding:4.5px 22px 4.5px 10px;width:320.25px;height:65px;letter-spacing:0.2px;white-space:pre-wrap;overflow-wrap:break-word;word-break:break-all;tab-size:8';
  jest
    .spyOn(input, 'getBoundingClientRect')
    .mockReturnValue({ left: 100.5, top: 70 } as DOMRect);
  jest
    .spyOn(container, 'getBoundingClientRect')
    .mockReturnValue({ left: 90, top: 65.5 } as DOMRect);
  Object.defineProperties(input, {
    offsetWidth: { value: 320 },
    clientWidth: { value: 305 },
    offsetHeight: { value: 65 },
    clientHeight: { value: 65 },
  });
  input.scrollTop = 24;
  input.scrollLeft = 8;
  syncLuceneCommentOverlay(input, overlay);
  expect(overlay).toHaveStyle({
    fontFamily: 'monospace',
    fontSize: '12px',
    lineHeight: '18.6px',
    paddingTop: '4.5px',
    paddingRight: '22px',
    letterSpacing: '0.2px',
    width: '305.25px',
    height: '65px',
    left: '10.5px',
    top: '4.5px',
    overflowWrap: 'break-word',
  });
  expect(overlay.scrollTop).toBe(24);
  expect(overlay.scrollLeft).toBe(8);
  container.remove();
});
