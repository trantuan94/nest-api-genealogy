import { entriesOf, isChange } from './revision-entry.js';

interface Thing {
  id: string;
  name: string;
  tags: string[];
  touchedAt: number;
}

const thing = (fields: Partial<Thing> = {}): Thing => ({
  id: 't1',
  name: 'A',
  tags: ['x'],
  touchedAt: 1,
  ...fields,
});
const history = entriesOf('branch', ({ id, name, tags }: Thing) => ({
  id,
  name,
  tags,
}));
const A = { id: 't1', name: 'A', tags: ['x'] };
const B = { ...A, name: 'B' };

describe('entriesOf', () => {
  it('keeps the snapshots a change has, and only those', () => {
    const about = { entity: 'branch', entityId: 't1' };
    const [was, is] = [thing(), thing({ name: 'B' })];
    expect([
      history.created(is),
      history.updated(was, is),
      history.deleted(was),
      history.restored(was, is),
    ]).toEqual([
      { ...about, action: 'create', before: null, after: B },
      { ...about, action: 'update', before: A, after: B },
      { ...about, action: 'delete', before: A, after: null },
      { ...about, action: 'restore', before: A, after: B },
    ]);
  });
});

describe('isChange', () => {
  it('is false only of an update that left the snapshot as it was', () => {
    const [was, touched] = [thing(), thing({ touchedAt: 2 })];
    expect(isChange(history.updated(was, touched))).toBe(false);
    expect(isChange(history.updated(was, thing({ tags: ['y'] })))).toBe(true);
    expect(isChange(history.restored(was, touched))).toBe(true);
    expect(isChange(history.created(was))).toBe(true);
    expect(isChange(history.deleted(was))).toBe(true);
  });
});
