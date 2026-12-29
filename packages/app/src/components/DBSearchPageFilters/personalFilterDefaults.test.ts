import { isDefaultVisibleFilter } from './personalFilterDefaults';

describe('isDefaultVisibleFilter', () => {
  it('shows workload fields by default and leaves the rest to pins', () => {
    expect(isDefaultVisibleFilter('deployment_name')).toBe(true);
    expect(isDefaultVisibleFilter('Level')).toBe(true);
    expect(isDefaultVisibleFilter('container_name')).toBe(false);
  });
});
