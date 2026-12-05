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

// Phase 5: shifts, work orders, notifications
export type SiteRef = S['SiteRef'];
export type PersonRef = S['PersonRef'];
export type ShiftOut = S['ShiftOut'];
export type ShiftStatus = S['ShiftStatus'];
export type ShiftEventType = S['ShiftEventType'];
export type ShiftEventIn = S['ShiftEventIn'];
export type ShiftEventResult = S['ShiftEventResult'];
export type CurrentShiftOut = S['CurrentShiftOut'];
export type ShiftAssignmentOut = S['ShiftAssignmentOut'];
export type WorkOrderOut = S['WorkOrderOut'];
export type WorkOrderDetailOut = S['WorkOrderDetailOut'];
export type WorkOrderEventOut = S['WorkOrderEventOut'];
export type WorkOrderStatus = S['WorkOrderStatus'];
export type WorkOrderPriority = S['WorkOrderPriority'];
export type WorkOrderActionIn = S['WorkOrderActionIn'];
export type WorkOrderActionResult = S['WorkOrderActionResult'];
export type NotificationOut = S['NotificationOut'];
export type NotificationPage = S['NotificationPage'];
