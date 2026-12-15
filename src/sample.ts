// Posts an invented job card to Slack, to look at the design and try its inputs:
//   docker compose exec app node src/sample.ts
import { connect } from './db.ts';
import { SettingsStore } from './settings.ts';
import { SlackInterface } from './slack/app.ts';

const sql = connect(process.env.DATABASE_URL!);
const settings = new SettingsStore(sql);
await settings.load(process.env.PRIVATE_DIR ?? 'private');
const slack = new SlackInterface({ botToken: process.env.SLACK_BOT_TOKEN!, appToken: process.env.SLACK_APP_TOKEN!, userId: process.env.SLACK_USER_ID! }, sql);
await slack.open();
await slack.postSample(settings.current);
console.log('Posted. The running app answers its buttons.');
await sql.end();
process.exit(0);
