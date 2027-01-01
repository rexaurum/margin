import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb, runDueRules } from '../src/db';
import { createApp } from '../src/app';

const db = openDb(':memory:');
const app = createApp({ db });
let token = '';
const at = (s = '2026-12-04T00:00:00Z') => s;

describe('server', () => {
  beforeAll(async () => {
    const r = await request(app).post('/api/auth/signup').send({ email: 'me@example.com', password: 'correct horse battery', tz: 'Australia/Sydney' });
    expect(r.status).toBe(200);
    token = r.body.token;
  });

  it('refuses a second owner and wrong passwords', async () => {
    expect((await request(app).post('/api/auth/signup').send({ email: 'x@example.com', password: 'another password!' })).status).toBe(403);
    expect((await request(app).post('/api/auth/login').send({ email: 'me@example.com', password: 'nope nope nope' })).status).toBe(401);
    expect((await request(app).get('/api/sync/pull')).status).toBe(401);
  });

  it('shows the privacy and terms pages without signing in', async () => {
    for (const [at, words] of [['/privacy', 'Privacy policy'], ['/terms', 'Terms of service']]) {
      const r = await request(app).get(at);
      expect(r.status).toBe(200);
      expect(r.type).toBe('text/html');
      expect(r.text).toContain(`<h1>${words}</h1>`);
    }
  });

  it('applies pushed ops exactly once', async () => {
    const ops = [
      { t: 'put', kind: 'task', id: 't_inv', opId: 'o1', at: at(), fields: { title: 'Send invoice', date: '2026-12-04', time: '09:00', tz: 'Australia/Sydney', recurrence: { freq: 'week', interval: 1, byDay: [5], mode: 'fixed', anchor: '2026-12-04', text: 'every Friday' }, priority: 1, labels: ['finance'] } },
      { t: 'complete', id: 't_inv', occurrence: '2026-12-04', opId: 'o2', at: at('2026-12-03T23:00:00Z') },
    ];
    const auth = { Authorization: `Bearer ${token}` };
    await request(app).post('/api/sync/push').set(auth).send({ ops });
    const again = await request(app).post('/api/sync/push').set(auth).send({ ops });
    expect(again.body.results.every((r: any) => r.duplicate)).toBe(true);
    const pulled = await request(app).get('/api/sync/pull?since=0').set(auth);
    const tasks = pulled.body.records.filter((r: any) => r.kind === 'task').map((r: any) => r.data);
    expect(tasks.filter((t: any) => t.completedAt)).toHaveLength(1);
    expect(tasks.find((t: any) => t.id === 't_inv').date).toBe('2026-12-11');
  });

  it('merges offline edits to one note from two devices', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const blocks = [{ id: 'a', type: 'p', text: 'one' }, { id: 'b', type: 'p', text: 'two' }];
    await request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind: 'note', id: 'n_m', opId: 'm1', at: at(), fields: { title: 'Plan', blocks } }] });
    const base = (await request(app).get('/api/sync/pull?since=0').set(auth)).body.records.find((r: any) => r.data.id === 'n_m').data.rev;
    // device A edits block a, device B edits block b, both from the same base
    await request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind: 'note', id: 'n_m', opId: 'm2', at: at(), baseRev: base, fields: { blocks: [{ ...blocks[0], text: 'one (A)' }, blocks[1]] } }] });
    const r = await request(app).post('/api/sync/push').set(auth).send({ ops: [{ t: 'put', kind: 'note', id: 'n_m', opId: 'm3', at: at(), baseRev: base, fields: { blocks: [blocks[0], { ...blocks[1], text: 'two (B)' }] } }] });
    expect(r.body.results[0].ok).toBe(true);
    const note = (await request(app).get('/api/sync/pull?since=0').set(auth)).body.records.find((x: any) => x.data.id === 'n_m').data;
    expect(note.blocks.map((b: any) => b.text)).toEqual(['one (A)', 'two (B)']);
    const revs = await request(app).get('/api/notes/n_m/revisions').set(auth);
    expect(revs.body.revisions.length).toBeGreaterThanOrEqual(3);
  });

  describe('MCP', () => {
    let server: Server;
    let client: Client;
    beforeAll(async () => {
      const t = await request(app).post('/api/tokens').set({ Authorization: `Bearer ${token}` }).send({ name: 'Claude' });
      server = app.listen(0);
      const port = (server.address() as AddressInfo).port;
      client = new Client({ name: 'test', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/${t.body.token}`)));
    });
    afterAll(() => server?.close());

    it('lists tools and round-trips a note → linked task', async () => {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      expect(tools).toEqual(expect.arrayContaining(['search', 'fetch', 'add_task', 'list_tasks', 'convert_note_lines', 'create_note']));
      const created: any = await client.callTool({ name: 'create_note', arguments: { title: 'Anniversary video', markdown: 'Use the acoustic take for the opening\nAsk Shirlyn to choose the photos by Friday\nExport a portrait cut after the photos are ready' } });
      const noteId = created.content[0].text.match(/note:(\S+)/)[1];
      const dry: any = await client.callTool({ name: 'convert_note_lines', arguments: { note_id: noteId, line_texts: ['Shirlyn', 'portrait'] } });
      expect(dry.content[0].text).toContain('Proposed 2 task(s)');
      await client.callTool({ name: 'convert_note_lines', arguments: { note_id: noteId, line_texts: ['Shirlyn', 'portrait'], dry_run: false } });
      const twice: any = await client.callTool({ name: 'convert_note_lines', arguments: { note_id: noteId, line_texts: ['Shirlyn', 'portrait'], dry_run: false } });
      expect(twice.content[0].text).toContain('Created 0');
      const s: any = await client.callTool({ name: 'search', arguments: { query: 'portrait' } });
      const results = JSON.parse(s.content[0].text).results;
      expect(results.some((r: any) => r.id.startsWith('task:'))).toBe(true);
      const added: any = await client.callTool({ name: 'add_task', arguments: { text: 'Call Ana tomorrow at 3pm p2' } });
      expect(added.content[0].text).toMatch(/Call Ana .* p2/);
    });

    it('reads filters, moves between sections and uses templates', async () => {
      const auth = { Authorization: `Bearer ${token}` };
      const put = (kind: string, id: string, fields: object) => ({ t: 'put', kind, id, opId: `org_${id}`, at: at(), fields });
      await request(app).post('/api/sync/push').set(auth).send({ ops: [
        put('project', 'p_trip', { name: 'Trip', sections: [{ id: 's1', name: 'Book' }, { id: 's2', name: 'Pack' }] }),
        put('filter', 'f1', { name: 'Urgent', query: { priorities: [1], text: 'visa' } }),
        put('template', 'm1', { name: 'Packing', sections: [{ id: 'x', name: 'pack' }], tasks: [{ key: 'k', title: 'Socks', day: 2, priority: 4, labels: [], sectionId: 'x' }] }),
      ] });
      const call = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })) as any).content[0].text as string;
      const id = (await call('add_task', { title: 'Get visa', project: 'Trip', section: 'book', priority: 1 })).match(/id:(\S+)/)![1];
      expect(await call('update_task', { id, section: 'Pack' })).toContain('section:Pack');
      expect(await call('update_task', { id, section: 'Nope' })).toContain('Sections: Book, Pack');
      expect(await call('list_tasks', { view: 'filter', filter: 'urgent' })).toMatch(/Urgent .*: 1\n.*Get visa/);
      expect(await call('list_tasks', { view: 'filter', filter: 'zzz' })).toContain('Available: Urgent');
      expect(await call('use_template', { template: 'packing', project: 'Trip', start: '2027-01-01' })).toContain('Created 1 tasks');
      expect(await call('list_tasks', { view: 'project', project: 'Trip' })).toMatch(/Socks.*2027-01-03.*section:Pack/);
      expect(await call('list_projects', {})).toContain('sections: Book (0), Pack (2)');
      expect(await call('use_template', { template: 'packing' })).toContain('Give either');
      const ex = (await request(app).get('/api/export').set(auth)).body;
      expect([ex.filters.length, ex.templates.length]).toEqual([1, 1]);
      const hits = JSON.parse(await call('search', { query: 'packing' })).results;
      expect(hits).toEqual([]); // filters and templates aren't search results
    });

    it('lists and ticks habits, and sums up a week', async () => {
      const call = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })) as any).content[0].text as string;
      await request(app).post('/api/sync/push').set({ Authorization: `Bearer ${token}` }).send({ ops: [
        { t: 'put', kind: 'habit', id: 'h1', opId: 'hb1', at: at(), fields: { name: 'Read' } },
        { t: 'put', kind: 'focus', id: 'f1', opId: 'hb2', at: at(), fields: { date: '2026-12-02', minutes: 50 } },
      ] });
      expect(await call('list_habits', {})).toContain('Read · Every day · still to do today');
      expect(await call('mark_habit', { habit: 'read' })).toContain('Read: done');
      expect(await call('list_habits', {})).toContain('done today');
      expect(await call('mark_habit', { habit: 'read', date: '2999-01-01' })).toContain('not in the future');
      expect(await call('week_summary', { date: '2026-12-04' })).toMatch(/Week 2026-11-30 to 2026-12-06\nFocus by day .*: 0, 0, 50 min/);
    });

    it('adds subtasks under a task', async () => {
      const call = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })) as any).content[0].text as string;
      const idOf = (s: string) => s.match(/id:(\S+)/)![1];
      const parent = idOf(await call('add_task', { title: 'Courses', project: 'Study', create_project: true }));
      const child = await call('add_task', { title: 'Course one', description: 'https://example.com/1', parent_id: parent });
      expect(child).toContain(`subtask-of:${parent}`);
      expect(child).toContain('#Study');
      await call('add_task', { title: 'Course two', parent_id: `task:${parent}` });
      await call('complete_task', { id: idOf(child) });
      expect(JSON.parse(await call('fetch', { id: `task:${parent}` })).text).toMatch(/Subtasks:\n\[x\] Course one.*\n\[ \] Course two/);
      expect(await call('add_task', { title: 'x', parent_id: 'nope' })).toContain('Parent task not found');
      expect(await call('add_task', { title: 'x', parent_id: parent, project: 'Trip' })).toContain('parent’s project');
      await call('complete_task', { id: parent });
      expect(await call('add_task', { title: 'x', parent_id: parent })).toContain('Reopen it first');
    });

    it('runs a board: lists, automations, fields and the archive', async () => {
      const call = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })) as any).content[0].text as string;
      expect(await call('create_project', { name: 'Sungka' })).toContain('lists: To do, Doing, Done');
      const id = (await call('add_task', { title: 'Draw the board', project: 'Sungka', section: 'To do', date: '2020-01-01' })).match(/id:(\S+)/)![1];
      const other = (await call('add_task', { title: 'Old idea', project: 'Sungka', section: 'To do' })).match(/id:(\S+)/)![1];
      expect(await call('update_task', { id, section: 'Done' })).toMatch(/^Updated: \[x\]/); // the Done list ticks it
      expect(await call('update_task', { id, section: 'Doing' })).toMatch(/^Updated: \[ \].*section:Doing/); // and opens it again
      await call('complete_task', { id });
      expect(await call('show_board', { project: 'sungka' })).toMatch(/\[To do\] 1\n.*Old idea.*\n\n\[Doing\] 0\n\n\[Done\] 1\n\[x\] Draw the board/);
      await call('update_task', { id: other, archived: true });
      expect(await call('show_board', { project: 'sungka' })).toMatch(/\[To do\] 0[\s\S]*1 archived/);
      expect(await call('list_tasks', { view: 'project', project: 'Sungka' })).not.toContain('Old idea');
      expect(await call('add_task', { title: 'x', project: 'Sungka', fields: { Cost: 3 } })).toContain('no custom fields');
      const pid = (await call('list_projects', {})).match(/Sungka · id:(\S+)/)![1];
      await request(app).post('/api/sync/push').set({ Authorization: `Bearer ${token}` }).send({ ops: [{ t: 'put', kind: 'project', id: pid, opId: 'fld1', at: at(), fields: { fields: [{ id: 'c1', name: 'Cost', type: 'number' }, { id: 'c2', name: 'Stage', type: 'choice', options: ['Idea', 'Ready'] }] } }] });
      expect(await call('add_task', { title: 'Buy shells', project: 'Sungka', date: '2020-01-01', fields: { cost: '12.5', stage: 'ready' } })).toMatch(/Cost:12.5 · Stage:Ready/);
      expect(await call('add_task', { title: 'x', project: 'Sungka', fields: { Stage: 'Nope' } })).toContain('Choices: Idea, Ready');
      expect(await call('organise_project', { project: 'sungka', add_lists: ['Later', 'doing'], pinned: true, color: 'teal' })).toBe('Sungka: active, pinned, lists: To do, Doing, Done, Later.');
      expect(await call('list_tasks', { view: 'today' })).toContain('Buy shells');
      expect(await call('organise_project', { project: 'sungka', archived: true })).toContain('in the archive');
      expect(await call('list_tasks', { view: 'today' })).not.toContain('Buy shells'); // a finished project leaves Today
      expect(await call('list_projects', {})).not.toContain('Sungka');
      expect(await call('list_projects', { archived: true })).toMatch(/^Sungka · .*archived \d{4}/);
      expect(await call('organise_project', { project: 'sungka', archived: false })).toContain('active, pinned');
      expect(await call('organise_project', { project: 'sungka' })).toContain('Give archived');
    });

    it('runs due-date automations once per due date', async () => {
      const push = (ops: object[]) => request(app).post('/api/sync/push').set({ Authorization: `Bearer ${token}` }).send({ ops });
      await push([
        { t: 'put', kind: 'project', id: 'pd', opId: 'dr1', at: at(), fields: { name: 'Due', sections: [{ id: 'l1', name: 'Later' }, { id: 'l2', name: 'Now' }], rules: [{ id: 'r1', on: 'due', days: 2, do: [{ t: 'move', sectionId: 'l2' }, { t: 'label', label: 'soon' }] }] } },
        { t: 'put', kind: 'task', id: 'td', opId: 'dr2', at: at(), fields: { title: 'Pay', projectId: 'pd', sectionId: 'l1', deadline: '2030-01-10' } },
      ]);
      const get = async () => (await request(app).get('/api/export').set({ Authorization: `Bearer ${token}` })).body.tasks.find((t: any) => t.id === 'td');
      expect(runDueRules(db, Date.parse('2030-01-07T01:00:00Z'))).toBe(0);
      expect(runDueRules(db, Date.parse('2030-01-08T03:00:00Z'))).toBe(1);
      expect(await get()).toMatchObject({ sectionId: 'l2', labels: ['soon'] });
      await push([{ t: 'put', kind: 'task', id: 'td', opId: 'dr3', at: at(), fields: { sectionId: 'l1' } }]);
      expect(runDueRules(db, Date.parse('2030-01-09T03:00:00Z'))).toBe(0); // moved back by hand: left alone
      await push([{ t: 'put', kind: 'task', id: 'td', opId: 'dr4', at: at(), fields: { deadline: '2030-02-10' } }]);
      expect(runDueRules(db, Date.parse('2030-02-08T03:00:00Z'))).toBe(1); // a new due date counts again
    });

    it('chooses what is next and finds free time', async () => {
      const call = async (name: string, args: object) => ((await client.callTool({ name, arguments: args as any })) as any).content[0].text as string;
      const id = (await call('add_task', { title: 'Big one', date: '2099-03-02', time: '10:00', duration_minutes: 120 })).match(/id:(\S+)/)![1];
      expect(await call('find_time', { duration_minutes: 60, from: '2099-03-02', earliest: '09:30', count: 2, days: 1 })).toMatch(/^2099-03-02 .* 12:00 to 13:00\n2099-03-02 .* 14:30 to 15:30$/);
      expect(await call('find_time', { duration_minutes: 700, days: 1, from: '2099-03-02' })).toContain('No free slot');
      await call('update_task', { id, date: null, time: null, up_next: true });
      expect(await call('list_tasks', { view: 'today' })).toMatch(/^Up next: Big one/);
      await call('update_task', { id, up_next: false });
      expect(await call('list_tasks', { view: 'today' })).not.toContain('Up next');
    });

    it('rejects requests without a valid assistant token', async () => {
      const r = await request(app).post('/mcp/nope').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(r.status).toBe(401);
      const sessionTokenRejected = await request(app).post(`/mcp/${token}`).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(sessionTokenRejected.status).toBe(401);
    });
  });
});
