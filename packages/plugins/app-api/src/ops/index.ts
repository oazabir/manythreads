import type { Operation } from '../operation.ts';
import { CHANNEL_OPERATIONS } from './channels.ts';
import { FILE_OPERATIONS } from './files.ts';
import { KNOWLEDGE_OPERATIONS } from './knowledge.ts';
import { MEMORY_OPERATIONS } from './memory.ts';
import { PEOPLE_OPERATIONS } from './people.ts';
import { TEAM_FILE_OPERATIONS } from './team-files.ts';

/** Every operation, in the order a model sees them. A new one is added here and nowhere else; the manifest, the source and the tests read this list. */
export const OPERATIONS: ReadonlyArray<Operation> = [...PEOPLE_OPERATIONS, ...CHANNEL_OPERATIONS, ...MEMORY_OPERATIONS, ...KNOWLEDGE_OPERATIONS, ...FILE_OPERATIONS, ...TEAM_FILE_OPERATIONS] as ReadonlyArray<Operation>;

export const operationNamed = (name: string): Operation | undefined => OPERATIONS.find((o) => o.name === name);
