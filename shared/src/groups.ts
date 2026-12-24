// Project groups were removed in December 2026. What's left keeps a filter saved
// with "everything in this group" working: it becomes the projects themselves.

import type { FilterQuery, Group, Project } from './types';

export function expandGroups<Q extends Partial<FilterQuery>>(q: Q, projects: Project[], groups: Group[]): Q {
  if (!q.projects?.some((x) => x.startsWith('group:'))) return q;
  const live = (id: string) => groups.some((g) => g.id === id && !g.deletedAt);
  const ids = q.projects.flatMap((x) => (x.startsWith('group:') ? projects.filter((p) => live(x.slice(6)) && p.parentId === x.slice(6)).map((p) => p.id) : [x]));
  return { ...q, projects: ids.length ? [...new Set(ids)] : ['none'] }; // an empty group matches nothing, not everything
}
