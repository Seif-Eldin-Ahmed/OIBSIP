const TIME_ZONE = "Africa/Cairo";
const SCHEDULE_TRIGGERS = new Set(["0 6 * * *", "0 7 * * *"]);

function getCairoTimeParts(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  return Object.fromEntries(
    parts
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, Number(value)]),
  );
}

function shouldRunLowStock(date, scheduleTrigger) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;

  const { year, month, day, hour, minute } = getCairoTimeParts(date);
  if (hour !== 9) return false;

  // Manual runs remain time-gated; scheduled runs must match the UTC trigger
  // that corresponds to Cairo's current standard/daylight offset.
  if (scheduleTrigger === "manual") return true;
  if (!SCHEDULE_TRIGGERS.has(scheduleTrigger)) return false;

  const cairoWallTimeAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const currentUtcMinute = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
  );
  const offsetMinutes = (cairoWallTimeAsUtc - currentUtcMinute) / 60_000;
  const expectedUtcHour = (9 * 60 - offsetMinutes + 24 * 60) % (24 * 60) / 60;
  const expectedTrigger = `0 ${expectedUtcHour} * * *`;

  return scheduleTrigger === expectedTrigger;
}

module.exports = { shouldRunLowStock };
