import { projects } from './projects';
import { experiments } from './experiments';
import { journal } from './journal';
import { createLandscapeGrowth } from '../shared/landscape-growth';

export const landscapeGrowth = createLandscapeGrowth(
  projects.filter((item) => item.landscapePublished ?? item.statusTone !== 'wip')
    .map((item) => ({ id: item.slug, title: item.title, href: `/works/${item.slug}/` })),
  experiments.filter((item) => item.completed)
    .map((item) => ({ id: item.href, title: item.title, href: item.href })),
  journal.filter((item) => item.published !== false)
    .map((item) => ({ id: item.href, title: item.title, href: item.href })),
);
