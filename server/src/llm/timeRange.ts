/**
 * Lightweight heuristic natural-language time-range extraction for the
 * ask-the-dashboard chat feature. Not a full NLP date parser -- covers the
 * common phrasings an engineer would actually type ("yesterday", "at 3pm",
 * "last hour", "last 30 minutes", "today").
 */
export function inferTimeRange(question: string, now: number = Date.now()): { from: number; to: number } {
  const q = question.toLowerCase();
  const nowDate = new Date(now);

  // "last N minutes/hours"
  const lastN = q.match(/last\s+(\d+)\s*(minute|min|hour|hr|day)s?/);
  if (lastN) {
    const amount = parseInt(lastN[1], 10);
    const unit = lastN[2];
    const ms = unitToMs(unit) * amount;
    return { from: now - ms, to: now };
  }

  if (/last hour/.test(q)) return { from: now - 60 * 60_000, to: now };
  if (/last (few|couple of) hours/.test(q)) return { from: now - 3 * 60 * 60_000, to: now };

  let dayOffset = 0;
  if (q.includes('yesterday')) dayOffset = -1;

  // "at 3pm" / "at 3:30pm" / "at 15:00"
  const timeMatch = q.match(/(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (timeMatch && (q.includes('at ') || timeMatch[3])) {
    let hour = parseInt(timeMatch[1], 10);
    const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridiem = timeMatch[3];
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;

    const target = new Date(nowDate);
    target.setDate(target.getDate() + dayOffset);
    target.setHours(hour, minute, 0, 0);

    // +/- 30 min window around the referenced time.
    return { from: target.getTime() - 30 * 60_000, to: target.getTime() + 30 * 60_000 };
  }

  if (dayOffset !== 0) {
    const dayStart = new Date(nowDate);
    dayStart.setDate(dayStart.getDate() + dayOffset);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    return { from: dayStart.getTime(), to: dayEnd.getTime() };
  }

  if (q.includes('today')) {
    const dayStart = new Date(nowDate);
    dayStart.setHours(0, 0, 0, 0);
    return { from: dayStart.getTime(), to: now };
  }

  // Default: last 2 hours.
  return { from: now - 2 * 60 * 60_000, to: now };
}

function unitToMs(unit: string): number {
  if (unit.startsWith('min')) return 60_000;
  if (unit.startsWith('hour') || unit === 'hr') return 60 * 60_000;
  if (unit.startsWith('day')) return 24 * 60 * 60_000;
  return 60_000;
}
