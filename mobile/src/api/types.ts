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

// Phase 6: inspections, defects, files
export type ChecklistItem = S['ChecklistItem'];
export type ChecklistTemplateOut = S['ChecklistTemplateOut'];
export type InspectionOut = S['InspectionOut'];
export type InspectionDetailOut = S['InspectionDetailOut'];
export type InspectionStatus = S['InspectionStatus'];
export type InspectionCreate = S['InspectionCreate'];
export type InspectionSaveIn = S['InspectionSaveIn'];
export type InspectionSubmitIn = S['InspectionSubmitIn'];
export type InspectionResult = S['InspectionResult'];
export type ResponseIn = S['ResponseIn'];
export type ResponseOut = S['ResponseOut'];
export type ResponseValue = S['ResponseValue'];
export type DefectOptions = S['DefectOptions'];
export type DefectCategoryOut = S['DefectCategoryOut'];
export type SeverityLevelOut = S['SeverityLevelOut'];
export type DefectCreate = S['DefectCreate'];
export type DefectOut = S['DefectOut'];
export type DefectDetailOut = S['DefectDetailOut'];
export type DefectResult = S['DefectResult'];
export type DefectStatus = S['DefectStatus'];
export type FileResult = S['FileResult'];

// Phase 7: maps, checkpoints, positioning
export type SiteMapBundle = S['SiteMapBundle'];
export type SiteMapDetailOut = S['SiteMapDetailOut'];
export type MapFeatureOut = S['MapFeatureOut'];
export type MapFeatureKind = S['MapFeatureKind'];
export type SiteZoneOut = S['SiteZoneOut'];
export type CheckpointOut = S['CheckpointOut'];
export type AssetOut = S['AssetOut'];
export type RouteBlockOut = S['RouteBlockOut'];
export type CheckpointScanIn = S['CheckpointScanIn'];
export type CheckpointScanOut = S['CheckpointScanOut'];
export type CheckpointScanResult = S['CheckpointScanResult'];
export type PositionIn = S['PositionIn'];

// Phase 8: offline changes that clashed with server-side changes
export type SyncConflictOut = S['SyncConflictOut'];

// Phase 9: safety
export type EmergencyKind = S['EmergencyKind'];
export type EmergencyStatus = S['EmergencyStatus'];
export type EmergencyOut = S['EmergencyOut'];
export type EmergencyEventOut = S['EmergencyEventOut'];
export type SosIn = S['SosIn'];
export type SosUpdateIn = S['SosUpdateIn'];
export type SosCancelIn = S['SosCancelIn'];
export type AlertOut = S['AlertOut'];
export type AlertSeverity = S['AlertSeverity'];
export type AlertResponseIn = S['AlertResponseIn'];
export type AlertResponseOut = S['AlertResponseOut'];
export type AlertResponseStatus = S['AlertResponseStatus'];
export type AlarmOut = S['AlarmOut'];
export type AlarmKind = S['AlarmKind'];
export type SafetyConsole = S['SafetyConsole'];
export type HeartbeatIn = S['HeartbeatIn'];
export type HeartbeatOut = S['HeartbeatOut'];
export type NetworkKind = S['NetworkKind'];

// Administrators: adding workers
export type WorkerCreate = S['WorkerCreate'];
export type WorkerAdminOut = S['WorkerAdminOut'];
export type WorkerCredentialsOut = S['WorkerCredentialsOut'];
export type SiteOut = S['SiteOut'];
