import { useComputed } from '@preact/signals';
import { CaseSensitive, WholeWord } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { MAX_SEARCH_LINES, type SearchFile, type SearchMatch } from '../../server/shared/protocol';
import { activeEditorPath, editorKey, pinEditor } from '../state/editors';
import {
  collapsedResults,
  failedSearches,
  matchCase,
  runSearch,
  searchError,
  searchFocusRequest,
  searching,
  searchQuery,
  searchResult,
  setSearchQuery,
  toggleMatchCase,
  toggleResult,
  toggleWholeWord,
  wholeWord,
} from '../state/search';
import { openFile } from '../state/store';
import { local, owner, unavailable, workspaces } from '../state/workspaces';
import { splitForDisplay } from './ChangeList';
import { ErrorDetail } from './DiffView';
import { Toggle } from './Toggle';
import {
  ChevronPlaceholder,
  CopyPathButton,
  ExpandChevron,
  indent,
  ROW_BASE,
  SELECTED,
  TreeRow,
} from './tree-row';
import { Unavailable } from './Unavailable';

const FILE_ROW_CLASS = `${ROW_BASE} items-center`;
const MATCH_ROW_CLASS = `${ROW_BASE} items-baseline`;

function SearchBox() {
  const input = useRef<HTMLInputElement>(null);
  const request = searchFocusRequest.value;
  useEffect(() => {
    input.current?.focus();
    if (request > 0) input.current?.select();
  }, [request]);

  return (
    <div class="shrink-0 px-3 py-2">
      <div class="flex items-center rounded-sm border border-panel-border bg-editor-background">
        <input
          ref={input}
          type="text"
          aria-label="Search"
          placeholder="Search"
          spellcheck={false}
          autocomplete="off"
          value={searchQuery.value}
          onInput={(event) => setSearchQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSearch();
          }}
          class="min-w-0 flex-1 bg-transparent px-2 outline-none"
        />
        <Toggle
          icon={CaseSensitive}
          label="Match Case"
          pressed={matchCase.value}
          onClick={toggleMatchCase}
        />
        <Toggle
          icon={WholeWord}
          label="Match Whole Word"
          pressed={wholeWord.value}
          onClick={toggleWholeWord}
        />
      </div>
    </div>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function Summary() {
  if (searchQuery.value === '') return null;
  const error = searchError.value;
  const result = searchResult.value;
  let text: ComponentChildren;
  if (error !== null) {
    text = (
      <>
        Could not search
        <ErrorDetail message={error} />
      </>
    );
  } else if (result === null) {
    text = searching.value ? 'Searching…' : null;
  } else {
    const count = result.files.reduce((sum, file) => sum + file.matches.length, 0);
    text =
      count === 0
        ? failedSearches.value.length
          ? 'Incomplete results'
          : 'No results'
        : `${plural(count, 'result')} in ${plural(result.files.length, 'file')}`;
  }
  return (
    <div class="shrink-0 px-3 pb-1 text-xs text-description-foreground">
      <p aria-live="polite">{text}</p>
      {result?.truncated && (
        <p>
          {workspaces.value.length
            ? 'Results truncated — refine your search'
            : `Showing the first ${MAX_SEARCH_LINES.toLocaleString('en')} results — refine your search`}
        </p>
      )}
    </div>
  );
}

function highlight(match: SearchMatch): ComponentChildren {
  const parts: ComponentChildren[] = [];
  let at = 0;
  for (const [from, to] of match.ranges) {
    if (from > at) parts.push(match.text.slice(at, from));
    parts.push(
      <mark class="rounded-xs bg-editor-find-match-highlight-background text-inherit">
        {match.text.slice(from, to)}
      </mark>,
    );
    at = to;
  }
  if (at < match.text.length) parts.push(match.text.slice(at));
  return parts;
}

function MatchRow({ path, match }: { path: string; match: SearchMatch }) {
  return (
    <TreeRow
      actions={null}
      onClick={() => openFile(path, { line: match.line })}
      onDblClick={() => pinEditor(editorKey('file', path))}
      title={`${local(path)}:${match.line}`}
      class={MATCH_ROW_CLASS}
      style={indent(1)}
    >
      <ChevronPlaceholder />
      <span class="min-w-0 truncate">{highlight(match)}</span>
    </TreeRow>
  );
}

function FileGroup({ file }: { file: SearchFile }) {
  const collapsed = collapsedResults.value.has(file.path);
  const { dir, name } = splitForDisplay(file.path);
  const rowClass = useComputed(
    () => `${FILE_ROW_CLASS} ${activeEditorPath.value === file.path ? SELECTED : ''}`,
  );
  return (
    <TreeRow
      actions={<CopyPathButton path={file.path} />}
      onClick={() => toggleResult(file.path)}
      title={local(file.path)}
      aria-expanded={!collapsed}
      class={rowClass}
      style={indent(0)}
      sublevel={
        !collapsed && (
          <ul>
            {file.matches.map((match) => (
              <MatchRow key={match.line} path={file.path} match={match} />
            ))}
          </ul>
        )
      }
    >
      <ExpandChevron expanded={!collapsed} />
      <span class="min-w-0 truncate">
        {name}
        {dir && <span class="ml-2 text-xs text-description-foreground">{dir}</span>}
      </span>
      <span class="ml-auto shrink-0 text-xs text-description-foreground">
        {file.matches.length}
      </span>
    </TreeRow>
  );
}

export function SearchView() {
  const result = searchResult.value;
  return (
    <div class="flex h-full flex-col">
      <SearchBox />
      <Summary />
      <div class="min-h-0 flex-1 overflow-auto">
        {result !== null && (
          <ul aria-label="Search results">
            {workspaces.value.length
              ? workspaces.value.map(({ id, name }) => {
                  if (failedSearches.value.includes(id) || unavailable.value.has(id))
                    return (
                      <li key={id}>
                        <Unavailable id={id} />
                      </li>
                    );
                  const files = result.files.filter((file) => owner(file.path) === id);
                  return files.length ? (
                    <li key={id}>
                      <h2 class="sticky top-0 z-10 truncate bg-side-bar-section-header-background px-3 text-xs/6 font-medium">
                        {name}
                      </h2>
                      <ul>
                        {files.map((file) => (
                          <FileGroup key={file.path} file={file} />
                        ))}
                      </ul>
                    </li>
                  ) : null;
                })
              : result.files.map((file) => <FileGroup key={file.path} file={file} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
