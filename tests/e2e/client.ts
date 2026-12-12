export const E2E_URL = process.env.E2E_URL ?? 'http://localhost:3000/graphql';

export interface GraphQLResult<T> {
  data: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
  servedBy: string | null;
}

export async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphQLResult<T>> {
  const response = await fetch(E2E_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as Omit<GraphQLResult<T>, 'servedBy'>;
  return { ...body, servedBy: response.headers.get('x-served-by') };
}

export function errorCode(result: GraphQLResult<unknown>): string | undefined {
  return result.errors?.[0]?.extensions?.code;
}

/** "123.45" -> 12345n, exact. */
export function cents(value: string): bigint {
  const negative = value.startsWith('-');
  const [integer, fraction = ''] = value.replace('-', '').split('.');
  const result = BigInt(integer) * 100n + BigInt(fraction.padEnd(2, '0'));
  return negative ? -result : result;
}

/** 12345n -> "123.45" */
export function money(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const text = `${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

export async function accountState(
  accountId: number,
  userName: string,
): Promise<{ balance: string; available: string }> {
  const result = await gql<{
    user: { accounts: { id: number; balance: string; available: string }[] };
  }>(
    `query ($name: String!) { user(name: $name) { accounts { id balance available } } }`,
    { name: userName },
  );
  const account = result.data?.user.accounts.find((a) => a.id === accountId);
  if (!account) throw new Error(`account ${accountId} not found`);
  return account;
}
