import type { components } from '@navi-sync/api-types';

/** Aliases for the generated backend schema. Regenerate with `npm run api-types`. */
type S = components['schemas'];

export type WorkerMe = S['WorkerMe'];
export type TokenPair = S['TokenPair'];
export type LoginRequest = S['LoginRequest'];
export type ChangePasswordRequest = S['ChangePasswordRequest'];
export type SessionOut = S['SessionOut'];
export type Role = S['Role'];
export type AssignedSite = S['AssignedSite'];
export type AuthorisedZone = S['AuthorisedZone'];

export type HealthResponse = { status: 'ok' | 'degraded'; database: 'ok' | 'unavailable'; server_time: string };
