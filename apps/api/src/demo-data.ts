import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './db/client.ts';
import { candidateProfile, qaSnippets } from './db/schema.ts';

const profile = {
  fullName: 'Demo Applicant',
  email: 'demo.applicant@example.com',
  phone: '0900 000 0000',
  location: 'Legazpi City, Albay',
  summary:
    'Made-up applicant for the JobPilot demo. Builds small web apps with TypeScript and React.',
  skillsJson: JSON.stringify(['TypeScript', 'React', 'Node.js', 'SQL']),
  linksJson: JSON.stringify(['https://portfolio.example.com']),
  targetHours: 520,
  preferredSetup: 'Remote',
};

const snippets = [
  ['When can you start?', 'Two weeks after an offer'],
  ['Do you agree to a background check?', 'Yes'],
];

/** A one-page PDF, written by hand so no real CV is ever in the repository. */
export function demoCv() {
  const lines = [
    'Demo Applicant',
    'This CV is made up. It belongs to the JobPilot demo.',
    `${profile.email}  |  ${profile.phone}  |  ${profile.location}`,
    'Skills: TypeScript, React, Node.js, SQL',
    'Project: Example Tracker, a small web app for to-do lists',
  ];
  const text = `BT /F1 12 Tf 60 780 Td 20 TL ${lines.map((line) => `(${line}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** Fills an empty demo profile. One that anybody has edited stays as it is. */
export function seedDemo(db: Db, dataDir: string) {
  const row = db.select().from(candidateProfile).get();
  if (!row || row.fullName || row.email || row.cvStoredName) return;
  const folder = path.join(dataDir, 'cv');
  const cvStoredName = 'demo-cv.pdf';
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, cvStoredName), demoCv());
  db.update(candidateProfile)
    .set({ ...profile, cvStoredName, cvFileName: 'Demo Applicant CV.pdf' })
    .run();
  if (db.select().from(qaSnippets).all().length === 0) {
    db.insert(qaSnippets)
      .values(
        snippets.map(([questionPattern, answerText]) => ({
          questionPattern: questionPattern,
          answerText: answerText,
        })),
      )
      .run();
  }
}
