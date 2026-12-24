import type { Calendar, Qualifier } from '../events/events.table.js';
import type { Gender } from '../people/people.table.js';
import { type ChildRelation, LINE_RELATIONS } from '../tree/unions.table.js';

/**
 * Kinship terms (GLOSSARY.md → *Kinship term*, ADR-0006): what one person
 * of the tree calls another, by the Northern convention with *vai vế* — a
 * collateral relative's term follows the seniority of the line, not age.
 * Pure: the caller loads the tree.
 */

export interface KinBirth {
  calendar: Calendar;
  year: number;
  /** Absent, as null, when the reader may not see the day (`withoutDayParts`). */
  month?: number | null;
  day?: number | null;
  qualifier: Qualifier;
  /** The earliest Julian day the date can mean (`sortKeyOf`). */
  sortKey: number;
}

export interface KinPerson {
  id: string;
  gender: Gender;
  birth: KinBirth | null;
}

export interface KinUnion {
  id: string;
  partnerAId: string;
  partnerBId: string | null;
  /** Ranks `partner_a`'s unions: 1 for vợ cả, 2 for vợ lẽ… */
  order: number;
}

export interface KinChild {
  unionId: string;
  childId: string;
  relation: ChildRelation;
  birthOrder: number | null;
}

/** The live people only: a deleted person is neither an end nor passed through. */
export interface KinTree {
  people: KinPerson[];
  unions: KinUnion[];
  children: KinChild[];
}

export type KinStepRelation = 'self' | 'parent' | 'child' | 'spouse';

export interface KinStep {
  personId: string;
  /** How this person stands to the one before it. */
  relation: KinStepRelation;
  /** A parent or child step through adoption. */
  adopted?: true;
}

export interface KinPath {
  /** What the first person calls the last; null past the convention's reach. */
  term: string | null;
  /** What the last person calls the first. */
  reciprocalTerm: string | null;
  /** True when a term is a combined form: seniority or a gender is unknown. */
  ambiguous: boolean;
  /** Generations the last person stands above the first (negative: below). */
  generationDelta: number;
  path: KinStep[];
  /** The path in words, read from the last person: "con trai của bố". */
  description: string;
}

export interface Kinship extends KinPath {
  /** Other ways the two are related, the next best first; at most three. */
  otherPaths: KinPath[];
}

/** Two people the tree does not connect at all. */
export const UNRELATED: Kinship = {
  term: null,
  reciprocalTerm: null,
  ambiguous: false,
  generationDelta: 0,
  path: [],
  description: '',
  otherPaths: [],
};

/** A common ancestor this far above either person still gets a term. */
export const MAX_COLLATERAL_DEPTH = 4;
export const MAX_OTHER_PATHS = 3;

/** A term and its alternatives: more than one is a combined form. */
type Term = string[];

/** The live people of a tree, by their links. */
export interface Graph {
  person: Map<string, KinPerson>;
  union: Map<string, KinUnion>;
  /** Each child's line parents (birth or adoption) and the row they come by. */
  parents: Map<string, { parentId: string; row: KinChild }[]>;
  /** `parents`, the other way round. */
  children: Map<string, string[]>;
  spouses: Map<string, string[]>;
}

/**
 * The one reading of a tree's rows, which giỗ reminders share. A union with
 * a deleted partner still ties its children to the other, whichever of the
 * two was deleted.
 */
export const buildGraph = (tree: KinTree): Graph => {
  const person = new Map(tree.people.map((p) => [p.id, p]));
  const union = new Map(tree.unions.map((u) => [u.id, u]));
  const livePartners = (u: KinUnion) =>
    [u.partnerAId, u.partnerBId].filter(
      (id): id is string => id !== null && person.has(id),
    );
  const parents = new Map<string, { parentId: string; row: KinChild }[]>();
  for (const row of tree.children) {
    const u = union.get(row.unionId);
    if (!u || !person.has(row.childId)) continue;
    if (!LINE_RELATIONS.includes(row.relation)) continue;
    for (const parentId of livePartners(u)) {
      parents.set(row.childId, [
        ...(parents.get(row.childId) ?? []),
        { parentId, row },
      ]);
    }
  }
  // Fathers before mothers, then by id: a path is chosen deterministically.
  const rank = (id: string) => (person.get(id)!.gender === 'male' ? 0 : 1);
  for (const list of parents.values()) {
    list.sort(
      (a, b) =>
        rank(a.parentId) - rank(b.parentId) ||
        a.parentId.localeCompare(b.parentId),
    );
  }
  const children = new Map<string, string[]>();
  for (const [child, list] of parents) {
    for (const { parentId } of list) {
      children.set(parentId, [...(children.get(parentId) ?? []), child]);
    }
  }
  const spouses = new Map<string, string[]>();
  for (const u of union.values()) {
    const [a, b] = livePartners(u);
    if (!a || !b) continue;
    spouses.set(a, [...(spouses.get(a) ?? []), b]);
    spouses.set(b, [...(spouses.get(b) ?? []), a]);
  }
  return { person, union, parents, children, spouses };
};

/**
 * The chains kept per ancestor: the shortest, as many as a kinship answers
 * paths. A tree folded on itself (cousins marrying, generation after
 * generation) reaches one ancestor by exponentially many chains; kept
 * whole, a crafted tree would hold a request for ever. A longer chain left
 * out only ever costs an `otherPaths` entry.
 */
export const MAX_CHAINS_PER_ANCESTOR = 1 + MAX_OTHER_PATHS;

/**
 * Every line ancestor of `id`, itself included, with the shortest chains up
 * to it (`MAX_CHAINS_PER_ANCESTOR`): one person may be reached through both
 * parents, or by birth and by adoption, and each is a different kinship.
 * Breadth first, so each ancestor is expanded at most that many times.
 */
const ancestorsOf = (graph: Graph, id: string): Map<string, string[][]> => {
  const chains = new Map<string, string[][]>();
  const queue: string[][] = [[id]];
  for (let next = 0; next < queue.length; next++) {
    const chain = queue[next]!;
    const top = chain.at(-1)!;
    const found = chains.get(top) ?? [];
    if (found.length === MAX_CHAINS_PER_ANCESTOR) continue;
    chains.set(top, [...found, chain]);
    for (const { parentId } of graph.parents.get(top) ?? []) {
      if (!chain.includes(parentId)) queue.push([...chain, parentId]);
    }
  }
  return chains;
};

interface BloodLink {
  /** From the first person up to the common ancestor. */
  up: string[];
  /** From the second person up to the common ancestor. */
  down: string[];
  /** The common ancestors at the top: both parents, for full siblings. */
  apexes: string[];
}

/**
 * How `x` and `y` are related by blood or adoption: one link per pair of
 * chains meeting only at a common ancestor — the couple at the top of full
 * siblings is one link with two apexes.
 */
const bloodLinks = (graph: Graph, x: string, y: string): BloodLink[] => {
  const ofX = ancestorsOf(graph, x);
  const ofY = ancestorsOf(graph, y);
  const byLines = new Map<string, BloodLink>();
  for (const [apex, ups] of ofX) {
    const downs = ofY.get(apex);
    if (!downs) continue;
    for (const up of ups) {
      const below = new Set(up.slice(0, -1));
      for (const down of downs) {
        // The chains meet at the apex only: met lower, the apex is not the
        // turn of this path (full siblings meet at their parents first).
        if (down.slice(0, -1).some((id) => below.has(id))) continue;
        const key = `${up.slice(0, -1).join()}|${down.slice(0, -1).join()}`;
        const found = byLines.get(key);
        if (found) found.apexes.push(apex);
        else byLines.set(key, { up, down, apexes: [apex] });
      }
    }
  }
  return [...byLines.values()];
};

const pick = (gender: Gender, male: string, female: string): Term =>
  gender === 'male' ? [male] : gender === 'female' ? [female] : [male, female];

const genderOf = (graph: Graph, id: string): Gender =>
  graph.person.get(id)!.gender;

/** Every combination of the parts' alternatives, word after word. */
const combine = (...parts: Term[]): Term =>
  parts.reduce<Term>(
    (acc, part) =>
      acc.flatMap((head) =>
        part.map((tail) => (head && tail ? `${head} ${tail}` : head || tail)),
      ),
    [''],
  );

/**
 * 1 when `q` was born first, -1 after, 0 when the record cannot tell: it
 * tells for two exact days, or two exact years of one calendar that differ.
 */
export const compareBirths = (
  p: KinBirth | null,
  q: KinBirth | null,
): number => {
  if (!p || !q || p.qualifier !== 'exact' || q.qualifier !== 'exact') return 0;
  if (typeof p.day === 'number' && typeof q.day === 'number') {
    return Math.sign(p.sortKey - q.sortKey);
  }
  if (p.calendar === q.calendar && p.year !== q.year) {
    return Math.sign(p.year - q.year);
  }
  return 0;
};

/**
 * 1 when `q` is senior to `p` — older, or of the senior line — -1 junior,
 * 0 unknown. `p` and `q` are children of `apexes`: by birth order within
 * one union, then by birth dates, then vợ cả's children before vợ lẽ's.
 */
const seniority = (
  graph: Graph,
  p: string,
  q: string,
  apexes: string[],
): number => {
  const rowOf = (id: string) =>
    graph.parents.get(id)?.find((each) => apexes.includes(each.parentId))?.row;
  const rowP = rowOf(p);
  const rowQ = rowOf(q);
  if (
    rowP &&
    rowQ &&
    rowP.unionId === rowQ.unionId &&
    rowP.birthOrder !== null &&
    rowQ.birthOrder !== null &&
    rowP.birthOrder !== rowQ.birthOrder
  ) {
    return rowQ.birthOrder < rowP.birthOrder ? 1 : -1;
  }
  const byBirth = compareBirths(
    graph.person.get(p)!.birth,
    graph.person.get(q)!.birth,
  );
  if (byBirth !== 0) return byBirth;
  if (rowP && rowQ && rowP.unionId !== rowQ.unionId) {
    const unionP = graph.union.get(rowP.unionId)!;
    const unionQ = graph.union.get(rowQ.unionId)!;
    if (
      unionP.partnerAId === unionQ.partnerAId &&
      unionP.order !== unionQ.order
    ) {
      return unionQ.order < unionP.order ? 1 : -1;
    }
  }
  return 0;
};

/** nội through a father, ngoại through a mother. */
const sideOf = (graph: Graph, via: string): Term =>
  pick(genderOf(graph, via), 'nội', 'ngoại');

/** "họ" for kin not of one's own household: two or more generations off the shared line. */
const hoFor = (removed: number): Term => (removed >= 2 ? ['họ'] : ['']);

/** An ancestor three generations up or more, on any line: cụ, kỵ, tổ đời thứ N. */
const greatElderWord = (depth: number): string =>
  depth === 3 ? 'cụ' : depth === 4 ? 'kỵ' : `tổ đời thứ ${depth}`;

const DESCENDANT_WORDS = ['con', 'cháu', 'chắt', 'chút', 'chít'];

/** A descendant `depth` generations down, on any line: con, cháu… cháu đời thứ N. */
const descendantWord = (depth: number): string =>
  DESCENDANT_WORDS[depth - 1] ?? `cháu đời thứ ${depth}`;

/** What a descendant `depth` generations down calls its ancestor. */
const ancestorTerm = (
  graph: Graph,
  ancestor: string,
  depth: number,
  viaParent: string,
): Term => {
  if (depth === 1) return pick(genderOf(graph, ancestor), 'bố', 'mẹ');
  if (depth === 2) {
    return combine(
      pick(genderOf(graph, ancestor), 'ông', 'bà'),
      sideOf(graph, viaParent),
    );
  }
  if (depth === 3) return combine(['cụ'], sideOf(graph, viaParent));
  return [greatElderWord(depth)];
};

/** What an ancestor calls a descendant `depth` generations down. */
const descendantTerm = (
  graph: Graph,
  depth: number,
  viaChild: string,
): Term => {
  if (depth === 2) return combine(['cháu'], sideOf(graph, viaChild));
  return [descendantWord(depth)];
};

/**
 * What `x` calls `y`, of an older generation on another line: bác for the
 * senior line; for the junior, chú or cô when the peer of `y` among `x`'s
 * ancestors is a man, cậu or dì when a woman. Unknown seniority, or an
 * unknown gender, gives the combined form.
 */
const elderTerm = (graph: Graph, link: BloodLink): Term => {
  const dB = link.down.length - 1;
  const gap = link.up.length - 1 - dB;
  const elderGender = genderOf(graph, link.down[0]!);
  const peerGender = genderOf(graph, link.up[gap]!);
  const senior = seniority(
    graph,
    link.up.at(-2)!,
    link.down.at(-2)!,
    link.apexes,
  );
  const paternal = pick(elderGender, 'chú', 'cô');
  const maternal = pick(elderGender, 'cậu', 'dì');
  const junior =
    peerGender === 'male'
      ? paternal
      : peerGender === 'female'
        ? maternal
        : [...paternal, ...maternal];
  const vai = senior > 0 ? ['bác'] : senior < 0 ? junior : ['bác', ...junior];
  if (gap === 1) return combine(vai, hoFor(dB));
  if (gap === 2) return combine(pick(elderGender, 'ông', 'bà'), vai, hoFor(dB));
  return [greatElderWord(gap)];
};

/** What an elder on another line calls one `gap` generations below it. */
const youngerTerm = (gap: number, dB: number): Term =>
  combine([descendantWord(Math.max(gap, 2))], hoFor(dB));

interface Terms {
  term: Term | null;
  reciprocal: Term | null;
}

const NO_TERMS: Terms = { term: null, reciprocal: null };

/** What the first person of `link.up` and of `link.down` call each other. */
const bloodTerms = (graph: Graph, link: BloodLink): Terms => {
  const dA = link.up.length - 1;
  const dB = link.down.length - 1;
  const x = link.up[0]!;
  const y = link.down[0]!;
  if (dB === 0) {
    return {
      term: ancestorTerm(graph, y, dA, link.up[1]!),
      reciprocal: descendantTerm(graph, dA, link.up.at(-2)!),
    };
  }
  if (dA === 0) {
    return {
      term: descendantTerm(graph, dB, link.down.at(-2)!),
      reciprocal: ancestorTerm(graph, x, dB, link.down[1]!),
    };
  }
  if (dA > MAX_COLLATERAL_DEPTH || dB > MAX_COLLATERAL_DEPTH) return NO_TERMS;
  if (dA === dB) {
    const senior = seniority(
      graph,
      link.up.at(-2)!,
      link.down.at(-2)!,
      link.apexes,
    );
    const ho = hoFor(dA);
    const termFor = (other: string, sign: number) => {
      const older = pick(genderOf(graph, other), 'anh', 'chị');
      return combine(
        sign > 0 ? older : sign < 0 ? ['em'] : [...older, 'em'],
        ho,
      );
    };
    return { term: termFor(y, senior), reciprocal: termFor(x, -senior) };
  }
  if (dA > dB) {
    return {
      term: elderTerm(graph, link),
      reciprocal: youngerTerm(dA - dB, dB),
    };
  }
  const swapped = bloodTerms(graph, {
    up: link.down,
    down: link.up,
    apexes: link.apexes,
  });
  return { term: swapped.reciprocal, reciprocal: swapped.term };
};

/** Each word of an elder's term, as said of that elder's spouse. */
const SPOUSE_WORD: Record<string, string | { male: string; female: string }> = {
  ông: { male: 'ông', female: 'bà' },
  bà: { male: 'ông', female: 'bà' },
  bác: 'bác',
  chú: 'thím',
  cô: 'chú',
  cậu: 'mợ',
  dì: 'chú',
};

/**
 * What one calls the spouse of someone one calls `alt` (*theo chồng, theo
 * vợ*): chú → thím, cô → chú, cậu → mợ, dì → chú; anh → chị dâu, chị →
 * anh rể, em → em dâu / em rể; con, cháu… → con dâu, cháu rể…
 */
const spouseForm = (alt: string, spouse: Gender): Term => {
  if (alt.includes('đời')) return [alt];
  const words = alt.split(' ');
  const head = words[0]!;
  const tail = words
    .slice(1)
    .filter((word) => word !== 'nội' && word !== 'ngoại')
    .join(' ');
  if (head === 'anh') return combine(['chị dâu'], [tail]);
  if (head === 'chị') return combine(['anh rể'], [tail]);
  if (head === 'em') return combine(pick(spouse, 'em rể', 'em dâu'), [tail]);
  if (DESCENDANT_WORDS.includes(head)) {
    return combine([head], pick(spouse, 'rể', 'dâu'), [tail]);
  }
  return combine(
    ...words.map((word): Term => {
      const mapped = SPOUSE_WORD[word];
      if (mapped === undefined) return [word];
      return typeof mapped === 'string'
        ? [mapped]
        : pick(spouse, mapped.male, mapped.female);
    }),
  );
};

/**
 * What `x` and `y` call each other when `y` is a blood relative of `x`'s
 * spouse — `link` runs from the spouse to `y`. `x` calls `y` what the
 * spouse does, but bố/mẹ chồng|vợ for the spouse's parents and anh/chị/em
 * chồng|vợ for the spouse's siblings; `y` calls `x` as the spouse of whom
 * it calls the spouse. The spouse's own child: con riêng, bố dượng / mẹ kế.
 */
const inLawTerms = (graph: Graph, x: string, link: BloodLink): Terms => {
  const s = link.up[0]!;
  const y = link.down[0]!;
  const dS = link.up.length - 1;
  const dY = link.down.length - 1;
  const role = pick(genderOf(graph, s), 'chồng', 'vợ');
  const xGender = genderOf(graph, x);
  if (dS === 0) {
    // A step relation: its direct terms only.
    if (dY !== 1) return NO_TERMS;
    return {
      term: ['con riêng'],
      reciprocal: pick(xGender, 'bố dượng', 'mẹ kế'),
    };
  }
  if (dY === 0 && dS === 1) {
    return {
      term: combine(pick(genderOf(graph, y), 'bố', 'mẹ'), role),
      reciprocal: pick(xGender, 'con rể', 'con dâu'),
    };
  }
  if (dS === 1 && dY === 1) {
    const senior = seniority(graph, s, y, link.apexes);
    const olderY = pick(genderOf(graph, y), 'anh', 'chị');
    const older = pick(xGender, 'anh rể', 'chị dâu');
    const younger = pick(xGender, 'em rể', 'em dâu');
    return {
      term: combine(
        senior > 0 ? olderY : senior < 0 ? ['em'] : [...olderY, 'em'],
        role,
      ),
      reciprocal:
        senior < 0 ? older : senior > 0 ? younger : [...older, ...younger],
    };
  }
  const base = bloodTerms(graph, link);
  return {
    term: base.term,
    reciprocal:
      base.reciprocal &&
      base.reciprocal.flatMap((alt) => spouseForm(alt, xGender)),
  };
};

interface Candidate {
  path: KinStep[];
  terms: Terms;
  /** Blood or adoption ranks before marriage, whatever the steps. */
  byBlood: boolean;
  /** How far up the common ancestor is: nearer first. */
  height: number;
  note?: string;
}

const stepsOf = (graph: Graph, ids: string[]): KinStep[] =>
  ids.map((id, index): KinStep => {
    if (index === 0) return { personId: id, relation: 'self' };
    const previous = ids[index - 1]!;
    const asParent = graph.parents
      .get(previous)
      ?.find((each) => each.parentId === id);
    const asChild = graph.parents
      .get(id)
      ?.find((each) => each.parentId === previous);
    const line = asParent ?? asChild;
    if (!line) return { personId: id, relation: 'spouse' };
    const relation = asParent ? 'parent' : 'child';
    return line.row.relation === 'adopted'
      ? { personId: id, relation, adopted: true }
      : { personId: id, relation };
  });

const bloodIds = (link: BloodLink): string[] => [
  ...link.up,
  ...link.down.slice(0, -1).reverse(),
];

const heightOf = (link: BloodLink): number =>
  Math.max(link.up.length, link.down.length) - 1;

/**
 * "cùng cha khác mẹ" for relatives through two children of one parent by
 * different unions: the half-siblings at the top of the two lines.
 */
const halfNote = (graph: Graph, link: BloodLink): string | undefined => {
  if (link.up.length < 2 || link.down.length < 2) return undefined;
  const unionOf = (id: string) =>
    graph.parents.get(id)?.find((each) => link.apexes.includes(each.parentId))
      ?.row.unionId;
  if (unionOf(link.up.at(-2)!) === unionOf(link.down.at(-2)!)) {
    return undefined;
  }
  const apex = genderOf(graph, link.apexes[0]!);
  if (apex === 'male') return 'cùng cha khác mẹ';
  return apex === 'female' ? 'cùng mẹ khác cha' : 'chung một bên cha mẹ';
};

/**
 * "bên nội" or "bên ngoại" for cousins (anh/chị/em họ), whose term does not
 * say on which side they are: through the first person's father or mother.
 */
const sideNote = (graph: Graph, link: BloodLink): string | undefined => {
  const removed = link.up.length - 1;
  if (removed < 2 || removed !== link.down.length - 1) return undefined;
  const parent = genderOf(graph, link.up[1]!);
  if (parent === 'male') return 'bên nội';
  return parent === 'female' ? 'bên ngoại' : undefined;
};

const notesOf = (graph: Graph, link: BloodLink): string | undefined =>
  [sideNote(graph, link), halfNote(graph, link)]
    .filter((note) => note !== undefined)
    .join(', ') || undefined;

const isLineParent = (graph: Graph, child: string, parent: string) =>
  graph.parents.get(child)?.some((each) => each.parentId === parent) ?? false;

/**
 * A path through a marriage that only restates blood: one passing a person
 * twice, or a "step" child who is the person's own — the couple's child.
 */
const restatesBlood = (graph: Graph, x: string, link: BloodLink): boolean => {
  const ids = [x, ...bloodIds(link)];
  if (new Set(ids).size !== ids.length) return true;
  const ownChild = link.down.at(-2);
  return (
    link.up.length === 1 &&
    ownChild !== undefined &&
    isLineParent(graph, ownChild, x)
  );
};

/** Every way `b` is kin to `a`: by blood, through one marriage, as thông gia. */
const candidatesOf = (graph: Graph, a: string, b: string): Candidate[] => {
  const found = bloodLinks(graph, a, b).map((link): Candidate => ({
    path: stepsOf(graph, bloodIds(link)),
    terms: bloodTerms(graph, link),
    byBlood: true,
    height: heightOf(link),
    note: notesOf(graph, link),
  }));

  for (const s of graph.spouses.get(a) ?? []) {
    if (s === b) {
      found.push({
        path: stepsOf(graph, [a, b]),
        terms: {
          term: pick(genderOf(graph, b), 'chồng', 'vợ'),
          reciprocal: pick(genderOf(graph, a), 'chồng', 'vợ'),
        },
        byBlood: false,
        height: 0,
      });
      continue;
    }
    for (const link of bloodLinks(graph, s, b)) {
      if (restatesBlood(graph, a, link)) continue;
      found.push({
        path: stepsOf(graph, [a, ...bloodIds(link)]),
        terms: inLawTerms(graph, a, link),
        byBlood: false,
        height: heightOf(link),
      });
    }
  }
  for (const t of graph.spouses.get(b) ?? []) {
    if (t === a) continue;
    for (const link of bloodLinks(graph, t, a)) {
      if (restatesBlood(graph, b, link)) continue;
      const terms = inLawTerms(graph, b, link);
      found.push({
        path: stepsOf(graph, [b, ...bloodIds(link)].reverse()),
        terms: { term: terms.reciprocal, reciprocal: terms.term },
        byBlood: false,
        height: heightOf(link),
      });
    }
  }

  // Thông gia: a child of one married a child of the other.
  for (const [child] of graph.parents) {
    if (!isLineParent(graph, child, a)) continue;
    for (const spouse of graph.spouses.get(child) ?? []) {
      if (!isLineParent(graph, spouse, b)) continue;
      found.push({
        path: stepsOf(graph, [a, child, spouse, b]),
        terms: { term: ['thông gia'], reciprocal: ['thông gia'] },
        byBlood: false,
        height: 1,
      });
    }
  }
  return found;
};

/**
 * The fewest steps from `a` to `b` over every parent, child and marriage
 * link, for two people related past the convention's reach: no term, the
 * path alone. Breadth first, so linear in the tree.
 */
const anyPath = (graph: Graph, a: string, b: string): Candidate | undefined => {
  const cameFrom = new Map<string, string | null>([[a, null]]);
  const queue = [a];
  for (let next = 0; next < queue.length && !cameFrom.has(b); next++) {
    const id = queue[next]!;
    const neighbours = [
      ...(graph.parents.get(id) ?? []).map((each) => each.parentId),
      ...(graph.children.get(id) ?? []),
      ...(graph.spouses.get(id) ?? []),
    ];
    for (const other of neighbours) {
      if (cameFrom.has(other)) continue;
      cameFrom.set(other, id);
      queue.push(other);
    }
  }
  if (!cameFrom.has(b)) return undefined;
  const ids = [b];
  for (let at = cameFrom.get(b); at; at = cameFrom.get(at)) ids.unshift(at);
  return {
    path: stepsOf(graph, ids),
    terms: NO_TERMS,
    byBlood: false,
    height: 0,
  };
};

const STEP_WORDS: Record<KinStepRelation, [string, string, string]> = {
  self: ['', '', ''],
  parent: ['bố', 'mẹ', 'bố/mẹ'],
  child: ['con trai', 'con gái', 'con'],
  spouse: ['chồng', 'vợ', 'vợ/chồng'],
};

const describe = (graph: Graph, path: KinStep[], note?: string): string => {
  const words = path.slice(1).map((step) => {
    const [male, female, either] = STEP_WORDS[step.relation];
    const gender = genderOf(graph, step.personId);
    const word =
      gender === 'male' ? male : gender === 'female' ? female : either;
    return step.adopted ? `${word} nuôi` : word;
  });
  const text = words.reverse().join(' của ');
  return note ? `${text} (${note})` : text;
};

const toPath = (graph: Graph, candidate: Candidate): KinPath => {
  const { term, reciprocal } = candidate.terms;
  return {
    term: term ? term.join('/') : null,
    reciprocalTerm: reciprocal ? reciprocal.join('/') : null,
    ambiguous: (term?.length ?? 0) > 1 || (reciprocal?.length ?? 0) > 1,
    generationDelta: candidate.path.reduce(
      (sum, step) =>
        sum +
        (step.relation === 'parent' ? 1 : step.relation === 'child' ? -1 : 0),
      0,
    ),
    path: candidate.path,
    description: describe(graph, candidate.path, candidate.note),
  };
};

/**
 * How `b` is kin to `a`, best path first: by blood or adoption before by
 * marriage, then the fewest steps, then the nearest common ancestor. Past
 * one marriage, the shortest path with null terms; `UNRELATED` when nothing
 * in the tree connects them (or `a` is `b`, or either is not in it).
 */
export const kinshipBetween = (
  tree: KinTree,
  a: string,
  b: string,
): Kinship => {
  const graph = buildGraph(tree);
  if (a === b || !graph.person.has(a) || !graph.person.has(b)) {
    return UNRELATED;
  }
  const candidates = candidatesOf(graph, a, b).sort(
    (p, q) =>
      Number(q.byBlood) - Number(p.byBlood) ||
      p.path.length - q.path.length ||
      p.height - q.height,
  );
  const [best, ...rest] =
    candidates.length > 0 ? candidates : [anyPath(graph, a, b) ?? []].flat();
  if (!best) return UNRELATED;
  return {
    ...toPath(graph, best),
    otherPaths: rest
      .slice(0, MAX_OTHER_PATHS)
      .map((each) => toPath(graph, each)),
  };
};
