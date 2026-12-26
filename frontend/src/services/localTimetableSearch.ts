import { CachedTimetableSource } from './timetableCache';
import { TimetableConflict, TimetableData, TimetableItem } from '../types/api';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_ALIASES: Record<string, string[]> = {
  Monday: ['monday', 'mon'], Tuesday: ['tuesday', 'tue', 'tues'],
  Wednesday: ['wednesday', 'wed', 'weds'], Thursday: ['thursday', 'thu', 'thur', 'thurs'],
  Friday: ['friday', 'fri'], Saturday: ['saturday', 'sat'],
};
const DAY_START = 8 * 60;
const DAY_END = 21 * 60 + 30;

const clean = (value: unknown) => String(value || '').normalize('NFKC')
  .replace(/[\u200b\u2060\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim();
const compact = (value: unknown) => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
const words = (value: unknown) => clean(value).toLowerCase().match(/[a-z0-9]+/g) || [];
const sectionOf = (item: TimetableItem) => String(
  item.semester_display || item.semester || item.section || '',
);
const courseOf = (item: TimetableItem) => String(item.course_title || item.course || '');
const codeOf = (item: TimetableItem) => String(item.course_code || '');
const dayOf = (item: TimetableItem) => String(item.schedule_day || item.day || '');

export const parseLocalQueryDays = (query: string, now = new Date()): string[] => {
  const tokens = new Set(words(query));
  const explicit = DAYS.filter((day) => DAY_ALIASES[day].some((alias) => tokens.has(alias)));
  if (explicit.length) return explicit;
  if (/\b(?:entire|all|whole)\s+week\b/i.test(query)) return DAYS;
  const relative = /\btomorrow\b/i.test(query) ? 1 : /\byesterday\b/i.test(query) ? -1 : /\btoday\b/i.test(query) ? 0 : null;
  if (relative !== null) {
    const karachiDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Karachi' }));
    karachiDate.setDate(karachiDate.getDate() + relative);
    const day = karachiDate.toLocaleDateString('en-US', { weekday: 'long' });
    return DAYS.includes(day) ? [day] : [];
  }
  return DAYS;
};

const uniqueLabels = (items: TimetableItem[], getter: (item: TimetableItem) => string) =>
  Array.from(new Set(items.map(getter).map((value) => value.trim()).filter(Boolean)));

// Keep punctuation-insensitive matching, but never split a word or let a
// shorter catalog title steal the section following a longer title.
const namedSpans = (query: string, labels: string[]) => {
  const text = compact(query);
  const boundaries = new Set([0]);
  let offset = 0;
  for (const token of words(query)) boundaries.add(offset += token.length);
  const spans = labels.flatMap(label => {
    const key = compact(label);
    const matches = [];
    if (key.length < 2) return [];
    for (let index = text.indexOf(key); index >= 0; index = text.indexOf(key, index + 1)) {
      const end = index + key.length;
      if (boundaries.has(index) && boundaries.has(end)) matches.push({ label, index, end });
    }
    return matches;
  });
  return spans.filter(span => !spans.some(other =>
    other.index <= span.index && other.end >= span.end &&
    other.end - other.index > span.end - span.index
  )).sort((a, b) => a.index - b.index);
};

const labelsNamedInQuery = (query: string, labels: string[]) =>
  [...new Set(namedSpans(query, labels).map(span => span.label))];

const facultyNamedInQuery = (query: string, faculty: string[], allowPartial: boolean) => {
  const exact = labelsNamedInQuery(query, faculty);
  if (exact.length) return exact;
  if (!allowPartial) return [];
  const queryTokens = new Set(words(query).filter((word) => !['sir', 'maam', 'mam', 'madam', 'dr', 'prof'].includes(word)));
  const tokenMatches = faculty.filter((name) => {
    const meaningful = words(name).filter((word) => word.length >= 4 && !['sheikh', 'muhammad', 'syed'].includes(word));
    return meaningful.some((word) => queryTokens.has(word));
  });
  return tokenMatches.length === 1 ? tokenMatches : [];
};

const timeToMinutes = (value: string) => {
  const match = value.trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return null;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  return hour * 60 + Number(match[2]);
};

const minuteLabel = (minutes: number) => {
  const hour24 = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour = hour24 % 12 || 12;
  return `${hour}:${String(minute).padStart(2, '0')} ${period}`;
};

const freeSlots = (items: TimetableItem[], days: string[]) => Object.fromEntries(days.map((day) => {
  const busy = items
    .filter((item) => dayOf(item) === day)
    .map((item) => String(item.time || item.schedule_time || '').split(/\s*(?:-|–|to)\s*/i))
    .map(([start, end]) => [timeToMinutes(start || ''), timeToMinutes(end || '')] as const)
    .filter((interval): interval is readonly [number, number] => interval[0] !== null && interval[1] !== null)
    .sort((left, right) => left[0] - right[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of busy) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const slots: string[] = [];
  let cursor = DAY_START;
  for (const [start, end] of merged) {
    if (start > cursor) slots.push(`${minuteLabel(cursor)} to ${minuteLabel(start)}`);
    cursor = Math.max(cursor, end);
  }
  if (cursor < DAY_END) slots.push(`${minuteLabel(cursor)} to ${minuteLabel(DAY_END)}`);
  return [day, slots];
}));

const summaryFor = (items: TimetableItem[]) => {
  const semesterBreakdown: Record<string, number> = {};
  items.forEach((item) => {
    const semester = sectionOf(item) || 'Unknown';
    semesterBreakdown[semester] = (semesterBreakdown[semester] || 0) + 1;
  });
  return {
    total_items: items.length,
    semester_breakdown: semesterBreakdown,
    unique_courses: new Set(items.map((item) => codeOf(item) || courseOf(item))).size,
    unique_faculty: new Set(items.map((item) => String(item.faculty || '')).filter(Boolean)).size,
  };
};

const conflictsFor = (items: TimetableItem[]): TimetableConflict[] => {
  const conflicts: TimetableConflict[] = [];
  DAYS.forEach((day) => {
    const classes = items.filter((item) => dayOf(item) === day).map((item) => {
      const [start, end] = String(item.time || item.schedule_time || '')
        .split(/\s*(?:-|–|to)\s*/i)
        .map((value) => timeToMinutes(value));
      return { item, start, end };
    }).filter((entry) => entry.start !== null && entry.end !== null)
      .sort((left, right) => (left.start || 0) - (right.start || 0));
    classes.forEach((left, index) => {
      classes.slice(index + 1).forEach((right) => {
        const overlapStart = Math.max(left.start!, right.start!);
        const overlapEnd = Math.min(left.end!, right.end!);
        if (overlapStart >= overlapEnd) return;
        conflicts.push({
          day,
          overlap: `${minuteLabel(overlapStart)} – ${minuteLabel(overlapEnd)}`,
          left: { course: courseOf(left.item), section: sectionOf(left.item), time: left.item.time },
          right: { course: courseOf(right.item), section: sectionOf(right.item), time: right.item.time },
        });
      });
    });
  });
  return conflicts;
};

export const searchCachedTimetable = (
  query: string,
  source: CachedTimetableSource,
  parserVersion: number,
  now = new Date(),
): TimetableData => {
  query = clean(query);
  const days = parseLocalQueryDays(query, now);
  const dayItems = source.items.filter((item) => days.includes(dayOf(item)));
  // Missing sections still constrain the request, even on an incomplete week.
  const explicitSections = query.match(/\bBS(?:[a-z]{2,6}|\([a-z]{2,6}\))[\s-]*\d{1,2}[a-z]\b/gi) || [];
  const catalog = uniqueLabels(source.items, sectionOf);
  const sectionSpans = namedSpans(query, [
    ...catalog, ...explicitSections.filter(raw => !catalog.some(label => compact(label) === compact(raw))),
  ]);
  const sections = [...new Map(sectionSpans.map(({ label }) => [compact(label), label])).values()];
  const mentions = [
    ...namedSpans(query, uniqueLabels(source.items, courseOf)).map(span => ({ ...span, kind: 'course' as const })),
    ...namedSpans(query, uniqueLabels(source.items, codeOf)).map(span => ({ ...span, kind: 'code' as const })),
  ].sort((a, b) => a.index - b.index);
  const courses = [...new Set(mentions.filter(m => m.kind === 'course').map(m => m.label))];
  const codes = [...new Set(mentions.filter(m => m.kind === 'code').map(m => m.label))];
  const wantsFreeTime = /\b(?:free|available|availability|open\s+slots?|office\s+hours?|gaps?)\b/i.test(query);
  const faculty = facultyNamedInQuery(query, uniqueLabels(source.items, (item) => String(item.faculty || '')),
    wantsFreeTime || /\b(?:sir|ma(?:a)?m|madam|prof(?:essor)?|dr|teacher|faculty|taught\s+by)\b/i.test(query));
  const wantsTheory = /\btheory\b/i.test(query);
  const wantsLab = /\b(?:lab|labs|laboratory|laboratories)\b/i.test(query);
  const normalizedQuery = compact(query);
  const baseSection = sectionSpans.find(s => s.index < (mentions[0]?.index ?? Infinity))?.label;
  type ClassType = 'theory' | 'lab';
  const pairs = mentions.flatMap(({ label, kind, end }) => {
    const next = mentions.find(m => m.index >= end)?.index ?? Infinity;
    const section = sectionSpans.find(s => s.index >= end && s.index < next)?.label;
    if (!section) return [];
    const suffix = normalizedQuery.slice(end, next);
    const class_types: ClassType[] = suffix.includes('theory') ? ['theory'] : suffix.includes('lab') ? ['lab'] : [];
    return [{ section, kind, value: label, class_types }];
  });
  const exclusionStart = query.search(/\b(?:except|excluding|without|do\s+not\s+take|don't\s+take|dont\s+take)\b/i);
  const exclusionText = exclusionStart >= 0
    ? compact(query.slice(exclusionStart).split(/;|,\s*(?=(?:i\s+)?(?:taking|take|adding|add|include)\b)|\b(?:and\s+(?:(?:i\s+(?:am\s+)?)?(?:taking|take|adding|add|include|want|also))|plus|but)\b/i)[0])
    : '';
  const excludedCourses = courses.filter((course) => exclusionText.includes(compact(course)));
  const excludedCodes = codes.filter(code => exclusionText.includes(compact(code)));
  const isCustomSchedule = !wantsFreeTime && (
    Boolean(baseSection && pairs.some(pair => compact(pair.section) !== compact(baseSection)))
    || pairs.length > 1
  );
  // An unresolved lookup must not silently become a whole-week request.
  const broadRequest = /\b(?:classes|courses|timetable|schedule|every class|every course|today|tomorrow|yesterday|entire week)\b/i.test(query)
    || days.length < DAYS.length;
  const hasFilter = sections.length || mentions.length || faculty.length || wantsTheory || wantsLab;
  const selected = dayItems.filter(item => {
    if (!hasFilter && (!broadRequest || wantsFreeTime)) return false;
    const section = compact(sectionOf(item));
    const course = compact(courseOf(item));
    const code = compact(codeOf(item));
    if (excludedCourses.some(v => compact(v) === course) || excludedCodes.some(v => compact(v) === code)) return false;
    const credits = clean([item.course, item.course_title, item.full_text].join(' '))
      .match(/\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)/);
    const matchesType = (type?: ClassType) => !type || Boolean(credits && (type === 'theory'
      ? Number(credits[1]) > 0 && Number(credits[2]) === 0
      : Number(credits[1]) === 0 && Number(credits[2]) === 1));
    if (isCustomSchedule || (baseSection && (excludedCourses.length || excludedCodes.length))) {
      if (baseSection && section === compact(baseSection)) return true;
      return pairs.some(pair => compact(pair.section) === section
        && compact(pair.value) === (pair.kind === 'code' ? code : course)
        && matchesType(pair.class_types[0]));
    }
    const facultyMatch = faculty.includes(String(item.faculty || ''));
    if (faculty.length && !facultyMatch) return false;
    if (wantsFreeTime && facultyMatch) return true;
    if (sections.length && !sections.some(v => compact(v) === section)) return false;
    if (courses.length && !courses.some(v => compact(v) === course)) return false;
    if (codes.length && !codes.some(v => compact(v) === code)) return false;
    return matchesType(wantsTheory ? 'theory' : wantsLab ? 'lab' : undefined);
  });
  const availability = wantsFreeTime && faculty.length
    ? faculty.map((name) => ({
      faculty: name,
      slots: freeSlots(source.items.filter((item) => String(item.faculty || '') === name), days),
    }))
    : undefined;
  const conflicts = isCustomSchedule ? conflictsFor(selected) : [];
  const answer = availability
    ? `${faculty.join(' and ')} free during university hours.`
    : `Found ${selected.length} ${selected.length === 1 ? 'class' : 'classes'} for your query.`;
  return {
    for_day: days.length === DAYS.length ? 'Entire Week' : days.join(' / '),
    for_date: now.toISOString().slice(0, 10),
    query,
    message_id: null,
    items: selected,
    summary: summaryFor(selected),
    source_cache: {
      tier: 'browser',
      snapshot_version: source.snapshot_version,
      requested_days: days,
      refreshed_at_by_day: source.refreshed_at_by_day,
      source_received_at_by_day: source.source_received_at_by_day,
      last_gmail_checked_at: source.last_gmail_checked_at,
      parser_version: source.parser_version,
      source_items: source.items,
    },
    search: {
      parser_version: parserVersion,
      query,
      saved_at: now.toISOString(),
      recognized: Boolean(selected.length || availability?.length),
      answer,
      intent: availability ? 'free_time' : 'schedule',
      match_mode: isCustomSchedule ? 'union' : 'intersection',
      query_plan: {
        intent: availability ? 'free_time' : 'schedule',
        day_scope: days,
        combination: isCustomSchedule ? 'union' : 'intersection',
        filters: { sections, courses, codes, faculty },
        exclusions: { courses: excludedCourses, codes: excludedCodes },
        selection_scope: isCustomSchedule ? {
          base_sections: baseSection ? [baseSection] : [],
          course_section_pairs: pairs,
          unpaired_courses: [],
          unpaired_codes: [],
          global_class_types: [],
        } : null,
      },
      conflicts,
      conflict_count: conflicts.length,
      days,
      entities: { sections, courses, codes, faculty },
      free_slots: availability?.[0]?.slots || {},
      faculty_availability: availability,
    },
  };
};
