import type { RefEntry, RefList } from '../shared/protocol.ts';
import { runGitStrict } from './run.ts';

const REF_FORMAT =
  '--format=%(refname)%00%(symref)%00%(objectname)%00%(authorname)%00%(committerdate:unix)%00' +
  '%(subject)%00%(*objectname)%00%(*objecttype)%00%(*authorname)%00%(*committerdate:unix)%00' +
  '%(*subject)%00';
const FIELDS = 11;

const REF_ARGS = ['for-each-ref', REF_FORMAT, 'refs/heads', 'refs/remotes', 'refs/tags'] as const;

const KINDS: readonly [prefix: string, kind: RefEntry['kind']][] = [
  ['refs/heads/', 'local'],
  ['refs/remotes/', 'remote'],
  ['refs/tags/', 'tag'],
];
const ORDER: Record<RefEntry['kind'], number> = { local: 0, remote: 1, tag: 2 };

export function parseRefs(output: string): RefEntry[] {
  const segments = output.split('\0');
  const refs: RefEntry[] = [];
  for (let i = 0; i + FIELDS <= segments.length; i += FIELDS) {
    const [
      rawName = '',
      symref = '',
      objectSha = '',
      objectAuthor = '',
      objectTime = '',
      objectSubject = '',
      peeledSha = '',
      peeledType = '',
      peeledAuthor = '',
      peeledTime = '',
      peeledSubject = '',
    ] = segments.slice(i, i + FIELDS);
    if (symref !== '') continue;
    const refname = rawName.replace(/^\n/, '');
    const match = KINDS.find(([prefix]) => refname.startsWith(prefix));
    if (match === undefined) continue;
    const [prefix, kind] = match;
    const [sha, author, time, subject] =
      peeledSha === ''
        ? [objectSha, objectAuthor, objectTime, objectSubject]
        : peeledType === 'commit'
          ? [peeledSha, peeledAuthor, peeledTime, peeledSubject]
          : [peeledSha, '', '', ''];
    refs.push({
      kind,
      name: refname.slice(prefix.length),
      sha,
      author,
      time: Number(time) || 0,
      subject,
    });
  }
  return refs.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.time - a.time);
}

export async function listRefs(root: string): Promise<RefList> {
  return { refs: parseRefs(await runGitStrict(REF_ARGS, root)) };
}
