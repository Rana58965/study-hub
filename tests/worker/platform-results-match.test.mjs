// Results that do not match a topic name exactly: the fuzzy matcher (section names without numbers, partial words,
// synonyms), the "Not matched yet" list with suggestions, moving rows to a chosen topic (route and results_match tool),
// undo, and isolation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../worker/src/index.js';
import { wordsOf, topicIndex, bestTopic, wordLike } from '../../worker/src/platform/fuzzy.js';
import { norm } from '../../public/js/shared/names.js';
import { BASE, platformEnv, signedIn } from './platform-helpers.mjs';

const NOW = Date.parse('2026-10-25T10:00:00Z');

// A chemistry subject with numbered sections, and a biology one.
function seed(d, user) {
  const subs = [
    ['x-chemistry', 'chemistry', 'Chemistry', [['u13', '13 Halogenoalkanes'], ['u17', '17 Aldehydes and ketones'], ['u5', '5 Kinetics']],
      [['t-nuc-sub', 'Nucleophilic substitution', 'u13'], ['t-elim', 'Elimination reactions', 'u13'], ['t-nuc-add', 'Nucleophilic addition', 'u17'], ['t-rates', 'Rates of reaction', 'u5']]],
    ['x-biology', 'biology', 'Biology', [['ub1', '1 Cells']], [['t-enzymes', 'Enzymes', 'ub1'], ['t-cell-division', 'Cell division', 'ub1']]],
  ];
  for (const [id, subject, name, units, topics] of subs) {
    d.run("INSERT INTO subjects (user_id, id, track, subject, name, board, status, sort, created_at, updated_at) VALUES (?, ?, 'alevel', ?, ?, 'aqa', 'active', 0, ?, ?)", user, id, subject, name, NOW, NOW);
    d.run("INSERT INTO categories (user_id, id, name, short_name, sort, exam_profile, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'alevel', ?, ?)", user, id, name, name, NOW, NOW);
    units.forEach(([uid, uname], i) => d.run("INSERT INTO units (user_id, id, num, kind, name, category_id, checklist_order, exam_profile, source, created_by, created_at, updated_at) VALUES (?, ?, ?, 'checklist', ?, ?, ?, 'alevel', 'platform', 'mo', ?, ?)",
      user, uid, i + 1, uname, id, i + 1, NOW, NOW));
    for (const [tid, tname, uid] of topics) {
      d.run("INSERT INTO topics (user_id, id, name, kind, status, category_id, unit_id, source, created_by, created_at, updated_at) VALUES (?, ?, ?, 'concept', 'confirmed', ?, ?, 'seed', 'seed', ?, ?)", user, tid, tname, id, uid, NOW, NOW);
      d.run("INSERT INTO topic_aliases (user_id, alias_key, topic_id, alias, kind, source, created_by, created_at) VALUES (?, ?, ?, ?, 'name', 'seed', 'seed', ?)", user, norm(tname), tid, tname, NOW);
    }
  }
}

async function setup() {
  const { d, env } = platformEnv();
  const a = await signedIn(env, 'Adam', { profile: 'alevel' });
  seed(d, a.id);
  return { d, env, a };
}

async function connector(env, c) {
  const made = await c.call('POST', '/api/p/connector', { label: 'phone' });
  const path = new URL(made.data.url).pathname;
  const rpc = async body => (await worker.fetch(new Request(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), env, { waitUntil() {} })).json();
  return { rpc, call: async (name, args) => (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result };
}

const evidence = (d, user, id) => Object.fromEntries(d.rows("SELECT * FROM evidence WHERE user_id = ? AND obs_key LIKE ?", user, `res:${id}:%`).map(e => [e.obs_key.split(':')[2], e]));

// ------------------------------------------------------------------ the matcher on its own

test('fuzzy: section numbers and filler words go, partial words and synonyms match, close calls are left alone', () => {
  assert.deepEqual(wordsOf('13 Halogenoalkanes'), ['halogenoalkane']);
  assert.deepEqual(wordsOf('Haloalkanes'), ['halogenoalkane'], 'a synonym shares one form');
  assert.deepEqual(wordsOf('Nucleophile definition'), ['nucleophile'], '"definition" says what kind of question, not the topic');
  assert.equal(wordLike('nucleophile', 'nucleophilic'), 0.8);
  assert.equal(wordLike('cell', 'celery'), 0, 'a short shared start is not a match');

  const idx = topicIndex([
    { id: 'a', name: 'Nucleophilic substitution', unit_id: 'u13' }, { id: 'b', name: 'Elimination reactions', unit_id: 'u13' },
    { id: 'c', name: 'Nucleophilic addition', unit_id: 'u17' }, { id: 'd', name: 'Rates of reaction', unit_id: 'u5' },
  ], [{ id: 'u13', name: '13 Halogenoalkanes' }, { id: 'u17', name: '17 Aldehydes and ketones' }, { id: 'u5', name: '5 Kinetics' }]);
  assert.equal(bestTopic(idx, 'Nucleophile definition', 'Halogenoalkanes').topic_id, 'a');
  assert.equal(bestTopic(idx, 'Nucleophiles', 'Aldehydes and ketones').topic_id, 'c', 'the section decides between two alike topics');
  assert.equal(bestTopic(idx, 'Reaction rate questions').topic_id, 'd');
  assert.equal(bestTopic(idx, 'Elimination', 'Section 13 Halogenoalkanes').topic_id, 'b');
  assert.equal(bestTopic(idx, 'Quantum chromodynamics'), null);
  assert.equal(bestTopic(idx, 'Definition'), null, 'only filler: no match');
  const twins = topicIndex([{ id: 'x', name: 'Nucleophilic substitution' }, { id: 'y', name: 'Nucleophilic addition' }]);
  assert.equal(bestTopic(twins, 'Nucleophiles'), null, 'two equally good topics: left for the person to pick');
});

// ------------------------------------------------------------------ saving

test('save: "Nucleophile definition" in "Halogenoalkanes" lands on the topic in "13 Halogenoalkanes"; no queue item', async () => {
  const { d, env, a } = await setup();
  const k = await connector(env, a.c);
  const r = await k.call('log_results', { subject: 'x-chemistry', bank: 'Save My Exams', rows: [
    { q: '1', marks: 1, out_of: 2, topic: 'Nucleophile definition', section: 'Halogenoalkanes' },
    { q: '2', result: 'right', topic: 'Reaction rates' },
    { q: '3', result: 'wrong', topic: 'Quantum chromodynamics' },
  ] });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.deepEqual({ placed: r.structuredContent.placed, unplaced: r.structuredContent.unplaced }, { placed: 2, unplaced: 1 });
  const ev = evidence(d, a.id, r.structuredContent.id);
  assert.equal(ev['1'].topic_id, 't-nuc-sub');
  assert.equal(ev['1'].category_id, 'x-chemistry');
  assert.equal(ev['2'].topic_id, 't-rates');
  assert.equal(ev['3'].topic_id, null);
  const q = d.rows('SELECT label_raw FROM topic_queue WHERE user_id = ?', a.id).map(x => x.label_raw);
  assert.deepEqual(q, ['Quantum chromodynamics'], 'only the row that did not match waits');
  d.close();
});

// ------------------------------------------------------------------ list and move

test('Not matched yet: listed with a suggestion, moved to the chosen topic in one undoable change', async () => {
  const { d, env, a } = await setup();
  const saved = await a.c.call('POST', '/api/p/results', { bank: 'seneca', subject_id: 'x-biology', day: '2026-10-24', how: 'typed', rows: [
    { q: '1', result: 'wrong', topic: 'Lock and key model' }, { q: '2', result: 'right', topic: 'Lock and key model' }, { q: '3', result: 'right', topic: 'Enzymes' }] });
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  assert.equal(saved.data.unplaced, 2);
  const id = saved.data.id;

  // A topic added after the save: the waiting rows now come with it as their suggestion.
  d.run("INSERT INTO topics (user_id, id, name, kind, status, category_id, unit_id, source, created_by, created_at, updated_at) VALUES (?, 't-lock', 'Lock and key', 'concept', 'confirmed', 'x-biology', 'ub1', 'seed', 'seed', ?, ?)", a.id, NOW, NOW);
  const list = await a.c.call('GET', '/api/p/results/unmatched');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.rows[0].suggest, { topic_id: 't-lock', name: 'Lock and key' });
  assert.deepEqual(list.data.rows.map(r => r.row), [`res:${id}:1`, `res:${id}:2`]);
  assert.equal(list.data.rows[0].topic, 'Lock and key model');
  assert.equal(list.data.rows[0].subject_id, 'x-biology');
  assert.equal(list.data.rows[0].bank_name, 'Seneca');
  const only = await a.c.call('GET', '/api/p/results/unmatched?subject_id=x-chemistry');
  assert.deepEqual(only.data.rows, [], 'filtered by subject');

  const bad = await a.c.call('POST', '/api/p/results/move', { moves: [{ row: `res:${id}:1`, topic_id: 'nope' }] });
  assert.equal(bad.status, 404);
  const none = await a.c.call('POST', '/api/p/results/move', { moves: [] });
  assert.equal(none.status, 400);

  const mv = await a.c.call('POST', '/api/p/results/move', { moves: [{ row: `res:${id}:1`, topic_id: 't-enzymes' }, { row: `res:${id}:2`, topic_id: 't-enzymes' }] });
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  assert.equal(mv.data.moved, 2);
  let ev = evidence(d, a.id, id);
  assert.equal(ev['1'].topic_id, 't-enzymes');
  assert.equal(ev['2'].topic_id, 't-enzymes');
  let item = d.row('SELECT status, resolved_topic_id FROM topic_queue WHERE user_id = ?', a.id);
  assert.deepEqual(item, { status: 'resolved', resolved_topic_id: 't-enzymes' }, 'the label is settled when all its rows move');
  assert.deepEqual((await a.c.call('GET', '/api/p/results/unmatched')).data.rows, []);

  // Moving a row that is already placed works too (a wrong match put right).
  const again = await a.c.call('POST', '/api/p/results/move', { moves: [{ row: `res:${id}:3`, topic_id: 't-cell-division' }] });
  assert.equal(again.data.moved, 1);
  assert.equal(evidence(d, a.id, id)['3'].topic_id, 't-cell-division');

  // Undo the first move: the rows wait again and so does the label.
  const u = await a.c.call('POST', '/api/p/undo', { batch_id: mv.data.batch_id });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  ev = evidence(d, a.id, id);
  assert.equal(ev['1'].topic_id, null);
  assert.equal(ev['2'].topic_id, null);
  item = d.row('SELECT status, resolved_topic_id FROM topic_queue WHERE user_id = ?', a.id);
  assert.equal(item.status, 'open');
  assert.equal((await a.c.call('GET', '/api/p/results/unmatched')).data.rows.length, 2);
  d.close();
});

test('results_match: their Claude lists the rows waiting and moves them by topic name; another person cannot', async () => {
  const { d, env, a } = await setup();
  const k = await connector(env, a.c);
  const saved = await k.call('log_results', { subject: 'x-biology', rows: [{ q: '1', result: 'wrong', topic: 'Active site shape' }] });
  assert.equal(saved.structuredContent.unplaced, 1);
  const list = await k.call('results_match', {});
  assert.ok(!list.isError, JSON.stringify(list));
  assert.equal(list.structuredContent.results.length, 1);
  const row = list.structuredContent.results[0].id;
  assert.equal(list.structuredContent.results[0].topic, 'Active site shape');

  const miss = await k.call('results_match', { moves: [{ id: row, topic: 'Thermodynamics of stars' }] });
  assert.equal(miss.isError, true);
  const mv = await k.call('results_match', { moves: [{ id: row, topic: 'enzymes' }] });
  assert.ok(!mv.isError, JSON.stringify(mv));
  assert.equal(mv.structuredContent.moved, 1);
  assert.deepEqual(mv.structuredContent.topics, ['Enzymes']);
  assert.equal(d.row("SELECT topic_id FROM evidence WHERE user_id = ? AND obs_key = ?", a.id, row).topic_id, 't-enzymes');
  const ev = d.row("SELECT actor FROM map_events WHERE user_id = ? AND kind = 'results.moved' ORDER BY seq DESC LIMIT 1", a.id);
  assert.equal(ev.actor, 'claude');
  // Undo through their Claude puts it back in "Not matched yet"; a topic id works as well as a name.
  const undo = await k.call('undo_change', { batch_id: mv.structuredContent.batch_id });
  assert.ok(!undo.isError, JSON.stringify(undo));
  assert.equal(d.row("SELECT topic_id FROM evidence WHERE user_id = ? AND obs_key = ?", a.id, row).topic_id, null);
  assert.equal((await k.call('results_match', {})).structuredContent.results.length, 1);
  const byId = await k.call('results_match', { moves: [{ id: row, topic: 't-enzymes' }] });
  assert.equal(byId.structuredContent.moved, 1);

  // Someone else can neither see nor move that row.
  const b = await signedIn(env, 'Sam', { profile: 'alevel' });
  seed(d, b.id);
  assert.deepEqual((await b.c.call('GET', '/api/p/results/unmatched')).data.rows, []);
  const steal = await b.c.call('POST', '/api/p/results/move', { moves: [{ row, topic_id: 't-cell-division' }] });
  assert.equal(steal.status, 404);
  assert.equal(d.row("SELECT topic_id FROM evidence WHERE user_id = ? AND obs_key = ?", a.id, row).topic_id, 't-enzymes');
  d.close();
});
