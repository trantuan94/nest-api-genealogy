import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createClient } from '@redis/client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { isoOf, todayInVietnam } from '../src/events/event-date.js';

/**
 * Events and their dates on a real PostgreSQL: one birth and one death a
 * person, a death marking the person dead, the chronology check, a living
 * person's birthday kept from members, and the giỗ due in a window.
 */
describe('Events (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let editor: Record<string, string>;
  let member: Record<string, string>;

  beforeAll(async () => {
    const migrator = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(migrator, { migrationsFolder: './drizzle' });
    } finally {
      await migrator.$client.end();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    tokens = app.get(TokenService);
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate app.reminder_deliveries, app.revisions, app.branches, app.events, app.union_children, app.unions, app.person_names, app.people, app.users, app.refresh_tokens`,
    );
    const redis = await createClient({ url: process.env.REDIS_URL }).connect();
    try {
      const keys = await redis.keys(
        `${process.env.CACHE_NAMESPACE}:throttle:*`,
      );
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.destroy();
    }
    editor = await as('editor');
    member = await as('member');
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const as = async (role: 'member' | 'editor' | 'admin') => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`${role}-${crypto.randomUUID()}@example.com`}, 'x', ${role}, ${role}, 'active')
          returning id`,
    );
    const { accessToken } = await tokens.issue(rows[0]!.id, {
      method: 'password',
    });
    return { Authorization: `Bearer ${accessToken}` };
  };

  const newPerson = async (given: string, extra: object = {}) =>
    (
      await http()
        .post('/people')
        .set(editor)
        .send({
          surname: 'Nguyễn',
          address: `${given} street`,
          names: [{ kind: 'birth', value: given, isPrimary: true }],
          ...extra,
        })
        .expect(201)
    ).body as { id: string };

  const record = (personId: string, body: object, status = 201) =>
    http()
      .post(`/people/${personId}/events`)
      .set(editor)
      .send(body)
      .expect(status);

  const isLiving = async (id: string) =>
    (await http().get(`/people/${id}`).set(editor).expect(200)).body
      .isLiving as boolean;

  it('records a life, oldest first across calendars, and a death marks the person dead', async () => {
    const { id } = await newPerson('An');
    await record(id, {
      kind: 'burial',
      date: { calendar: 'solar', year: 1990, qualifier: 'about' },
      place: 'Quê nhà',
    });
    await record(id, {
      kind: 'birth',
      date: { calendar: 'solar', year: 1920, month: 2, day: 3 },
    });
    const death = await http()
      .post(`/people/${id}/events`)
      .set(editor)
      .send({
        kind: 'death',
        date: { calendar: 'lunar', year: 1989, month: 3, day: 10 },
      })
      .expect(201);
    expect(death.body).toMatchObject({
      kind: 'death',
      personId: id,
      unionId: null,
      date: {
        calendar: 'lunar',
        year: 1989,
        month: 3,
        day: 10,
        isLeapMonth: false,
        qualifier: 'exact',
        yearTo: null,
      },
    });
    expect(death.body).not.toHaveProperty('sortKey');

    const list = await http()
      .get(`/people/${id}/events`)
      .set(member)
      .expect(200);
    expect(list.body.map((event: { kind: string }) => event.kind)).toEqual([
      'birth',
      'death',
      'burial',
    ]);
    expect(await isLiving(id)).toBe(false);

    // The person's revision rides on the death's request.
    const { rows } = await db.execute<{ entity_type: string }>(
      sql`select entity_type from app.revisions where request_id = ${death.headers['x-request-id']} order by id`,
    );
    expect(rows.map((row) => row.entity_type)).toEqual(['event', 'person']);
  });

  it('refuses a second birth or death, and a kind its owner cannot have', async () => {
    const { id } = await newPerson('An');
    const other = await newPerson('Bình');
    const date = { calendar: 'solar', year: 1950 };
    await record(id, { kind: 'birth', date });
    await record(id, { kind: 'birth', date }, 409);
    await record(id, {
      kind: 'death',
      date: { calendar: 'solar', year: 2000 },
    });
    await record(
      id,
      { kind: 'death', date: { calendar: 'solar', year: 2001 } },
      409,
    );
    await record(id, {
      kind: 'burial',
      date: { calendar: 'solar', year: 2001 },
    });
    await record(id, {
      kind: 'burial',
      date: { calendar: 'solar', year: 2002 },
    });
    await record(id, { kind: 'marriage', date }, 400);

    const union = await http()
      .post('/unions')
      .set(editor)
      .send({ partnerAId: id, partnerBId: other.id })
      .expect(201);
    const onUnion = (body: object, status: number) =>
      http()
        .post(`/unions/${union.body.id}/events`)
        .set(editor)
        .send(body)
        .expect(status);
    await onUnion({ kind: 'birth', date }, 400);
    await onUnion({ kind: 'marriage', date }, 201);
    await onUnion({ kind: 'marriage', date }, 409);
    await onUnion(
      { kind: 'divorce', date: { calendar: 'solar', year: 1960 } },
      201,
    );
    const events = await http()
      .get(`/unions/${union.body.id}/events`)
      .set(member)
      .expect(200);
    expect(events.body.map((event: { kind: string }) => event.kind)).toEqual([
      'marriage',
      'divorce',
    ]);

    // A union with events is not deleted from under them.
    await http().delete(`/unions/${union.body.id}`).set(editor).expect(409);
  });

  it('refuses a day that does not exist, and a death before the birth', async () => {
    const { id } = await newPerson('An');
    await record(
      id,
      {
        kind: 'birth',
        date: { calendar: 'lunar', year: 2025, month: 2, day: 30 },
      },
      400,
    );
    await record(
      id,
      {
        kind: 'birth',
        date: { calendar: 'solar', year: 2023, month: 2, day: 29 },
      },
      400,
    );
    const birth = await record(id, {
      kind: 'birth',
      date: { calendar: 'solar', year: 1950, month: 6, day: 1 },
    });
    await record(
      id,
      {
        kind: 'death',
        date: { calendar: 'solar', year: 1950, month: 5, day: 31 },
      },
      400,
    );
    // Less than an exact day on either side is not contradicted.
    const death = await record(id, {
      kind: 'death',
      date: { calendar: 'solar', year: 1950, month: 5 },
    });
    await http()
      .patch(`/events/${death.body.id}`)
      .set(editor)
      .send({ date: { calendar: 'solar', year: 1950, month: 5, day: 30 } })
      .expect(400);
    await http()
      .patch(`/events/${birth.body.id}`)
      .set(editor)
      .send({ date: { calendar: 'solar', year: 1950, month: 4, day: 1 } })
      .expect(200);
    await http()
      .patch(`/events/${death.body.id}`)
      .set(editor)
      .send({ date: { calendar: 'solar', year: 1950, month: 5, day: 30 } })
      .expect(200);
  });

  it('keeps a person dead once a death was recorded, even after it is deleted', async () => {
    const { id } = await newPerson('An');
    const death = await record(id, {
      kind: 'death',
      date: { calendar: 'solar', year: 2000 },
    });
    await http()
      .patch(`/people/${id}`)
      .set(editor)
      .send({ isLiving: true })
      .expect(409);

    await http().delete(`/events/${death.body.id}`).set(editor).expect(204);
    expect(await isLiving(id)).toBe(false);
    await http()
      .patch(`/people/${id}`)
      .set(editor)
      .send({ isLiving: true })
      .expect(200);
    expect(await isLiving(id)).toBe(true);
  });

  it("shows a member a living person's birth by its year alone", async () => {
    const living = await newPerson('An');
    const dead = await newPerson('Bình', { isLiving: false });
    const date = {
      calendar: 'lunar',
      year: 2020,
      month: 4,
      day: 15,
      isLeapMonth: true,
    };
    const birth = await record(living.id, { kind: 'birth', date });
    await record(dead.id, { kind: 'birth', date });
    await http()
      .patch(`/events/${birth.body.id}`)
      .set(editor)
      .send({ place: 'Hà Nội' })
      .expect(200);

    const yearOnly = {
      calendar: 'lunar',
      year: 2020,
      qualifier: 'exact',
      yearTo: null,
    };
    const listed = await http()
      .get(`/people/${living.id}/events`)
      .set(member)
      .expect(200);
    expect(listed.body[0].date).toEqual(yearOnly);
    const one = await http()
      .get(`/events/${birth.body.id}`)
      .set(member)
      .expect(200);
    expect(one.body.date).toEqual(yearOnly);
    expect(one.body.place).toBe('Hà Nội');
    const history = await http()
      .get(`/events/${birth.body.id}/history`)
      .set(member)
      .expect(200);
    expect(history.body.total).toBe(2);
    for (const revision of history.body.data) {
      if (revision.before) expect(revision.before.date).toEqual(yearOnly);
      expect(revision.after.date).toEqual(yearOnly);
    }

    // An editor sees it all; so does a member once the person has died.
    const full = await http()
      .get(`/events/${birth.body.id}`)
      .set(editor)
      .expect(200);
    expect(full.body.date).toMatchObject({
      month: 4,
      day: 15,
      isLeapMonth: true,
    });
    const ofDead = await http()
      .get(`/people/${dead.id}/events`)
      .set(member)
      .expect(200);
    expect(ofDead.body[0].date).toMatchObject({ month: 4, day: 15 });
  });

  it('lets a member read but not write, and hides the events of a deleted person', async () => {
    const { id } = await newPerson('An');
    const birth = await record(id, {
      kind: 'birth',
      date: { calendar: 'solar', year: 1950 },
    });
    await http()
      .post(`/people/${id}/events`)
      .set(member)
      .send({ kind: 'burial', date: { calendar: 'solar', year: 2000 } })
      .expect(403);
    await http()
      .patch(`/events/${birth.body.id}`)
      .set(member)
      .send({ place: 'x' })
      .expect(403);
    await http().delete(`/events/${birth.body.id}`).set(member).expect(403);

    await http()
      .delete(`/people/${id}`)
      .set(await as('admin'))
      .expect(204);
    await http().get(`/people/${id}/events`).set(editor).expect(404);
    await http().get(`/events/${birth.body.id}`).set(editor).expect(404);
    await http()
      .get(`/events/${birth.body.id}/history`)
      .set(editor)
      .expect(404);
    await http()
      .get(`/events/${birth.body.id}/history`)
      .set(await as('admin'))
      .expect(200);
    await http()
      .patch(`/events/${birth.body.id}`)
      .set(editor)
      .send({ place: 'x' })
      .expect(404);
    await record(
      id,
      { kind: 'burial', date: { calendar: 'solar', year: 2000 } },
      404,
    );
  });

  it('records an unchanged patch as nothing, and keeps the history of a deleted event', async () => {
    const { id } = await newPerson('An');
    const burial = await record(id, {
      kind: 'burial',
      date: { calendar: 'solar', year: 2000 },
      place: 'Đồng',
    });
    await http()
      .patch(`/events/${burial.body.id}`)
      .set(editor)
      .send({ place: 'Đồng' })
      .expect(200);
    await http().delete(`/events/${burial.body.id}`).set(editor).expect(204);
    await http().get(`/events/${burial.body.id}`).set(editor).expect(404);
    const history = await http()
      .get(`/events/${burial.body.id}/history`)
      .set(member)
      .expect(200);
    expect(
      history.body.data.map((revision: { action: string }) => revision.action),
    ).toEqual(['delete', 'create']);
  });

  it('takes turns on one person: two births at once, one wins', async () => {
    const { id } = await newPerson('An');
    const statuses = await Promise.all(
      [1950, 1951].map(
        async (year) =>
          (
            await http()
              .post(`/people/${id}/events`)
              .set(editor)
              .send({ kind: 'birth', date: { calendar: 'solar', year } })
          ).status,
      ),
    );
    expect(statuses.sort((a, b) => a - b)).toEqual([201, 409]);
  });

  it('takes turns on one person: a birth and an earlier death at once, one wins', async () => {
    // Each passes the chronology check alone; under the person's lock the
    // second sees the first. Several people, so a missing lock shows.
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, async (_, index) => {
        const { id } = await newPerson(`Người ${index}`);
        return (
          await Promise.all(
            [
              {
                kind: 'birth',
                date: { calendar: 'solar', year: 1950, month: 6, day: 1 },
              },
              {
                kind: 'death',
                date: { calendar: 'solar', year: 1950, month: 5, day: 1 },
              },
            ].map(
              async (body) =>
                (
                  await http()
                    .post(`/people/${id}/events`)
                    .set(editor)
                    .send(body)
                ).status,
            ),
          )
        ).sort((a, b) => a - b);
      }),
    );
    expect(outcomes).toEqual(Array.from({ length: 5 }, () => [201, 400]));
  });

  describe('GET /anniversaries', () => {
    const died = async (given: string, date: object, extra: object = {}) => {
      const person = await newPerson(given, extra);
      await record(person.id, { kind: 'death', date });
      return person;
    };

    it('lists the giỗ in a window, by day, from deaths known to the day', async () => {
      const lunarDeath = await died('An', {
        calendar: 'lunar',
        year: 2000,
        month: 3,
        day: 10,
      });
      // 23/12/2025 solar is 4/11 lunar 2025: its giỗ in 2026 falls on 12 Dec.
      const solarDeath = await died('Bình', {
        calendar: 'solar',
        year: 2025,
        month: 12,
        day: 23,
      });
      await died('Chi', { calendar: 'lunar', year: 2000, month: 3 });
      await died('Dũng', {
        calendar: 'lunar',
        year: 2000,
        month: 3,
        day: 10,
        qualifier: 'about',
      });
      const deleted = await died('Em', {
        calendar: 'lunar',
        year: 2001,
        month: 3,
        day: 10,
      });
      await http()
        .delete(`/people/${deleted.id}`)
        .set(await as('admin'))
        .expect(204);

      const { body } = await http()
        .get('/anniversaries?from=2026-04-01&to=2026-12-31')
        .set(member)
        .expect(200);
      expect(body.from).toBe('2026-04-01');
      expect(body.to).toBe('2026-12-31');
      expect(
        body.data.map((row: { person: { id: string } }) => row.person.id),
      ).toEqual([lunarDeath.id, solarDeath.id]);
      expect(body.data[0]).toMatchObject({
        date: '2026-04-26',
        lunar: { year: 2026, month: 3, day: 10 },
        yearsSince: 26,
        deathYearCanChi: 'Canh Thìn',
        death: { calendar: 'lunar', year: 2000, month: 3, day: 10 },
      });
      expect(body.data[1]).toMatchObject({
        date: '2026-12-12',
        lunar: { year: 2026, month: 11, day: 4 },
        yearsSince: 1,
        deathYearCanChi: 'Ất Tị',
      });
      // A member reading about the dead sees what a member may.
      expect(body.data[0].person).toHaveProperty('address');
    });

    it('defaults to today and the 29 days after, and bounds the window', async () => {
      const { body } = await http()
        .get('/anniversaries')
        .set(member)
        .expect(200);
      expect(body.from).toBe(isoOf(todayInVietnam(new Date())));
      expect(body.data).toEqual([]);

      await http()
        .get('/anniversaries?from=2026-01-01&to=2027-01-01')
        .set(member)
        .expect(200);
      await http()
        .get('/anniversaries?from=2026-01-01&to=2027-01-02')
        .set(member)
        .expect(400);
      await http()
        .get('/anniversaries?from=2026-02-01&to=2026-01-31')
        .set(member)
        .expect(400);
      await http()
        .get('/anniversaries?from=2026-02-30')
        .set(member)
        .expect(400);
    });
  });
});
