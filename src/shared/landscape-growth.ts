export type GrowthKind = 'project' | 'experiment' | 'note';
export interface GrowthSource { id: string; title: string; href: string }
export interface GrowthMark extends GrowthSource {
  kind: GrowthKind;
  x: number;
  y: number;
  shape: 'house' | 'lantern' | 'star' | 'seal';
}
function hash(value: string) {
  let result = 2166136261;
  for (const letter of value) result = Math.imul(result ^ letter.codePointAt(0)!, 16777619) >>> 0;
  return result;
}
const anchors: Record<string, [number, number]> = {
  workspace: [1062, 657], harvester: [1350, 470], shanhai: [1570, 360],
  'mc-companion': [1230, 615], cardshop: [910, 700],
};
/** 稳定 ID 决定位置，增删和重排不会让既有印记随机换位。 */
export function createLandscapeGrowth(projects: GrowthSource[], experiments: GrowthSource[], notes: GrowthSource[]): GrowthMark[] {
  return ([['project', projects], ['experiment', experiments], ['note', notes]] as const).flatMap(([kind, items]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) throw new Error(`Duplicate landscape ${kind}: ${item.id}`);
      seen.add(item.id);
      if (!item.href.startsWith('/') || item.href.startsWith('//')) throw new Error('Landscape links must be local paths');
      return true;
    }).map((item) => {
      const seed = hash(`${kind}:${item.id}`);
      const point = kind === 'project' ? anchors[item.id] : undefined;
      const x = point?.[0] ?? (kind === 'note' ? 960 + seed % 650 : 900 + seed % 720);
      const y = point?.[1] ?? (kind === 'experiment' ? 110 + (seed >>> 10) % 125 : kind === 'note' ? 860 + (seed >>> 10) % 70 : 490 + (seed >>> 10) % 200);
      const shape = kind === 'experiment' ? 'star' : kind === 'note' ? 'seal' : seed % 2 ? 'house' : 'lantern';
      return { ...item, kind, x, y, shape };
    });
  });
}
