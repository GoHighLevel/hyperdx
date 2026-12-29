import { SearchPage } from '../../page-objects/SearchPage';
import { expect, test } from '../../utils/base-test';

test.describe('Relative time range', { tag: '@relative-time' }, () => {
  let searchPage: SearchPage;

  const urlParam = (name: string) =>
    new URL(searchPage.page.url()).searchParams.get(name);

  test.beforeEach(async ({ page }) => {
    searchPage = new SearchPage(page);
    await searchPage.goto();
    await expect(searchPage.form).toBeVisible();
  });

  test('should keep the default range relative after running a search', async () => {
    await expect(searchPage.timePicker.input).toHaveValue('Last 15 minutes');

    await searchPage.searchButton.click();
    await searchPage.page.waitForURL('**/search**from=**');

    await expect(searchPage.timePicker.input).toHaveValue('Last 15 minutes');
    expect(urlParam('relativeTime')).toBe('true');
  });

  test('should switch between relative intervals without starting the stream', async () => {
    const intervals = [
      { label: 'Last 1 minute', ms: 60000 },
      { label: 'Last 5 minutes', ms: 300000 },
      { label: 'Last 30 minutes', ms: 1800000 },
      { label: 'Last 1 hour', ms: 3600000 },
    ];

    for (const interval of intervals) {
      await test.step(`Select ${interval.label}`, async () => {
        await searchPage.timePicker.selectRelativeTime(interval.label);
        await searchPage.page.waitForURL(
          `**/search**liveInterval=${interval.ms}**`,
        );
        await expect(searchPage.timePicker.input).toHaveValue(interval.label);
        expect(urlParam('relativeTime')).toBe('true');
        expect(urlParam('isLive')).not.toBe('true');
      });
    }
  });

  test('should restore the relative range from the URL', async () => {
    await searchPage.timePicker.selectRelativeTime('Last 30 minutes');
    await searchPage.page.waitForURL('**/search**liveInterval=1800000**');

    await searchPage.page.reload();

    await expect(searchPage.timePicker.input).toHaveValue('Last 30 minutes');
    expect(urlParam('relativeTime')).toBe('true');
  });

  test('should show dates after moving the range back', async () => {
    await searchPage.page
      .getByRole('button', { name: 'Move time range backward' })
      .click();
    await searchPage.page.waitForURL('**/search**relativeTime=false**');

    await expect(searchPage.timePicker.input).not.toHaveValue(/^Last/);
  });

  test('should start and stop the stream without losing the range', async () => {
    await searchPage.timePicker.selectRelativeTime('Last 5 minutes');
    await searchPage.page.waitForURL('**/search**liveInterval=300000**');

    await searchPage.liveUpdatesButton.click();
    await searchPage.page.waitForURL('**/search**isLive=true**');
    await expect(searchPage.liveUpdatesButton).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await searchPage.liveUpdatesButton.click();
    await expect(searchPage.liveUpdatesButton).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(searchPage.timePicker.input).toHaveValue('Last 5 minutes');
  });
});
