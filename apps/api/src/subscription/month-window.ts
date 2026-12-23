export interface MonthWindow {
  /** First instant of the calendar month, as a UTC date. */
  start: Date;
  /** First instant of the next calendar month: the allowance renews here. */
  end: Date;
  /** The timezone actually used ("UTC" when the given one is not valid). */
  timeZone: string;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** The UTC instant at which the clocks in `timeZone` read midnight on the
 * first of the given month. `month` may be 13 (January of the next year). */
function firstOfMonth(year: number, month: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, 1);
  let instant = wanted;
  // The offset is looked up at the guess, so a second pass is needed when a
  // clock change falls between the guess and the answer.
  for (let pass = 0; pass < 2; pass++) {
    const p = localParts(new Date(instant), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    instant += wanted - shown;
  }
  return new Date(instant);
}

function usableTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** The calendar month containing `now`, as the laboratory's own clock sees it. */
export function monthWindow(now: Date, timeZone: string): MonthWindow {
  const zone = usableTimeZone(timeZone);
  const { year, month } = localParts(now, zone);
  return { start: firstOfMonth(year, month, zone), end: firstOfMonth(year, month + 1, zone), timeZone: zone };
}
