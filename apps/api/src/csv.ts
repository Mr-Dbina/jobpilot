import type { Application } from '@jobpilot/shared';

const formulaStart = /^[=+\-@\t\r]/;

/** RFC 4180 field, after neutralising a leading spreadsheet formula. */
export function csvCell(value: string) {
  const safe = formulaStart.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const columns: [string, (row: Application) => string][] = [
  ['id', (row) => row.id],
  ['portal', (row) => row.portal],
  ['status', (row) => row.status],
  ['company', (row) => row.company],
  ['job_title', (row) => row.job_title],
  ['location', (row) => row.location],
  ['work_setup', (row) => row.work_setup],
  ['salary', (row) => row.salary],
  ['eligibility', (row) => row.eligibility],
  ['deadline', (row) => row.deadline ?? ''],
  ['required_skills', (row) => row.required_skills.join('; ')],
  ['external_url', (row) => row.external_url],
  ['interview_at', (row) => row.interview_at ?? ''],
  ['interview_link', (row) => row.interview_link ?? ''],
  ['notes', (row) => row.notes],
  ['applied_at', (row) => row.applied_at ?? ''],
  ['follow_up_on', (row) => row.follow_up_on ?? ''],
  ['is_manual', (row) => String(row.is_manual)],
  ['created_at', (row) => row.created_at],
  ['updated_at', (row) => row.updated_at],
];

export function applicationsCsv(rows: Application[]) {
  const lines = [
    columns.map(([name]) => csvCell(name)).join(','),
    ...rows.map((row) =>
      columns.map(([, value]) => csvCell(value(row))).join(','),
    ),
  ];
  return `${lines.join('\r\n')}\r\n`;
}
