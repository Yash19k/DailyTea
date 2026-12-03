/**
 * `pnpm deploy:base | deploy:jobs | deploy:web` — deploys one DailyTea stack to AWS
 * (region ap-south-1, your local AWS CLI login). See README "Deploying to AWS".
 *
 *   base  artifacts bucket, alerts topic, $5 budget (infra/base.yaml), then the config to
 *         SSM. The database is Neon: PROD_DATABASE_URL(_UNPOOLED) in .env.local.
 *         Set ALERT_EMAIL=you@example.com in the shell to subscribe an address.
 *   jobs  bundles services/jobs and deploys its SAM template (schedules, queues, alarms).
 *   web   builds Next.js standalone and deploys it to Lambda (services/web). ENABLE_CDN=true
 *         adds CloudFront (needs an AWS account verified for CloudFront); the choice is kept
 *         for later deploys. When the public URL changes, it is stored as SITE_URL and the
 *         site is built and deployed again.
 * jobs and web pass CONFIG_VERSION (a hash of the SSM parameters' versions) to their
 * functions, so a deploy after `pnpm aws:secrets` changed a value restarts them with it.
 */
import './_env';
import { configVersion, ensureOriginSecret, pushSecrets } from './aws-secrets';
import { awsJson, REGION, run, samCommand, STACKS, stackOutputs, templatePath } from './_aws';

const target = process.argv[2];

function artifactsBucket(): string {
  const bucket = stackOutputs(STACKS.base)?.ArtifactsBucketName;
  if (!bucket) {
    console.error(`Deploy the base stack first: pnpm deploy:base`);
    process.exit(1);
  }
  return bucket;
}

function samDeploy(service: 'jobs' | 'web', overrides: string[] = []) {
  run(
    samCommand(),
    [
      'deploy',
      '--config-file',
      'samconfig.toml',
      '--template-file',
      'template.yaml',
      '--s3-bucket',
      artifactsBucket(),
      '--region',
      REGION,
      ...(overrides.length ? ['--parameter-overrides', ...overrides] : []),
    ],
    { cwd: templatePath('services', service) },
  );
}

/** ENABLE_CDN=true|false, else what the deployed stack uses, else false. */
function cdnSetting(): 'true' | 'false' {
  const fromEnv = process.env.ENABLE_CDN;
  if (fromEnv === 'true' || fromEnv === 'false') return fromEnv;
  try {
    const params = awsJson<{ ParameterKey: string; ParameterValue: string }[] | null>([
      'cloudformation',
      'describe-stacks',
      '--stack-name',
      STACKS.web,
      '--query',
      'Stacks[0].Parameters',
    ]);
    const current = params?.find((p) => p.ParameterKey === 'EnableCdn')?.ParameterValue;
    return current === 'true' ? 'true' : 'false';
  } catch {
    return 'false';
  }
}

async function deployBase() {
  // Without ALERT_EMAIL, `cloudformation deploy` keeps the address already subscribed.
  const overrides = process.env.ALERT_EMAIL
    ? ['--parameter-overrides', `AlertEmail=${process.env.ALERT_EMAIL}`]
    : [];
  run('aws', [
    'cloudformation',
    'deploy',
    '--stack-name',
    STACKS.base,
    '--template-file',
    templatePath('infra', 'base.yaml'),
    ...overrides,
    '--tags',
    'project=dailytea',
    '--no-fail-on-empty-changeset',
    '--region',
    REGION,
  ]);
  await pushSecrets();
}

async function deployJobs() {
  run('pnpm', ['--filter', '@dailytea/jobs', 'build']);
  samDeploy('jobs', [`ConfigVersion=${await configVersion()}`]);
}

async function buildAndDeployWeb(siteUrl: string | undefined, cdn: 'true' | 'false') {
  run('pnpm', ['--filter', '@dailytea/web-lambda', 'build'], {
    env: siteUrl ? { SITE_URL: siteUrl } : {},
  });
  samDeploy('web', [`EnableCdn=${cdn}`, `ConfigVersion=${await configVersion()}`]);
}

async function deployWeb() {
  // The template resolves the origin secret from SSM, so it must exist before the stack.
  console.log(`CloudFront origin secret: ${await ensureOriginSecret()}`);
  await pushSecrets();
  const cdn = cdnSetting();
  console.log(`CloudFront: ${cdn === 'true' ? 'on' : 'off (the function URL is the site)'}`);
  const before = stackOutputs(STACKS.web)?.SiteUrl;
  await buildAndDeployWeb(before, cdn);
  const after = stackOutputs(STACKS.web)?.SiteUrl;
  if (after && after !== before) {
    console.log(`\nSite URL is ${after}: storing it as SITE_URL and deploying again.`);
    await pushSecrets();
    await buildAndDeployWeb(after, cdn);
  }
  console.log(`\n✔ ${after ?? '(no SiteUrl output)'}`);
}

switch (target) {
  case 'base':
    await deployBase();
    break;
  case 'jobs':
    await deployJobs();
    break;
  case 'web':
    await deployWeb();
    break;
  default:
    console.error('Usage: tsx aws-deploy.ts <base|jobs|web>');
    process.exit(1);
}

const identity = awsJson<{ Account: string }>(['sts', 'get-caller-identity']);
console.log(`Done (${target}, account …${identity.Account.slice(-4)}, ${REGION}).`);
