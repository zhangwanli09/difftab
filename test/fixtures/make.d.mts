export declare const TRICKY_PATHS: readonly string[];

export declare const OUTSIDE_SECRET: string;

export declare function tinyPng(rgb: readonly [number, number, number]): Buffer;
export declare const PNG_RED: readonly [number, number, number];
export declare const PNG_GREEN: readonly [number, number, number];
export declare const PNG_BLUE: readonly [number, number, number];
export declare const SVG_RED: string;
export declare const SVG_BLUE: string;

export interface FixtureRepos {
  unicodePaths: string;
  renames: string;
  staged: string;
  deletions: string;
  noUpstream: string;
  upstreamTracking: string;
  empty: string;
  manyFiles: string;
  diffEdges: string;
  detachedHead: string;
  mergeConflict: string;
  rebaseInProgress: string;
  linkedWorktree: string;
  submodule: string;
  submoduleParent: string;
  bare: string;
  sha256Empty: string;
  ignoredTree: string;
  images: string;
  history: string;
  driverTraps: string;
}

export type FixtureName = keyof FixtureRepos;

export declare const ALL_REPOS: readonly FixtureName[];

export declare function makeFixtures(destDir: string, only?: readonly FixtureName[]): FixtureRepos;
