// Reads the AI issue log from a terminal:
//   docker compose exec app node src/issues.ts                      open issues
//   docker compose exec app node src/issues.ts 12                   one issue with its full context
//   docker compose exec app node src/issues.ts resolve 12 "reason"  close it
import { IssueLog } from './claude/issues.ts';
import { connect } from './db.ts';

const sql = connect(process.env.DATABASE_URL!);
const issues = new IssueLog(sql);
const [first, id, ...reason] = process.argv.slice(2);

if (first === 'resolve') {
  console.log((await issues.resolve(Number(id), reason.join(' ') || 'resolved')) ? `Issue ${id} resolved.` : `Issue ${id} is not open.`);
} else if (first) {
  const issue = await issues.get(Number(first));
  if (!issue) console.log(`There is no issue ${first}.`);
  else {
    const { context, prompt, ...facts } = issue;
    console.log(JSON.stringify(facts, null, 2));
    for (const [name, value] of Object.entries(context)) {
      console.log(`\n## ${name}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`);
    }
    if (prompt) console.log(`\n## system prompt\n${prompt}`);
  }
} else {
  const open = await issues.open(100);
  for (const i of open) console.log(`${i.id}\t${i.type}\t${i.step}\t${i.job_id ?? '-'}\tx${i.occurrences}\t${i.last_seen_at.toISOString()}\t${i.message.slice(0, 160).replaceAll('\n', ' ')}`);
  if (open.length === 0) console.log('No open AI issues.');
}
await sql.end();
