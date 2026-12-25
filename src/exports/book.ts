import { deathLunarDay } from '../events/event-date.js';
import { writeDateText } from '../imports/date-text.js';
import { personCodeOf } from '../people/person-code.js';
import { fullNameOf } from '../people/person.js';
import {
  type ExportEvent,
  type ExportPerson,
  type ExportTree,
  type ExportUnion,
  nameAndCode,
} from './export-rows.js';

/** One line of an entry: a fact, or the name of a spouse to stand out. */
export interface BookLine {
  text: string;
  isSpouse?: true;
  /** Whom the line introduces, for the index to find. */
  personId?: string;
}

/** A person with an entry of their own, and the spouses under it. */
export interface BookEntry {
  personId: string;
  title: string;
  lines: BookLine[];
}

export interface BookSection {
  title: string;
  entries: BookEntry[];
}

export interface Book {
  sections: BookSection[];
  /** Everyone an entry introduces, by given name. */
  index: { letter: string; people: { personId: string; text: string }[] }[];
  /** The giỗ of the year, by lunar month. */
  calendar: { month: number; days: { day: number; people: string[] }[] }[];
  counts: { people: number; generations: number };
}

const WIFE = { female: 'Vợ', male: 'Chồng', unknown: 'Vợ/chồng' } as const;
const GENDER_TEXT = { male: 'Nam', female: 'Nữ', unknown: undefined } as const;
const NAME_LABELS = {
  birth: 'Tên khai sinh',
  common: 'Tên thường gọi',
  taboo: 'Tên húy',
  courtesy: 'Tên tự',
  pen: 'Tên hiệu',
  posthumous: 'Tên thụy',
  religious: 'Pháp danh',
} as const;
const EVENT_LABELS = [
  ['birth', 'Sinh'],
  ['death', 'Mất'],
  ['burial', 'An táng'],
] as const;

const printed = (date: ExportEvent) =>
  writeDateText(date).replace(/ âm$/, ' âm lịch');

const withHan = (value: string, han: string | null) =>
  han === null ? value : `${value} (${han})`;

const groupBy = <T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> => {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

/** By the last word of the name, as Vietnamese lists people. */
const givenNameOf = (person: ExportPerson) =>
  fullNameOf(person).split(' ').at(-1)!;

const vietnamese = new Intl.Collator('vi');

/** The letter a name is listed under: Ă, Â and Đ are their own, Ấ is Â. */
const letterOf = (person: ExportPerson) =>
  givenNameOf(person)
    .charAt(0)
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300\u0301\u0303\u0309\u0323]/g, '')
    .normalize('NFC');

/**
 * What the clan's book says (GLOSSARY.md → *Book*), before it is laid out.
 * It leaves the clan's hands, so of the living it says only their name,
 * gender, birth year and family, and it never says a note or where anyone
 * lives. `only` keeps the people of one branch.
 */
export const composeBook = (tree: ExportTree, only?: Set<string>): Book =>
  new Composer(tree, only).compose();

class Composer {
  private readonly byId: Map<string, ExportPerson>;
  private readonly unionById: Map<string, ExportUnion>;
  private readonly unionsOf = new Map<string, ExportUnion[]>();
  private readonly childrenOf: Map<string, ExportTree['children']>;
  private readonly linksOf: Map<string, ExportTree['children']>;
  private readonly eventsOf: Map<string | null, ExportEvent[]>;
  /** Everyone introduced, in the order of the book. */
  private readonly introduced = new Set<ExportPerson>();

  constructor(
    private readonly tree: ExportTree,
    private readonly only: Set<string> | undefined,
  ) {
    this.byId = new Map(tree.people.map((person) => [person.id, person]));
    this.unionById = new Map(tree.unions.map((union) => [union.id, union]));
    for (const union of tree.unions) {
      for (const id of [union.partnerAId, union.partnerBId]) {
        if (id === null) continue;
        this.unionsOf.set(id, [...(this.unionsOf.get(id) ?? []), union]);
      }
    }
    this.childrenOf = groupBy(tree.children, (child) => child.unionId);
    this.linksOf = groupBy(tree.children, (child) => child.childId);
    this.eventsOf = groupBy(tree.events, (event) => event.personId);
  }

  compose(): Book {
    const members = this.tree.people.filter(
      (person) => person.lineage === 'member' && this.isIncluded(person),
    );
    const byGeneration = groupBy(members, (person) => person.generation);
    const numbers = [...byGeneration.keys()]
      .filter((generation) => generation !== null)
      .sort((a, b) => a - b);

    const sections: BookSection[] = [];
    let before = new Map<string, number>();
    for (const generation of numbers) {
      const people = this.ordered(byGeneration.get(generation)!, before);
      before = new Map(people.map((person, index) => [person.id, index]));
      sections.push({
        title: `Đời thứ ${generation}`,
        entries: people.map((person) => this.entryOf(person)),
      });
    }

    const unplaced = this.ordered(byGeneration.get(null) ?? [], new Map());
    const entries = unplaced.map((person) => this.entryOf(person));
    // Recorded, and yet to be linked: married to nobody the book names, or
    // outside the line with no family to say how.
    for (const person of this.byNumber(this.tree.people)) {
      if (
        (person.lineage === 'spouse' || this.isUnlinked(person)) &&
        this.isIncluded(person) &&
        !this.introduced.has(person)
      ) {
        entries.push(this.entryOf(person));
      }
    }
    if (entries.length > 0) sections.push({ title: 'Chưa xếp đời', entries });

    return {
      sections,
      index: this.index(),
      calendar: this.calendar(),
      counts: { people: this.introduced.size, generations: numbers.length },
    };
  }

  private isIncluded(person: ExportPerson) {
    return !this.only || this.only.has(person.id);
  }

  private isUnlinked({ id }: ExportPerson) {
    return !this.unionsOf.has(id) && !this.linksOf.has(id);
  }

  private byNumber(people: ExportPerson[]) {
    return [...people].sort((a, b) => a.number - b.number);
  }

  // --- Order --------------------------------------------------------------

  /**
   * One generation: by the parent's place in the one before, then the rank of
   * the parents' union, then as `siblings`. Whoever has no parent there first.
   */
  private ordered(people: ExportPerson[], before: Map<string, number>) {
    const keyOf = (person: ExportPerson) => {
      const places = (this.linksOf.get(person.id) ?? []).flatMap((link) => {
        const union = this.unionById.get(link.unionId)!;
        return [union.partnerAId, union.partnerBId].flatMap((id) => {
          const place = id === null ? undefined : before.get(id);
          return place === undefined
            ? []
            : [{ place, union: union.order, link }];
        });
      });
      // Born to a union of the line rather than adopted into one.
      return places.sort(
        (a, b) =>
          Number(a.link.relation !== 'birth') -
            Number(b.link.relation !== 'birth') || a.place - b.place,
      )[0];
    };
    return people
      .map((person) => ({ person, key: keyOf(person) }))
      .sort(
        (a, b) =>
          (a.key?.place ?? -1) - (b.key?.place ?? -1) ||
          (a.key?.union ?? 0) - (b.key?.union ?? 0) ||
          this.siblings(
            [a.person, a.key?.link.birthOrder ?? null],
            [b.person, b.key?.link.birthOrder ?? null],
          ),
      )
      .map(({ person }) => person);
  }

  /** By birth order, those without one last; then as they were recorded. */
  private siblings(
    [a, orderA]: [ExportPerson, number | null],
    [b, orderB]: [ExportPerson, number | null],
  ) {
    const rank = (order: number | null) => order ?? Number.MAX_SAFE_INTEGER;
    return rank(orderA) - rank(orderB) || a.number - b.number;
  }

  // --- Entries ------------------------------------------------------------

  private entryOf(person: ExportPerson): BookEntry {
    this.introduced.add(person);
    const unions = [...(this.unionsOf.get(person.id) ?? [])].sort(
      (a, b) => a.order - b.order,
    );
    const couples = unions.filter((union) => this.partnerIn(union, person));
    return {
      personId: person.id,
      title: this.titleOf(person),
      lines: [
        ...this.parentsOf(person, true).map((text) => ({ text })),
        ...this.factsOf(person).map((text) => ({ text })),
        ...unions.flatMap((union) =>
          this.unionLines(person, union, couples.length > 1),
        ),
      ],
    };
  }

  private titleOf(person: ExportPerson) {
    const han = person.names.find((name) => name.isPrimary)?.hanValue ?? null;
    const name = person.isLiving
      ? fullNameOf(person)
      : withHan(fullNameOf(person), han);
    return `${personCodeOf(person.number)}. ${name}`;
  }

  private partnerIn(union: ExportUnion, person: ExportPerson) {
    const id =
      union.partnerAId === person.id ? union.partnerBId : union.partnerAId;
    return id === null ? undefined : this.byId.get(id);
  }

  private unionLines(
    person: ExportPerson,
    union: ExportUnion,
    isOneOfMany: boolean,
  ): BookLine[] {
    const partner = this.partnerIn(union, person);
    const children = this.childrenLine(union);
    if (!partner) return children.map((text) => ({ text }));

    // The order ranks the unions of the first partner, no one else's.
    const rank =
      !isOneOfMany || union.partnerAId !== person.id
        ? ''
        : union.order === 1
          ? ' cả'
          : ` thứ ${union.order}`;
    const heading = `${WIFE[partner.gender]}${partner.gender === 'female' ? rank : ''}: ${nameAndCode(partner)}`;
    // Of the clan too: they have, or will have, an entry of their own.
    if (partner.lineage === 'member' && this.isIncluded(partner)) {
      return [
        { text: heading, isSpouse: true },
        ...children.map((text) => ({ text })),
      ];
    }
    // Married twice into the clan: told in full once.
    const isNew = !this.introduced.has(partner);
    this.introduced.add(partner);
    return [
      {
        text: heading,
        isSpouse: true,
        ...(isNew ? { personId: partner.id } : {}),
      },
      ...(isNew
        ? [...this.parentsOf(partner, false), ...this.factsOf(partner)]
        : []
      ).map((text) => ({ text })),
      ...children.map((text) => ({ text })),
    ];
  }

  private childrenLine(union: ExportUnion): string[] {
    const children = (this.childrenOf.get(union.id) ?? [])
      .flatMap((link) => {
        const child = this.byId.get(link.childId);
        return child ? [{ child, link }] : [];
      })
      .sort((a, b) =>
        this.siblings(
          [a.child, a.link.birthOrder],
          [b.child, b.link.birthOrder],
        ),
      );
    if (children.length === 0) return [];
    const names = children.map(({ child, link }) => {
      // Only those of the clan's line have an entry to be found by code.
      const name =
        child.lineage === 'member' ? nameAndCode(child) : fullNameOf(child);
      const how = { birth: '', adopted: ', con nuôi', step: ', con riêng' };
      return `${name}${how[link.relation]}`;
    });
    return [`Con: ${names.join('; ')}`];
  }

  /** Whose child someone is: every pair of parents, those by birth first. */
  private parentsOf(person: ExportPerson, withCodes: boolean): string[] {
    const how = { birth: 'Con', adopted: 'Con nuôi', step: 'Con riêng' };
    const rank = { birth: 0, adopted: 1, step: 2 };
    return [...(this.linksOf.get(person.id) ?? [])]
      .sort((a, b) => rank[a.relation] - rank[b.relation])
      .flatMap((link) => {
        const union = this.unionById.get(link.unionId)!;
        const parents = [union.partnerAId, union.partnerBId]
          .map((id) => (id === null ? undefined : this.byId.get(id)))
          .filter((parent) => parent !== undefined)
          // The father first, as the family says it.
          .sort(
            (a, b) =>
              Number(a.gender === 'female') - Number(b.gender === 'female'),
          );
        if (parents.length === 0) return [];
        const order =
          link.relation === 'birth' && link.birthOrder !== null
            ? ` thứ ${link.birthOrder}`
            : '';
        const names = parents.map(withCodes ? nameAndCode : fullNameOf);
        return [`${how[link.relation]}${order} của ${names.join(' và ')}`];
      });
  }

  /** What is told of a person; of a living one, their birth year alone. */
  private factsOf(person: ExportPerson): string[] {
    const events = this.eventsOf.get(person.id) ?? [];
    const gender = GENDER_TEXT[person.gender];
    if (person.isLiving) {
      const birth = events.find((event) => event.kind === 'birth');
      const year =
        birth &&
        `sinh ${printed({ ...birth, month: null, day: null, isLeapMonth: false })}`;
      const facts = [gender, year].filter((fact) => fact !== undefined);
      return facts.length > 0 ? [capitalized(facts.join(', '))] : [];
    }
    const names = person.names
      .filter((name) => !name.isPrimary)
      .map(
        (name) =>
          `${NAME_LABELS[name.kind]}: ${withHan(name.value, name.hanValue)}`,
      );
    const dates = EVENT_LABELS.flatMap(([kind, label]) =>
      events
        .filter((event) => event.kind === kind)
        .map(
          (event) =>
            `${label}: ${printed(event)}${event.place === null ? '' : `, tại ${event.place}`}`,
        ),
    );
    const giỗ = this.giỗOf(person);
    return [
      gender,
      ...names,
      ...dates,
      giỗ && `Giỗ: ngày ${giỗ.day} tháng ${giỗ.month} âm lịch`,
      dates.some((date) => date.startsWith('Mất')) ? undefined : 'Đã mất',
      person.hometown === null ? undefined : `Quê quán: ${person.hometown}`,
      ...(person.bio?.split(/\n+/) ?? []),
    ].filter((fact) => fact !== undefined && fact.trim() !== '') as string[];
  }

  private giỗOf(person: ExportPerson) {
    const death = this.eventsOf
      .get(person.id)
      ?.find((event) => event.kind === 'death');
    return person.isLiving || !death ? undefined : deathLunarDay(death);
  }

  // --- The end of the book ------------------------------------------------

  private index(): Book['index'] {
    const people = [...this.introduced].sort(
      (a, b) =>
        vietnamese.compare(letterOf(a), letterOf(b)) ||
        vietnamese.compare(givenNameOf(a), givenNameOf(b)) ||
        vietnamese.compare(fullNameOf(a), fullNameOf(b)) ||
        a.number - b.number,
    );
    return [...groupBy(people, letterOf)].map(([letter, group]) => ({
      letter,
      people: group.map((person) => ({
        personId: person.id,
        text: nameAndCode(person),
      })),
    }));
  }

  private calendar(): Book['calendar'] {
    const days = [...this.introduced].flatMap((person) => {
      const day = this.giỗOf(person);
      return day ? [{ ...day, text: nameAndCode(person) }] : [];
    });
    return [...groupBy(days, (day) => day.month)]
      .sort(([a], [b]) => a - b)
      .map(([month, inMonth]) => ({
        month,
        days: [...groupBy(inMonth, (day) => day.day)]
          .sort(([a], [b]) => a - b)
          .map(([day, on]) => ({ day, people: on.map(({ text }) => text) })),
      }));
  }
}

const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);
