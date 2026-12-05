import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { BackupDestination, BackupResult, BackupTrigger } from '../entities/backups.ts';
import { WorkspaceId } from '../ids.ts';

/** A backup run finished (PLAN P45-01): whether it worked, where it went, which backup it made and how big it is. No line of what the job printed. */
export const BackupsRunFinishedEvent = z.object({
  type: z.literal('backups.run.finished'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  runId: z.uuid(),
  trigger: BackupTrigger,
  result: BackupResult,
  destination: BackupDestination.nullable(),
  setName: z.string().regex(/^[0-9]{8}T[0-9]{6}Z$/).nullable(),
  bytes: z.number().int().min(0).nullable(),
  finishedAt: IsoDateTime,
});
export type BackupsRunFinishedEvent = z.infer<typeof BackupsRunFinishedEvent>;
