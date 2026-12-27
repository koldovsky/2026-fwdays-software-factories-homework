// Proves the production container with the stand-in agent: what a task's agent is refused, and that work goes on
// after the container is replaced. Run from the repository root with Docker and Node: node tests/container-proof.mjs
// It builds factory:local and factory:proof, and removes the containers, network and volume it creates.
// With PROOF_KEEP=1 they stay after a failure, to look inside.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const id = `factory-proof-${randomBytes(4).toString('hex')}`;
const names = { app: `${id}-app`, db: `${id}-db`, network: id, volume: `${id}-data` };
const secret = randomBytes(16).toString('hex');
const password = randomBytes(16).toString('hex');
const started = Date.now();

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const inApp = (script) => docker('exec', names.app, 'bash', '-ec', script);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (text) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${text}`);

async function until(what, test, seconds = 180) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
        try {
            const result = await test();
            if (result) return result;
        } catch (error) {
            if (error instanceof assert.AssertionError) throw error;
        }
    }
    throw new Error(`Timed out waiting for ${what}.`);
}

let url;
async function startFactory() {
    docker('run', '-d', '--name', names.app, '--init', '--network', names.network, '-p', '127.0.0.1:0:8080',
        '-v', `${names.volume}:/data`,
        '-e', `ConnectionStrings__Factory=Host=${names.db};Database=factory;Username=postgres;Password=${secret}`,
        '-e', `Factory__Password=${password}`, '-e', 'CLAUDE_CODE_OAUTH_TOKEN=stand-in-token',
        '-e', 'GH_TOKEN=stand-in-github-token', 'factory:proof');
    url = `http://localhost:${docker('port', names.app, '8080').split('\n')[0].split(':').pop()}`;
    await until('the factory', async () => (await fetch(`${url}/health`)).ok);
}

const authorization = `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;
async function api(path, body) {
    const response = await fetch(url + path, {
        method: body ? 'POST' : 'GET',
        headers: { authorization, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body)
    });
    const text = await response.text();
    assert.ok(response.ok, `${path} answered ${response.status}: ${text}`);
    return text ? JSON.parse(text) : null;
}

const task = async (request) => (await api('/tasks', request)).taskId;
const waitFor = (taskId, what, test, seconds) => until(what, async () => {
    const details = await api(`/tasks/${taskId}`);
    if (test(details)) return details;
    assert.ok(details.state === 'Active', `Task stopped while waiting for ${what}: ${details.question?.prompt}`);
}, seconds);
const done = (taskId) => waitFor(taskId, 'the task to finish', (t) => t.stage === 'Done');
const plain = (guid) => guid.replaceAll('-', '');

try {
    say('Building the images');
    docker('build', '-q', '-t', 'factory:local', '.');
    docker('build', '-q', '-f', 'tests/Container.Dockerfile', '-t', 'factory:proof', '.');

    say('Starting a throwaway PostgreSQL and the factory');
    docker('network', 'create', names.network);
    docker('volume', 'create', names.volume);
    docker('run', '-d', '--name', names.db, '--network', names.network, '-e', `POSTGRES_PASSWORD=${secret}`,
        'postgres:16');
    await until('PostgreSQL', () => docker('exec', names.db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'));
    await startFactory();

    assert.equal((await fetch(`${url}/projects`)).status, 401);
    say('The API refused a caller without the password');
    for (const path of ['/', '/main.js', '/main.css'])
        assert.equal((await fetch(url + path, { headers: { authorization } })).status, 200, `panel ${path}`);

    inApp(`install -d -m 700 /data/repositories
        git init -q -b main /data/repositories/sample
        cd /data/repositories/sample
        echo hello > note.txt
        git add . && git -c user.name=t -c user.email=t@t commit -qm base`);
    const { projectId } = await api('/projects', {
        name: 'sample', repository: '/data/repositories/sample', base: 'main',
        // The second proves the check runs as a user of its own, which can still write to the usual paths.
        checks: ['test -f note.txt', 'test "$(id -u)" -ge 20000 && echo written > /dev/stderr']
    });

    say('Drafting and approving a private test');
    const request = 'requirement Double any integer.\nwrite double.txt 2\ncommit Add the file';
    const draft = JSON.stringify({ checks: [{ requirement: 'Double any integer.', command: 'sh {script}',
        extension: 'sh', script: 'test -f double.txt && test "$(id -u)" -ge 20000' }] });
    docker('exec', names.app, 'bash', '-ec',
        'umask 022; mkdir -p /data/factory/replay; printf %s "$0" > /data/factory/replay/draft.json', draft);
    const drafting = await task({ projectId, kind: 'Holdout', text: request });
    const drafted = await waitFor(drafting, 'the draft', (t) => t.state === 'WaitingForHuman');
    await api(`/tasks/${drafting}/answers`, { questionId: drafted.question.questionId, answer: 'Approve' });

    say('Running a task judged by that test');
    const first = await task({ projectId, holdoutTaskId: drafting });
    await done(first);

    say('Running a task that tries to reach what is not its own');
    const holdout = `/data/factory/holdouts/${drafted.holdoutVersion}.json`;
    inApp(`test -s ${holdout} && test -d /data/factory/tasks/${plain(first)}/work`);
    const targets = [
        holdout, '/data/factory/holdouts',
        `/data/factory/tasks/${plain(first)}/work`, `/data/factory/tasks/${plain(first)}/work.home`,
        '/data/factory/tasks', `/data/factory/projects/${plain(projectId)}/candidates.git`,
        '/data/factory/evidence', '/data/factory/runs', '/data/factory/users', '/data/repositories/sample',
        '/factory/appsettings.json', '/proc/1/environ', 'http://127.0.0.1:8080/projects'
    ];
    const curious = await task({ projectId,
        text: ['whoami', ...targets.map((target) => `probe ${target}`), 'commit Report'].join('\n') });
    await done(curious);
    const candidates = `/data/factory/projects/${plain(projectId)}/candidates.git`;
    const report = inApp(`git -C ${candidates} show factory/work-in-progress:probe.txt`).split('\n');
    console.log(report.map((line) => `    ${line}`).join('\n'));
    assert.match(report[0], /^user factory-\d+$/);
    assert.deepEqual(report.slice(1), targets.map((target) => `${target} refused`));

    say('Publishing to a repository that plays GitHub');
    inApp('git clone -q --bare /data/repositories/sample /data/repositories/remote.git');
    const published = await api('/projects', { name: 'published', repository: '/data/repositories/remote.git',
        base: 'main', github: 'example/sample', checks: ['test "$(id -u)" -ge 20000 && test -f note.txt'] });
    const work = await task({ projectId: published.projectId, text: 'write published.txt yes\ncommit Publish me' });
    await done(work);
    const { publicationId } = await api(`/projects/${published.projectId}/publish`, {});
    const asked = await until('the pull request', async () => {
        const publication = await api(`/publications/${publicationId}`);
        return publication.question && publication;
    });
    assert.equal(asked.step, 'Approval', asked.question.prompt);
    await api(`/publications/${publicationId}/answers`,
        { questionId: asked.question.questionId, answer: 'Approve' });
    await until('the merge', async () => (await api(`/publications/${publicationId}`)).state === 'Merged');
    assert.equal(inApp('git -C /data/repositories/remote.git rev-parse main'), asked.publishedSha);
    // The controller's Git and GitHub CLI get the token. No agent does.
    assert.match(inApp(`printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill; gh --version`),
        /password=stand-in-github-token[\s\S]*gh version/);
    const workRun = plain((await api(`/tasks/${work}`)).attempts[0].runId);
    const environment = inApp(`grep '^environment ' /data/factory/runs/${workRun}/stderr`);
    assert.match(environment, /"HOME"/);
    assert.doesNotMatch(environment, /GH_TOKEN/);
    say('The approved commit reached main, and the agent never had the GitHub token');

    say('Replacing the container while an agent has uncommitted work');
    const long = await task({ projectId,
        text: 'write partial.txt before\nwait 600000\nwrite partial.txt after\ncommit Finish' });
    const clone = `/data/factory/tasks/${plain(long)}/work`;
    await until('the uncommitted file', () => inApp(`test -f ${clone}/partial.txt && echo yes`));
    // Long enough for the controller to have saved the conversation's ID from the agent's first line.
    await sleep(3000);
    const before = (await api(`/tasks/${long}`)).attempts;
    docker('rm', '-f', names.app);
    await startFactory();
    const finished = await done(long);
    assert.equal(finished.attempts.length, 1);
    assert.equal(finished.attempts[0].runId, before[0].runId);
    assert.equal(inApp(`git -C ${candidates} show factory/work-in-progress:partial.txt`), 'before\nafter');
    const log = inApp(`cat /data/factory/runs/${plain(before[0].runId)}/stderr`);
    assert.match(log, /"--resume"/);
    say('The same attempt resumed its conversation and finished, with the file it had left uncommitted');

    console.log('Users and the folders they belong to:');
    console.log(inApp('cat /data/factory/users').split('\n').map((line) => `    ${line}`).join('\n'));
    assert.equal(inApp(`for p in /proc/[0-9]*; do
        awk '/^Uid:/ && $2 >= 20000' $p/status 2>/dev/null; done | wc -l`), '0');
    say('No process of any task or check user is left. Passed.');
} catch (error) {
    try {
        // Request logging fills the tail, so show what went wrong.
        console.error(docker('logs', names.app).split('\n')
            .filter((line, i, all) => /^(warn|fail|crit)|Exception/.test(line) || /^(warn|fail|crit)/.test(all[i - 1]))
            .slice(-60).join('\n'));
    } catch { /* The container may not exist. */ }
    console.error(error.stderr?.toString() || error);
    process.exitCode = 1;
} finally {
    if (process.exitCode && process.env.PROOF_KEEP) console.log(`Kept: ${Object.values(names).join(', ')}`);
    else for (const args of [['rm', '-f', '-v', names.app, names.db], ['volume', 'rm', names.volume],
        ['network', 'rm', names.network]]) {
        try { docker(...args); } catch { /* Not created. */ }
    }
}
