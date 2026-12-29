import {
  ScanStep,
  ScanWindow,
  scanWithinBudget,
} from '@/utils/budgetedWindows';

const HOUR = 60 * 60 * 1000;
const windows: ScanWindow[] = Array.from({ length: 48 }, (_, index) => ({
  dateRange: [new Date((47 - index) * HOUR), new Date((48 - index) * HOUR)],
  dateRangeEndInclusive: index === 0,
}));

const scan = async (
  from: ScanWindow[],
  budgetMs: number,
  run: (window: ScanWindow) => Promise<ScanWindow>,
) => {
  const steps: ScanStep<ScanWindow>[] = [];
  for await (const step of scanWithinBudget({
    windows: from,
    budgetMs,
    signal: new AbortController().signal,
    run,
  }))
    steps.push(step);
  return steps;
};

const expectContiguous = (steps: ScanStep<ScanWindow>[]) => {
  expect(steps[0].chunk.dateRange[1]).toEqual(new Date(48 * HOUR));
  steps.slice(1).forEach(({ chunk }, index) => {
    expect(chunk.dateRange[1]).toEqual(steps[index].chunk.dateRange[0]);
    expect(chunk.dateRangeEndInclusive).toBe(false);
  });
};

describe('scanWithinBudget', () => {
  it('counts every window once while joining fast ones', async () => {
    const steps = await scan(windows, 60_000, async window => window);
    expectContiguous(steps);
    expect(steps.length).toBeLessThan(windows.length);
    expect(steps.at(-1)).toMatchObject({
      countedFrom: new Date(0),
      isComplete: true,
    });
  });

  it('resumes after a spent budget without a gap or an overlap', async () => {
    const steps: ScanStep<ScanWindow>[] = [];
    while (!steps.at(-1)?.isComplete) {
      const before = steps.at(-1)?.countedFrom;
      const rest = windows.filter(
        window => !before || window.dateRange[1] <= before,
      );
      const run = await scan(rest, 0, async window => window);
      expect(run).toHaveLength(1);
      steps.push(...run);
    }
    expectContiguous(steps);
    expect(steps.at(-1)?.countedFrom).toEqual(new Date(0));
  });

  it('retries a joined window in smaller parts when it hits a limit', async () => {
    const steps = await scan(windows, 60_000, async window => {
      const [from, to] = window.dateRange;
      if (to.getTime() - from.getTime() > 2 * HOUR)
        throw new Error('Timeout exceeded');
      return window;
    });
    expectContiguous(steps);
    expect(steps.at(-1)?.isComplete).toBe(true);
  });

  it('surfaces errors that a smaller window cannot avoid', async () => {
    await expect(
      scan(windows, 60_000, async () => {
        throw new Error('Syntax error');
      }),
    ).rejects.toThrow('Syntax error');
  });
});
