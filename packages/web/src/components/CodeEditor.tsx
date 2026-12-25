import { useEffect, useRef } from 'react';
import { EditorState, Compartment, Prec } from '@codemirror/state';
import {
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import { PostgreSQL, sql as sqlLang } from '@codemirror/lang-sql';
import { json as jsonLang } from '@codemirror/lang-json';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import type { MongoFieldSchema } from '@strata/shared';
import type { ThemeMode } from '../types/workspace';
import {
  createMongoCompletionSource,
  type MongoCompletionMode,
} from '../lib/mongoCompletion';

export interface CodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  language: 'sql' | 'json';
  theme: ThemeMode;
  readOnly?: boolean;
  placeholder?: string;
  minHeight?: string;
  maxHeight?: string;
  onRun?: () => void;
  sqlSchema?: Record<string, readonly string[]>;
  mongoFields?: MongoFieldSchema[];
  mongoMode?: MongoCompletionMode;
  showLineNumbers?: boolean;
  borderless?: boolean;
  className?: string;
}

function createStrataEditorTheme(dark: boolean) {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: 'var(--bg-canvas)',
        color: 'var(--text-primary)',
      },
      '.cm-scroller': {
        backgroundColor: 'var(--bg-canvas)',
      },
      '.cm-content': {
        caretColor: 'var(--accent)',
        padding: '10px 0',
      },
      '.cm-line': {
        padding: '0 12px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-surface)',
        color: 'var(--text-muted)',
        borderRight: '1px solid var(--border-subtle)',
        userSelect: 'none',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 10px 0 12px',
        minWidth: '38px',
        fontSize: '11px',
      },
      '.cm-activeLine': {
        backgroundColor: dark
          ? 'rgba(229, 72, 31, 0.055)'
          : 'rgba(214, 63, 24, 0.04)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--bg-elevated)',
        color: 'var(--text-primary)',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection':
        {
          backgroundColor: 'var(--accent-soft)',
        },
      '.cm-selectionMatch': {
        backgroundColor: dark
          ? 'rgba(250, 247, 245, 0.08)'
          : 'rgba(20, 18, 16, 0.07)',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--accent)',
        borderLeftWidth: '1.5px',
      },
      '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
        backgroundColor: 'var(--accent-soft)',
        outline: '1px solid var(--border-strong)',
        borderRadius: '2px',
      },
      '.cm-placeholder': {
        color: 'var(--text-muted)',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        borderRadius: '6px',
        overflow: 'hidden',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul': {
        fontFamily:
          "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
        fontSize: '11.5px',
        maxHeight: '240px',
      },
      '.cm-tooltip-autocomplete > ul > li': {
        padding: '4px 10px',
        color: 'var(--text-secondary)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
      },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--bg-active)',
        color: 'var(--text-primary)',
      },
      '.cm-completionDetail': {
        fontStyle: 'normal',
        fontSize: '10.5px',
        color: 'var(--text-muted)',
        marginLeft: 'auto',
      },
      '.cm-completionMatchedText': {
        color: 'var(--accent)',
        textDecoration: 'none',
        fontWeight: '600',
      },
      '.cm-completionInfo': {
        backgroundColor: 'var(--bg-elevated)',
        borderLeft: '1px solid var(--border-subtle)',
        color: 'var(--text-secondary)',
        fontFamily:
          "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
        fontSize: '11px',
        padding: '6px 10px',
      },
      '.cm-panels': {
        backgroundColor: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        borderTop: '1px solid var(--border-subtle)',
      },
    },
    { dark },
  );
}

const strataStoneLightTheme = [
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  createStrataEditorTheme(false),
];

const strataObsidianDarkTheme = [
  syntaxHighlighting(oneDarkHighlightStyle, { fallback: true }),
  createStrataEditorTheme(true),
];

export function CodeEditor({
  value,
  onChange,
  language,
  theme,
  readOnly = false,
  placeholder,
  minHeight = '120px',
  maxHeight,
  onRun,
  sqlSchema,
  mongoFields,
  mongoMode = 'filter',
  showLineNumbers = true,
  borderless = false,
  className = '',
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const themeCompRef = useRef(new Compartment());
  const langCompRef = useRef(new Compartment());
  const completionCompRef = useRef(new Compartment());
  const roCompRef = useRef(new Compartment());

  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  const buildCompletionExtension = () => {
    if (language === 'json') {
      return autocompletion({
        activateOnTyping: true,
        override: [createMongoCompletionSource(mongoFields ?? [], mongoMode)],
        maxRenderedOptions: 40,
      });
    }
    return autocompletion({
      activateOnTyping: true,
      maxRenderedOptions: 40,
    });
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const runShortcut = Prec.highest(
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            if (onRunRef.current) {
              onRunRef.current();
              return true;
            }
            return false;
          },
        },
        {
          key: 'Ctrl-Space',
          run: startCompletion,
        },
      ]),
    );

    const buildLangExtension = () =>
      language === 'sql'
        ? sqlLang({
            dialect: PostgreSQL,
            upperCaseKeywords: true,
            schema: sqlSchema as Record<string, string[]> | undefined,
          })
        : jsonLang();

    const buildThemeExtension = () =>
      theme === 'dark' ? strataObsidianDarkTheme : strataStoneLightTheme;

    const extensions = [
      runShortcut,
      history(),
      bracketMatching(),
      closeBrackets(),
      indentOnInput(),
      EditorView.lineWrapping,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      ...(showLineNumbers
        ? [lineNumbers(), highlightActiveLineGutter()]
        : []),
      highlightActiveLine(),
      ...(placeholder ? [cmPlaceholder(placeholder)] : []),
      langCompRef.current.of(buildLangExtension()),
      completionCompRef.current.of(buildCompletionExtension()),
      themeCompRef.current.of(buildThemeExtension()),
      roCompRef.current.of([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && onChangeRef.current) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
    ];

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: el,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, showLineNumbers, placeholder]);

  // Sync external value changes without resetting cursor on normal typing
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Sync theme
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const ext =
      theme === 'dark' ? strataObsidianDarkTheme : strataStoneLightTheme;
    view.dispatch({
      effects: themeCompRef.current.reconfigure(ext),
    });
  }, [theme]);

  // Sync SQL schema autocomplete
  useEffect(() => {
    const view = viewRef.current;
    if (!view || language !== 'sql') return;
    view.dispatch({
      effects: langCompRef.current.reconfigure(
        sqlLang({
          dialect: PostgreSQL,
          upperCaseKeywords: true,
          schema: sqlSchema as Record<string, string[]> | undefined,
        }),
      ),
    });
  }, [sqlSchema, language]);

  // Sync MongoDB schema + operator autocomplete
  useEffect(() => {
    const view = viewRef.current;
    if (!view || language !== 'json') return;
    view.dispatch({
      effects: completionCompRef.current.reconfigure(
        autocompletion({
          activateOnTyping: true,
          override: [createMongoCompletionSource(mongoFields ?? [], mongoMode)],
          maxRenderedOptions: 40,
        }),
      ),
    });
  }, [mongoFields, mongoMode, language]);

  // Sync readOnly
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: roCompRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  return (
    <div
      ref={containerRef}
      style={{ minHeight, maxHeight }}
      className={`overflow-auto bg-[var(--bg-canvas)] ${
        borderless
          ? ''
          : 'rounded-md border border-[var(--border-subtle)]'
      } ${className}`}
    />
  );
}
