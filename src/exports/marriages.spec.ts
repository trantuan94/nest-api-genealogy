import type {
  ExportEvent,
  ExportPerson,
  ExportTree,
  ExportUnion,
} from '../sheet/export-tree.js';
import { exportMarriages } from './marriages.js';

const person = (
  number: number,
  fields: Partial<ExportPerson> = {},
): ExportPerson => ({
  id: `p${number}`,
  number,
  surname: 'Nguyễn',
  names: [
    { kind: 'birth', value: `Văn ${number}`, hanValue: null, isPrimary: true },
  ],
  gender: 'male',
  lineage: 'member',
  generation: null,
  isLiving: true,
  hometown: null,
  bio: null,
  notes: null,
  address: null,
  contact: null,
  ...fields,
});

const event = (
  kind: ExportEvent['kind'],
  fields: Partial<ExportEvent>,
): ExportEvent => ({
  personId: null,
  unionId: null,
  kind,
  calendar: 'solar',
  year: 1900,
  month: null,
  day: null,
  isLeapMonth: false,
  qualifier: 'exact',
  yearTo: null,
  place: null,
  notes: null,
  ...fields,
});

const union = (
  id: string,
  a: number,
  b: number | null,
  order = 1,
): ExportUnion => ({
  id,
  partnerAId: `p${a}`,
  partnerBId: b === null ? null : `p${b}`,
  order,
});

const tree = (fields: Partial<ExportTree>): ExportTree => ({
  people: [],
  unions: [],
  children: [],
  events: [],
  ...fields,
});

describe('exportMarriages', () => {
  it('lists the couples of living rows, by the rank of each', () => {
    const marriages = exportMarriages(
      tree({
        people: [person(1), person(2), person(3)],
        unions: [
          union('u2', 1, 3, 2),
          union('u1', 1, 2, 1),
          union('u3', 2, null),
          union('u4', 2, 9),
        ],
        events: [
          event('marriage', { unionId: 'u1' }),
          event('divorce', { unionId: 'u1', year: 1910 }),
        ],
      }),
    );
    expect(
      marriages.map(({ partners, order, marriage, divorce }) => [
        ...partners.map(({ number }) => number),
        order,
        marriage?.year,
        divorce?.year,
      ]),
    ).toEqual([
      [1, 2, 1, 1900, 1910],
      [1, 3, 2, undefined, undefined],
    ]);
  });
});
