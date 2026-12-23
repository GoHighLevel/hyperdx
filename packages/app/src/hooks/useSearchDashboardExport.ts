import { convertToDashboardTemplate } from '@hyperdx/common-utils/dist/core/utils';
import {
  type SearchView,
  SearchViewSchema,
} from '@hyperdx/common-utils/dist/types';
import { notifications } from '@mantine/notifications';

import type { Dashboard } from '@/dashboard';
import { useUpdateDashboard } from '@/dashboard';
import { usePinnedFiltersApi } from '@/pinnedFilters';
import { useSearchView } from '@/SearchViewContext';
import { useSources } from '@/source';
import { useDeveloperUI } from '@/useDeveloperUI';
import { usePersonalPinnedFilters } from '@/usePersonalPinnedFilters';
import { useUserPreferences } from '@/useUserPreferences';
import { downloadObjectAsJson } from '@/utils/downloadObjectAsJson';

export function useSearchDashboardExport({
  dashboard,
  name,
  tags,
  search,
  time,
  analysisMode,
  patternColumn,
  denoise,
}: {
  dashboard?: Dashboard;
  name: string;
  tags: string[];
  search: SearchView['search'];
  time: SearchView['time'];
  analysisMode: SearchView['analysisMode'];
  patternColumn: string | null;
  denoise: boolean;
}) {
  const view = useSearchView();
  const { data: sources } = useSources();
  const { data: shared } = usePinnedFiltersApi(search.source);
  const personal = usePersonalPinnedFilters(search.source);
  const { userPreferences } = useUserPreferences();
  const layout = useDeveloperUI();
  const update = useUpdateDashboard();
  const capture = (edits: Partial<SearchView['search']> = {}) => {
    // A dashboard's own view can lack pins, and then no request will load them.
    const isDashboardView = view?.sourceId === search.source;
    if (!sources || (!isDashboardView && (!shared || !personal.isLoaded))) {
      throw new Error('Filters are still loading. Try again in a moment.');
    }
    const result = SearchViewSchema.safeParse({
      version: 1,
      search: { ...search, ...edits },
      time,
      analysisMode,
      patternColumn,
      denoise,
      layout,
      preferences: view?.preferences ?? {},
      userPreferences: {
        ...userPreferences,
        logFontSize: userPreferences.logFontSize ?? 10,
      },
      sharedPins: {
        fields: shared?.team?.fields ?? [],
        filters: shared?.team?.filters ?? {},
      },
      personalPins: {
        fields: personal.fields,
        filters: personal.filters,
        dismissedFields: personal.dismissedFields,
      },
    });
    if (!result.success) {
      const [issue] = result.error.issues;
      throw new Error(`Not saved: ${issue.path.join(' > ')}: ${issue.message}`);
    }
    return result.data;
  };
  const reportError = (error: unknown) =>
    notifications.show({
      color: 'red',
      message:
        error instanceof Error
          ? error.message
          : 'Could not save the search view.',
    });
  return {
    exportView: () => {
      try {
        downloadObjectAsJson(
          convertToDashboardTemplate(
            {
              id: dashboard?.id ?? '',
              name,
              tags,
              tiles: [],
              searchView: capture(),
            },
            sources ?? [],
          ),
          name,
        );
      } catch (error) {
        reportError(error);
      }
    },
    saveView: async (edits?: Partial<SearchView['search']>) => {
      if (!dashboard) return;
      try {
        await update.mutateAsync({
          id: dashboard.id,
          searchView: capture(edits),
        });
        notifications.show({ color: 'green', message: 'Dashboard updated.' });
      } catch (error) {
        reportError(error);
      }
    },
  };
}
