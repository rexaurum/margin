// Projects sorted into groups. Only the project says which group it's in, so
// removing a group (even offline) leaves its projects untouched and ungrouped.

import type { FilterQuery, Group, Project } from './types';

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

export const liveGroups = (groups: Group[]) => groups.filter((g) => !g.deletedAt).sort(byOrder);
export function groupOf(p: Project | undefined, groups: Group[]): Group | undefined {
  return p?.parentId ? groups.find((g) => g.id === p.parentId && !g.deletedAt) : undefined;
}

export interface ProjectTree { pinned: Project[]; groups: { group: Group; projects: Project[] }[]; loose: Project[] }

/** active projects by group; pinned ones appear in both places */
export function projectTree(projects: Project[], groups: Group[]): ProjectTree {
  const active = projects.filter((p) => !p.deletedAt && !p.archived).sort(byOrder);
  const live = liveGroups(groups);
  return {
    pinned: active.filter((p) => p.pinned),
    groups: live.map((group) => ({ group, projects: active.filter((p) => p.parentId === group.id) })),
    loose: active.filter((p) => !live.some((g) => g.id === p.parentId)),
  };
}

/** turn "everything in this group" into the projects in it now */
export function expandGroups<Q extends Partial<FilterQuery>>(q: Q, projects: Project[], groups: Group[]): Q {
  if (!q.projects?.some((x) => x.startsWith('group:'))) return q;
  const ids = q.projects.flatMap((x) => (x.startsWith('group:') ? projects.filter((p) => groupOf(p, groups)?.id === x.slice(6)).map((p) => p.id) : [x]));
  return { ...q, projects: ids.length ? [...new Set(ids)] : ['none'] }; // an empty group matches nothing, not everything
}
