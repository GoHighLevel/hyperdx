import { useCallback, useState } from 'react';

export type GroupExpansionMemory = {
  /** The user's last choice. Undefined until they open or close the group. */
  rememberedExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

/**
 * Opens a group by default until the user opens or closes it. Their choice then
 * wins, including after a refresh briefly drops the field and remounts the group.
 */
export function useGroupExpansion({
  isDefaultExpanded = false,
  rememberedExpanded,
  onExpandedChange,
}: GroupExpansionMemory & { isDefaultExpanded?: boolean }): {
  isExpanded: boolean;
  setExpanded: (expanded: boolean) => void;
} {
  const [userExpanded, setUserExpanded] = useState(rememberedExpanded);
  // Stays open when the default ends, so clearing a filter does not close it.
  const [openedByDefault, setOpenedByDefault] = useState(isDefaultExpanded);
  if (isDefaultExpanded && !openedByDefault) setOpenedByDefault(true);

  const setExpanded = useCallback(
    (expanded: boolean) => {
      setUserExpanded(expanded);
      onExpandedChange?.(expanded);
    },
    [onExpandedChange],
  );

  return { isExpanded: userExpanded ?? openedByDefault, setExpanded };
}
