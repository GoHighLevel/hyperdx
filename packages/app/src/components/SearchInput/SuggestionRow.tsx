import { IconAbc, IconCube, IconVariable } from '@tabler/icons-react';

import styles from './AutocompleteInput.module.scss';

export type Suggestion = {
  value: string;
  label: string;
  description?: string;
  isVariable?: boolean;
  isField?: boolean;
};

/** Icon and text of one suggestion, with the typed part in bold. */
export function SuggestionRow({
  suggestion: { value, label, description, isVariable, isField },
  typed,
}: {
  suggestion: Suggestion;
  typed: string;
}) {
  const Icon = isVariable ? IconVariable : isField ? IconCube : IconAbc;
  // Field labels carry their type after the name, as in "level (string)".
  const type =
    isField && label.startsWith(value) ? label.slice(value.length) : '';
  const text = type ? value : label;
  // A value repeats its field name, so look for the typed part after the colon.
  const searchFrom = isField || isVariable ? 0 : text.indexOf(':') + 1;
  const start = typed
    ? text.toLowerCase().indexOf(typed.toLowerCase(), searchFrom)
    : -1;
  return (
    <>
      <Icon size={16} className={styles.suggestionIcon} aria-hidden />
      <span>
        {start < 0 ? (
          text
        ) : (
          <>
            {text.slice(0, start)}
            <strong>{text.slice(start, start + typed.length)}</strong>
            {text.slice(start + typed.length)}
          </>
        )}
        {type && <span className={styles.suggestionType}>{type}</span>}
        {description != null && (
          <div className={styles.suggestionDescription}>{description}</div>
        )}
      </span>
    </>
  );
}
