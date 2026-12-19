// numberBody reads the map's units, topics and links whether SQLite hands them over as JSON or as text (SQLite 3.5x
// passes a sub-query's json_group_array to json_object as a string).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numberBody } from '../../worker/src/map/payload.js';

const cats = [[0, 'bio']];
const units = [['u1', 'Cells', 'bio', 0, null]];
const topics = [['t2', 'Osmosis', null, 'bio', 'u1'], ['t1', 'Enzymes', null, 'bio', null]];
const links = [['t1', 't2', 1], ['t1', 'gone', 1]];

test('numberBody: the same answer from JSON lists and from lists sent as text', () => {
  const asJson = numberBody(JSON.stringify({ units, topics, links }), cats);
  const asText = numberBody(JSON.stringify({ units: JSON.stringify(units), topics: JSON.stringify(topics), links: JSON.stringify(links) }), cats);
  assert.deepEqual(asText, asJson);
  assert.deepEqual(asJson.topics.map(t => [t[0], t[1], t[4], t[5]]), [[0, 't1', 0, null], [1, 't2', 0, 0]], 'numbered by id, unit and category as indices');
  assert.deepEqual(asJson.links, [[0, 1, 1]], 'a link to a topic not on the map is dropped');
  assert.deepEqual(numberBody('', cats), { units: [], topics: [], links: [] });
});
