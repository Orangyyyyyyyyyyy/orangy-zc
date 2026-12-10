import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLandscapeGrowth} from '../../src/shared/landscape-growth.ts';
const item = (id) => ({id, title: id, href:`/works/${id}/`});
test('growth keeps existing positions when content is reordered or added', () => {
  const before=createLandscapeGrowth([item('workspace'), item('harvester')], [item('lab-one')], []);
  const after=createLandscapeGrowth([item('new'),item('harvester'),item('workspace')], [item('lab-two'),item('lab-one')], [item('note')]);
  for (const mark of before) assert.deepEqual(after.find((m)=>m.kind===mark.kind && m.id===mark.id),mark);
  assert.equal(after.length,6);
  assert.deepEqual(after.reduce((counts,m)=>({...counts,[m.kind]:(counts[m.kind]||0)+1}),{}),{project:3,experiment:2,note:1});
});
test('empty sources do not invent marks and invalid content fails the build', () => {
  assert.deepEqual(createLandscapeGrowth([],[],[]),[]);
  assert.throws(()=>createLandscapeGrowth([item('a'),item('a')],[],[]),/Duplicate/);
  assert.throws(()=>createLandscapeGrowth([{...item('a'),href:'//elsewhere.test'}],[],[]),/local/);
});
