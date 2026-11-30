// The artifact build has no on-device models.
export async function CreateMLCEngine(): Promise<never> {
  throw new Error('On-device models are not available here.');
}
export type MLCEngine = never;
export type InitProgressReport = { text: string; progress: number };
