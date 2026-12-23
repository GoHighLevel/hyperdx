import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import cx from 'classnames';
import { useController, UseControllerProps } from 'react-hook-form';
import { useHotkeys } from 'react-hotkeys-hook';
import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  Completion,
  startCompletion,
} from '@codemirror/autocomplete';
import { toggleComment } from '@codemirror/commands';
import {
  Field,
  TableConnectionChoice,
} from '@hyperdx/common-utils/dist/core/metadata';
import {
  ActionIcon,
  Flex,
  Paper,
  Text,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import { IconInfoCircle, IconMessageCode } from '@tabler/icons-react';
import CodeMirror, {
  Compartment,
  EditorView,
  keymap,
  Prec,
  ReactCodeMirrorRef,
  tooltips,
} from '@uiw/react-codemirror';

import InputLanguageSwitch from '@/components/SearchInput/InputLanguageSwitch';
import { useMultipleAllFields } from '@/hooks/useMetadata';
import { useSource } from '@/source';
import { useQueryHistory } from '@/utils';
import { clickhouseSql } from '@/utils/codeMirror';

import { KEYWORDS_FOR_WHERE_OR_ORDER_BY } from './constants';
import {
  createCodeMirrorSqlDialect,
  createCodeMirrorStyleTheme,
  DEFAULT_CODE_MIRROR_BASIC_SETUP,
} from './utils';
import { useSqlVariableCompletions } from './variableCompletions';
import {
  useVariableValidation,
  VariableIssueIndicator,
} from './variableValidation';

import styles from './SQLInlineEditor.module.scss';

type SQLInlineEditorProps = {
  filterField?: (field: Field) => boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onLanguageChange?: (language: 'sql' | 'lucene') => void;
  language?: 'sql' | 'lucene';
  onSubmit?: () => void;
  error?: React.ReactNode;
  size?: string;
  label?: React.ReactNode;
  disableKeywordAutocomplete?: boolean;
  enableHotkey?: boolean;
  tooltipText?: string;
  additionalSuggestions?: string[];
  queryHistoryType?: string;
  parentRef?: HTMLElement | null;
  allowMultiline?: boolean;
  dateRange?: [Date, Date];
  sourceId?: string;
  // With multiple tableConnections, offer only fields present in ALL of them
  // (intersection) rather than the union — for an expression that must be valid
  // against every connection, e.g. a chart-level Group By over multiple series.
  intersectFields?: boolean;
  // Whether the dashboard variables in scope apply to this expression: offer
  // them as completions, and warn about the references that won't work.
  enableVariables?: boolean;
  enableCommentToggle?: boolean;
  /** Rows shown even when the expression is shorter. */
  minRows?: number;
};

export const createToggleCommentKeyBinding = () => ({
  key: 'Mod-/',
  run: toggleComment,
});

const MAX_EDITOR_HEIGHT = 'var(--editor-max-height, 150px)';

export default function SQLInlineEditor({
  tableConnection,
  tableConnections,
  filterField,
  onChange,
  placeholder,
  onLanguageChange,
  language,
  onSubmit,
  error,
  value,
  size,
  label,
  disableKeywordAutocomplete,
  enableHotkey,
  tooltipText,
  additionalSuggestions,
  queryHistoryType,
  parentRef,
  allowMultiline = true,
  dateRange,
  sourceId,
  intersectFields,
  enableVariables = false,
  enableCommentToggle = false,
  minRows = 1,
}: SQLInlineEditorProps & TableConnectionChoice) {
  const { colorScheme } = useMantineColorScheme();
  const _tableConnections = tableConnection
    ? [tableConnection]
    : tableConnections;
  const { data: source } = useSource({ id: sourceId });
  const { data: fields } = useMultipleAllFields(_tableConnections ?? [], {
    dateRange,
    timestampValueExpression: source?.timestampValueExpression,
    intersect: intersectFields,
  });
  const filteredFields = useMemo(() => {
    return filterField ? fields?.filter(filterField) : fields;
  }, [fields, filterField]);

  // query search history
  const [queryHistory, setQueryHistory] = useQueryHistory(queryHistoryType);

  const onSelectSearchHistory = useCallback(
    (view: EditorView, from: number, to: number, q: string) => {
      // update history into search bar
      view.dispatch({
        changes: { from, to, insert: q },
      });
      // close history bar;
      closeCompletion(view);
      // update history order
      setQueryHistory(q);
      // execute search
      if (onSubmit) onSubmit();
    },
    [onSubmit, setQueryHistory],
  );

  const createHistoryList = useMemo(() => {
    return () => {
      return {
        from: 0,
        options: queryHistory.map(q => {
          return {
            label: q,
            section: 'Search History',
            type: 'keyword',
            apply: (
              view: EditorView,
              _completion: Completion,
              from: number,
              to: number,
            ) => {
              onSelectSearchHistory(view, from, to, q);
            },
          };
        }),
      };
    };
  }, [queryHistory, onSelectSearchHistory]);

  // Dashboard variables in scope, offered alongside the column identifiers, and
  // checked for the references that won't expand. This editor's content is
  // always SQL — `language` only drives the switch.
  const variableCompletions = useSqlVariableCompletions({
    enabled: enableVariables,
  });
  const variableIssues = useVariableValidation(value, {
    enabled: enableVariables,
    language: 'sql',
  });

  const ref = useRef<ReactCodeMirrorRef>(null);

  const compartmentRef = useRef<Compartment>(new Compartment());

  const hasNonEmptyValue = value.trim().length > 0;

  const updateAutocompleteColumns = useCallback(
    (viewRef: EditorView) => {
      const identifiers = [
        ...(filteredFields?.map(column => {
          if (column.path.length > 1) {
            return `${column.path[0]}['${column.path[1]}']`;
          }
          return column.path[0];
        }) ?? []),
        ...(additionalSuggestions ?? []),
      ];

      const auto = createCodeMirrorSqlDialect({
        identifiers,
        keywords: KEYWORDS_FOR_WHERE_OR_ORDER_BY,
        includeRegularFunctions: !disableKeywordAutocomplete,
        additionalCompletions: variableCompletions,
      });

      const queryHistoryList = autocompletion({
        compareCompletions: () => {
          return 0;
        }, // don't sort the history search
        override: [createHistoryList],
      });
      viewRef.dispatch({
        effects: compartmentRef.current.reconfigure(
          hasNonEmptyValue ? auto : queryHistoryList,
        ),
      });
    },
    [
      filteredFields,
      additionalSuggestions,
      variableCompletions,
      disableKeywordAutocomplete,
      createHistoryList,
      hasNonEmptyValue,
    ],
  );

  useEffect(() => {
    if (ref.current != null && ref.current.view != null) {
      updateAutocompleteColumns(ref.current.view);
    }
    // Otherwise we'll update the columns in `onCreateEditor` hook
  }, [updateAutocompleteColumns]);

  useHotkeys(
    ['/', 's'],
    () => {
      if (enableHotkey) {
        ref.current?.view?.focus();
      }
    },
    {
      preventDefault: true,
      enableOnFormTags: false,
      enableOnContentEditable: false,
    },
    [enableHotkey],
  );

  /**
   * If the editor is inside a modal, we need to position the tooltip
   * relative to the modal. This ensures that the autocompletion results
   * are properly calculated off the correct element.
   */
  const tooltipExt = useMemo(() => {
    if (parentRef == null) {
      return [];
    }
    // A body-level parent is already outside every scroll container, so the
    // tooltip should be free to use the whole viewport — CodeMirror's default
    // space.
    if (parentRef === parentRef.ownerDocument.body) {
      return [tooltips({ parent: parentRef })];
    }
    return [
      tooltips({
        parent: parentRef,
        tooltipSpace: view => {
          const box = view.dom.getBoundingClientRect();
          const parentBox = parentRef.getBoundingClientRect();
          return {
            ...box,
            right: box.right ?? 0,
            left: parentBox.left ?? box.left,
            top: parentBox.top ?? box.top,
            bottom: parentBox.bottom ?? box.bottom,
          };
        },
      }),
    ];
  }, [parentRef]);

  const submit = useCallback(() => {
    if (onSubmit == null) {
      return false;
    }
    if (queryHistoryType && ref?.current?.view) {
      setQueryHistory(ref?.current?.view.state.doc.toString());
    }
    onSubmit();
    return true;
  }, [onSubmit, queryHistoryType, setQueryHistory]);

  const cmExtensions = useMemo(
    () => [
      ...tooltipExt,
      createCodeMirrorStyleTheme(MAX_EDITOR_HEIGHT),

      // Enable line wrapping when multiline is allowed (regardless of focus)
      ...(allowMultiline ? [EditorView.lineWrapping] : []),

      // eslint-disable-next-line react-hooks/refs
      compartmentRef.current.of(
        clickhouseSql({
          upperCaseKeywords: true,
        }),
      ),

      // Configure Enter key to submit search, and Shift + Enter to insert new line when multiline is allowed
      Prec.highest(
        keymap.of([
          { key: 'Enter', run: submit },
          { key: 'Mod-Enter', run: submit },
          ...(allowMultiline
            ? [
                {
                  key: 'Shift-Enter',
                  run: () => {
                    // Allow default behavior (insert new line)
                    return false;
                  },
                },
              ]
            : []),
          ...(allowMultiline && enableCommentToggle
            ? [createToggleCommentKeyBinding()]
            : []),
        ]),
      ),
      keymap.of([
        {
          key: 'Tab',
          run: acceptCompletion,
        },
      ]),
    ],
    [allowMultiline, enableCommentToggle, submit, tooltipExt],
  );

  const onClickCodeMirror = useCallback(() => {
    if (ref?.current?.view) {
      startCompletion(ref.current.view);
    }
  }, []);

  const onToggleComment = useCallback(() => {
    const view = ref.current?.view;
    if (view == null) return;
    toggleComment(view);
    view.focus();
  }, []);

  const isExpanded = allowMultiline;

  const isVariableWarningOnly =
    variableIssues.errors.length === 0 && variableIssues.warnings.length > 0;
  const baseHeight = size === 'xs' ? 30 : 36;

  return (
    <div
      className={styles.wrapper}
      style={{
        ['--editor-base-height' as string]: `${baseHeight}px`,
        // Lines are 1.4em tall; the 8px is CodeMirror's own padding.
        ...(minRows > 1 && {
          ['--editor-content-min-height' as string]: `calc(${minRows * 1.4}em + 8px)`,
          ['--editor-max-height' as string]: '240px',
        }),
      }}
      data-expanded={isExpanded ? 'true' : undefined}
    >
      <Paper
        shadow="none"
        className={cx(
          styles.paper,
          error || variableIssues.errors.length > 0 ? styles.error : undefined,
          isVariableWarningOnly ? styles.warning : undefined,
          isExpanded ? styles.expanded : undefined,
          allowMultiline && !isExpanded ? styles.collapseFade : undefined,
        )}
        ps="4px"
      >
        {label != null && (
          <Text
            mx="4px"
            size="xs"
            fw="bold"
            className={cx(
              styles.label,
              size === 'xs' ? styles.sizeXs : undefined,
            )}
            component="div"
          >
            <Tooltip label={tooltipText} disabled={!tooltipText}>
              <Flex align="center" gap={2}>
                {label}
                {tooltipText && <IconInfoCircle size={16} />}
              </Flex>
            </Tooltip>
          </Text>
        )}
        <div
          className={cx(
            styles.cmWrapper,
            size === 'xs' ? styles.sizeXs : undefined,
            !isExpanded ? styles.collapsed : undefined,
            isExpanded ? 'cm-editor-multiline' : undefined,
          )}
        >
          <CodeMirror
            indentWithTab={false}
            ref={ref}
            value={value}
            onChange={onChange}
            theme={colorScheme === 'dark' ? 'dark' : 'light'}
            extensions={cmExtensions}
            onCreateEditor={updateAutocompleteColumns}
            basicSetup={DEFAULT_CODE_MIRROR_BASIC_SETUP}
            placeholder={placeholder}
            onClick={onClickCodeMirror}
          />
        </div>
        <VariableIssueIndicator issues={variableIssues} />
        {enableCommentToggle && (
          <Tooltip label="Comment or uncomment query lines (Command/Ctrl+/)">
            <ActionIcon
              className={styles.commentToggle}
              variant="subtle"
              size="sm"
              aria-label="Comment or uncomment query lines"
              onClick={onToggleComment}
            >
              <IconMessageCode size={16} />
            </ActionIcon>
          </Tooltip>
        )}
        {onLanguageChange != null && language != null && (
          <div className={styles.languageSwitchWrapper}>
            <InputLanguageSwitch
              language={language}
              onLanguageChange={onLanguageChange}
            />
          </div>
        )}
      </Paper>
    </div>
  );
}

function SQLInlineEditorControlledComponent({
  placeholder,
  filterField,
  additionalSuggestions,
  queryHistoryType,
  ...props
}: Omit<SQLInlineEditorProps, 'value' | 'onChange'> &
  UseControllerProps<any> &
  TableConnectionChoice) {
  const { field, fieldState } = useController(props);

  // Guard against wrongly typed values
  const value = field.value || props.defaultValue;

  let stringValue = '';
  if (typeof value === 'string') {
    stringValue = value;
  } else if (value !== undefined) {
    console.error('SQLInlineEditor: value is not a string', value);
  }

  return (
    <SQLInlineEditor
      filterField={filterField}
      onChange={field.onChange}
      placeholder={placeholder}
      value={stringValue}
      error={fieldState.error?.message}
      additionalSuggestions={additionalSuggestions}
      queryHistoryType={queryHistoryType}
      {...props}
    />
  );
}
export const SQLInlineEditorControlled = memo(
  SQLInlineEditorControlledComponent,
);
