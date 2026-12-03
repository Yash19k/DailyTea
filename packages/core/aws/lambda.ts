import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { getEnv } from '../env';

let client: LambdaClient | undefined;

/**
 * Starts a Lambda function without waiting for it ("Event" invocation): /admin's run-now
 * buttons hand jobs to the jobs stack's admin-run function this way.
 */
export async function invokeAsync(functionName: string, payload: unknown): Promise<void> {
  client ??= new LambdaClient({ region: getEnv().AWS_REGION });
  const res = await client.send(
    new InvokeCommand({
      FunctionName: functionName,
      InvocationType: 'Event',
      Payload: new TextEncoder().encode(JSON.stringify(payload)),
    }),
  );
  if (res.StatusCode !== 202) {
    throw new Error(
      `Lambda ${functionName} answered ${res.StatusCode ?? 'nothing'} to an async invoke`,
    );
  }
}
