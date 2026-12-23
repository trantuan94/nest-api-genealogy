# A date is kept as it was recorded; giỗ follow the lunar day

An event's date is stored the way the family recorded it — its calendar (solar or lunar, with a leap month), as precise as known (a year, a month, a day), and how sure (exact, about, before, after, between two years) — and never converted to a single solar timestamp. The server derives a `sort_key`, the Julian day of the earliest day the date can mean, only to order events across calendars and precisions. Lunar conversions are Vietnam's (UTC+7) through `lunar-date-ts`, trusted for lunar years 1000–2199.

A giỗ is kept on the lunar day of the death: a solar death known to the day is converted once to its lunar day; a death in a leap month is remembered in the regular month of that number, and on the 29th in a year whose month has no 30th. A death not known exactly to the day has no giỗ listed: the family knows when they keep it, the server does not.

Recording a death marks the person no longer living, but deleting that death does not bring them back: the person may well have died on a date nobody recorded. An editor changes `isLiving` back by hand, and only once no death is recorded.

## Considered options

- **Store a solar timestamp** (and convert lunar dates on the way in): one column to sort and compare, but "about 1890", "the 3rd month of Canh Tý" and a leap month have no timestamp, and every conversion would claim a precision the record never had.
- **Infer a giỗ from a partial date** (the 1st of a month known alone): a list of wrong days is worse than none, since families act on it.

## Consequences

- Comparing two dates is only ever sure when both are exact days; the server refuses a death before the birth in that case alone, and lets anything vaguer stand.
- A living person's birth is shown to members by its year: day and month are the Whereabouts kind of detail, and `sort_key` stays out of every response, since it would tell the day.
- Dates outside 1000–2199 lunar cannot be recorded in the lunar calendar until the conversion is trusted for them.
