import matrix from './search-matrix.json';
import { expect, test } from 'vitest';
import { parseLocalQueryDays, searchCachedTimetable } from '../services/localTimetableSearch';

const items = [
  {
    semester_display: 'BS(SE)-7A', course_title: 'Software Project Management',
    course: 'SEC 3603 · (3,0)', course_code: 'SEC 3603', faculty: 'Muhammad Qasim',
    schedule_day: 'Monday', time: '02:00 PM - 03:30 PM',
  },
  {
    semester_display: 'BS(SE)-7A', course_title: 'Software Re-Engineering',
    course: 'SEC 3606 · (3,0)', course_code: 'SEC 3606', faculty: 'Awais Mahmood',
    schedule_day: 'Monday', time: '08:00 PM - 09:30 PM',
  },
  {
    semester_display: 'BS(SE)-5B', course_title: 'Software Construction and Development',
    course: 'SEC 3604 · (2,0)', course_code: 'SEC 3604', faculty: 'Iqra Yasmin',
    schedule_day: 'Monday', time: '05:00 PM - 06:00 PM',
  },
  {
    semester_display: 'BS(SE)-6A', course_title: 'Software Quality Engineering and Testing',
    course: 'SEC 3608 · (3,0)', course_code: 'SEC 3608', faculty: 'Arfa Asaf',
    schedule_day: 'Monday', time: '02:00 PM - 03:30 PM',
  },
  {
    semester_display: 'BS(CS)-3A', course_title: 'Human Computer Interaction and Computer Graphics',
    course: 'CSC 3106 · (2,0)', course_code: 'CSC 3106', faculty: 'Zahida Khalid',
    schedule_day: 'Wednesday', time: '02:00 PM - 03:00 PM',
  },
];

const source = {
  items,
  snapshot_version: 1,
  parser_version: 4,
  refreshed_at_by_day: { Monday: '2026-10-12T05:00:00Z' },
  source_received_at_by_day: { Monday: '2026-10-12T05:00:00Z' },
  last_gmail_checked_at: '2026-10-22T06:15:00Z',
};

test('relative day parsing uses Karachi time', () => {
  expect(parseLocalQueryDays('what classes do I have today?', new Date('2026-10-11T20:30:00Z'))).toEqual(['Monday']);
});

test('fresh browser source builds a cross-section custom timetable locally', () => {
  const result = searchCachedTimetable(
    'I am in BSSE7A except Software Re-Engineering, taking Software Construction and Development theory with BSSE5B and Software Quality Engineering and Testing with BSSE6A on Monday',
    source,
    17,
    new Date('2026-10-14T05:00:00Z'),
  );

  expect(result.source_cache?.tier).toBe('browser');
  expect(result.source_cache?.last_gmail_checked_at).toBe(source.last_gmail_checked_at);
  expect(result.items.map((item) => item.course_title)).toEqual([
    'Software Project Management',
    'Software Construction and Development',
    'Software Quality Engineering and Testing',
  ]);
  expect(result.search?.query_plan?.combination).toBe('union');
  expect(result.search?.conflict_count).toBe(1);
  expect(result.search?.conflicts?.[0].day).toBe('Monday');
});

test('faculty availability is calculated from the cached source', () => {
  const result = searchCachedTimetable(
    'When is sir Qasim free on Monday?',
    source,
    17,
    new Date('2026-10-14T05:00:00Z'),
  );

  expect(result.search?.intent).toBe('free_time');
  expect(result.search?.faculty_availability?.[0].faculty).toBe('Muhammad Qasim');
  expect(result.search?.free_slots.Monday).toContain('8:00 AM to 2:00 PM');
});

test('a section with an excluded course retains its other classes', () => {
  const result = searchCachedTimetable(
    'BSSE7A except Software Re-engineering', source, 17,
  );
  expect(result.items.map((item) => item.course_title)).toEqual(['Software Project Management']);
  expect(result.search?.conflicts).toEqual([]);
});

test('a full-week snapshot answers exclusions and two course-section additions', () => {
  const result = searchCachedTimetable(
    'im taking classes with BSSE7A except Software Re-engineering and taking Software Construction and Development theory with BSSE5B and Human Computer Interaction and Computer Graphics with BSCS3A',
    source,
    17,
  );
  expect(result.items.map((item) => `${item.semester_display}:${item.course_title}`)).toEqual([
    'BS(SE)-7A:Software Project Management',
    'BS(SE)-5B:Software Construction and Development',
    'BS(CS)-3A:Human Computer Interaction and Computer Graphics',
  ]);
  expect(result.search?.query_plan?.selection_scope?.course_section_pairs).toEqual([
    { section: 'BS(SE)-5B', kind: 'course', value: 'Software Construction and Development', class_types: ['theory'] },
    { section: 'BS(CS)-3A', kind: 'course', value: 'Human Computer Interaction and Computer Graphics', class_types: [] },
  ]);
});

test('a named added section does not include its unrelated courses', () => {
  const extra = [
    { semester_display: 'BS(CS)-3A', course_title: 'Data Structures and Algorithms Lab', course: 'CSCL 2102 · (0,1)', course_code: 'CSCL 2102', schedule_day: 'Monday', time: '08:00 AM - 10:00 AM' },
    { semester_display: 'BS(CS)-3A', course_title: 'Understanding of Holy Quran-II', course: 'CSC 3215 · (1,0)', course_code: 'CSC 3215', schedule_day: 'Thursday', time: '11:00 AM - 12:00 PM' },
    { semester_display: 'BS(CS)-3A', course_title: 'HCI and Computer Graphics Lab', course: 'CSCL 3106 · (0,1)', course_code: 'CSCL 3106', schedule_day: 'Wednesday', time: '04:00 PM - 06:00 PM' },
    { semester_display: 'BSCS 3A', course_title: 'Discrete Mathematical Structures', course: 'CSC 1201 · (3,0)', course_code: 'CSC 1201', schedule_day: 'Saturday', time: '02:30 PM - 05:30 PM' },
  ];
  const result = searchCachedTimetable('im taking classes with BSSE7A except Software Re-engineering and taking Software Construction and Development theory with BSSE5B and Human Computer Interaction and Computer Graphics with BSCS3A', { ...source, items: [...items, ...extra] }, 17);
  expect(result.items.filter((item) => item.semester_display === 'BS(CS)-3A').map((item) => item.course_title)).toEqual(['Human Computer Interaction and Computer Graphics']);
  expect(result.items.some((item) => item.semester_display === 'BSCS 3A')).toBe(false);
});

test('multiple excluded courses remain excluded when separated by commas', () => {
  const extra = { semester_display: 'BS(SE)-7A', course_title: 'Digital Image Processing', course: 'SEC 4515 · (3,0)', course_code: 'SEC 4515', schedule_day: 'Monday', time: '03:30 PM - 05:00 PM' };
  const result = searchCachedTimetable('BSSE7A except Software Re-engineering, Digital Image Processing and taking Software Construction and Development with BSSE5B', { ...source, items: [...items, extra] }, 18);
  expect(result.items.map((item) => item.course_title)).toEqual(['Software Project Management', 'Software Construction and Development']);
});

test('ordinary course words do not accidentally select a faculty member', () => {
  const extra = { semester_display: 'BS(CS)-3A', course_title: 'Unrelated Course', faculty: 'Software Ahmed', course: 'CSC 1000 · (3,0)', schedule_day: 'Monday', time: '08:00 AM - 09:30 AM' };
  const result = searchCachedTimetable('Software Construction and Development with BSSE5B', { ...source, items: [...items, extra] }, 18);
  expect(result.items.map((item) => item.course_title)).toEqual(['Software Construction and Development']);
});

test('a mixed-section query keeps Wednesday base-section classes', () => {
  const weeklySource = {
    ...source,
    items: [
      ...items,
      {
        semester_display: 'BS(SE)-7A', course_title: 'Mobile Application Development',
        course: 'SEC 3612 · (3,0)', course_code: 'SEC 3612',
        faculty: 'Muhammad Waseem Malik', schedule_day: 'Wednesday',
        time: '06:30 PM - 08:00 PM',
      },
      {
        semester_display: 'BS(SE)-7A', course_title: 'Software Re-Engineering',
        course: 'SEC 3606 · (3,0)', course_code: 'SEC 3606',
        faculty: 'Awais Mahmood', schedule_day: 'Wednesday',
        time: '05:00 PM - 06:30 PM',
      },
    ],
  };
  const result = searchCachedTimetable(
    'im taking classes with BSSE7A except Software Re-engineering and taking Software Construction and Development theory with BSSE5B and Human Computer Interaction and Computer Graphics with BSCS3A',
    weeklySource, 17,
  );

  expect(result.items.filter((item) => item.schedule_day === 'Wednesday')
    .map((item) => item.course_title)).toEqual([
    'Human Computer Interaction and Computer Graphics',
    'Mobile Application Development',
  ]);
  expect(result.items.some((item) => item.course_title === 'Software Re-Engineering')).toBe(false);
});

test('nested titles and parallel sections cannot widen a custom timetable', () => {
  const query = 'im taking classes with BSSE7A except Software Re-engineering and taking Software Construction and Development theory with BSSE5B and Human Computer Interaction and Computer Graphics with BSCS3A';
  const extra = ['B', 'C', 'D'].flatMap(letter => {
    const semester_display = 'BS(CS)-3' + letter;
    return [
      { ...items[4], semester_display },
      { ...items[4], semester_display, course_title: 'Human Computer Interaction and Computer Graph Lab', course_code: 'CSCL 3106' },
      { ...items[4], semester_display, course_title: 'Computer Graphics', course_code: 'CSC 4001' },
    ];
  });
  for (const rows of [[...items, ...extra], [...extra, ...items]]) {
    const result = searchCachedTimetable(query, { ...source, items: rows }, 19);
    expect(result.items).toEqual([items[0], items[2], items[4]]);
  }
});

test('course codes and messy section labels retain their own restrictions', () => {
  const rows = [...items, { ...items[4], semester_display: 'BS(CS)-3C' },
    { ...items[2], course: 'SEC 3604 (0,1)' }, { ...items[2], semester_display: 'BS(CS)-3A' }];
  const result = searchCachedTimetable(
    'BSSE7A except SEC 3606 and taking SEC 3604 theory with BSSE5B and CSC 3106 with ＢＳ(CS)‑３Ａ',
    { ...source, items: rows }, 19);
  expect(result.items).toEqual([items[0], items[2], items[4]]);
});


for (const reverse of [false, true]) {
  test.each(matrix.cases)(`catalog reversed=${reverse} | $query`, ({ query, expected }) => {
    const rows = [...matrix.items];
    if (reverse) rows.reverse();
    const result = searchCachedTimetable(query, { ...source, items: rows }, 19);
    expect(result.items.map(row => matrix.items.findIndex(item => item === row))
      .sort((a, b) => a - b)).toEqual(expected);
  });
}
