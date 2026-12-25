import {
  type ExportEvent,
  type ExportPerson,
  type ExportTree,
  grouped,
  sorted,
} from '../sheet/export-tree.js';

export interface ExportedMarriage {
  partners: [ExportPerson, ExportPerson];
  order: number;
  marriage?: ExportEvent;
  divorce?: ExportEvent;
}

/** The couples, both live, by the first partner and the rank of the union. */
export const exportMarriages = (tree: ExportTree): ExportedMarriage[] => {
  const eventsOf = grouped(tree.events, (event) => [event.unionId]);
  const unionsOf = grouped(tree.unions, (union) => [union.partnerAId]);
  const byId = new Map(tree.people.map((person) => [person.id, person]));
  return sorted(tree.people).flatMap((person) =>
    (unionsOf.get(person.id) ?? [])
      .sort((a, b) => a.order - b.order)
      .flatMap((union) => {
        const partner = union.partnerBId && byId.get(union.partnerBId);
        if (!partner) return [];
        const events = eventsOf.get(union.id) ?? [];
        return [
          {
            partners: [person, partner] satisfies [unknown, unknown],
            order: union.order,
            marriage: events.find((event) => event.kind === 'marriage'),
            divorce: events.find((event) => event.kind === 'divorce'),
          },
        ];
      }),
  );
};
