import { rgpdRequestValidator } from './_lib/validators/rgpd';
import { landingPageStatsValidator, landingPageValidator } from './_lib/validators/landingPages';
import { defineSchema, defineTable } from 'convex/server';
import { extensionTables } from './extensionsSchema';
import { userValidator } from './_lib/validators/users';
import {
  notificationDeliveryValidator,
  notificationEventValidator,
  notificationFanOutValidator,
  notificationPreferencesValidator,
  notificationValidator,
} from './_lib/validators/notifications';
import { auditLogValidator } from './_lib/validators/auditLogs';
import {
  leadValidator,
  campaignValidator,
  campaignSendValidator,
  campaignStatShardValidator,
  campaignLinkTokenValidator,
  campaignEventValidator,
  leadNoteValidator,
} from './_lib/validators/crm';
import {
  leadUniqueValueValidator,
  propertyDefinitionValidator,
} from './_lib/validators/properties';
import { leadListValidator, leadListMemberValidator } from './_lib/validators/leadLists';
import {
  formSubmissionValidator,
  formValidator,
  formVisitorTokenValidator,
} from './_lib/validators/forms';
import { scoringRuleValidator, scoringStateValidator } from './_lib/validators/scoring';
import {
  consentEventValidator,
  optOutKeyValidator,
  subscriptionTypeValidator,
} from './_lib/validators/subscriptions';
import { emailTemplateValidator, snippetValidator } from './_lib/validators/emailTemplates';
import { appConfigValidator } from './_lib/validators/appConfig';
import {
  connectorAccountValidator,
  connectorFailureValidator,
  connectorPendingAccountValidator,
  connectorStateValidator,
} from './_lib/validators/connectors';
import { invitationValidator } from './_lib/validators/invitations';
import { lifecycleStageHistoryValidator } from './_lib/validators/lifecycle';
import { companyValidator } from './_lib/validators/companies';
import {
  dealStageHistoryValidator,
  dealValidator,
  pipelineValidator,
} from './_lib/validators/deals';
import { activityValidator } from './_lib/validators/activities';
import { telephonyDialValidator } from './_lib/validators/telephony';
import { apiIdempotencyKeyValidator, apiKeyValidator } from './_lib/validators/apiKeys';
import { attachmentValidator, emailImageValidator } from './_lib/validators/attachments';
import { teamValidator } from './_lib/validators/teams';
import { roleValidator } from './_lib/validators/roles';
import { duplicateScanValidator, leadDuplicateValidator } from './_lib/validators/duplicates';
import {
  workflowValidator,
  workflowRunValidator,
  workflowRunStepValidator,
} from './_lib/validators/workflows';
import { pageViewValidator, webVisitorValidator } from './_lib/validators/tracking';
import {
  importJobValidator,
  importMappingValidator,
  importRowValidator,
} from './_lib/validators/imports';

// Re-export everything for consumers
export type { Address } from './_lib/validators/shared';
export { addressValidator } from './_lib/validators/shared';

export type { User } from './_lib/validators/users';
export type { EmployeeRole } from './_lib/validators/employees';
export { employeeRoleValidator } from './_lib/validators/employees';
export type { Team } from './_lib/validators/teams';
export type {
  AccessLevel,
  AccessModule,
  RoleAccess,
  AccessWarning,
} from './_lib/validators/access';
export {
  ACCESS_MODULES,
  ACCESS_LEVELS,
  accessLevelValidator,
  roleAccessValidator,
  accessWarnings,
  uniformAccess,
  isFullAccess,
} from './_lib/validators/access';
export type { Role } from './_lib/validators/roles';
export {
  roleValidator,
  DEFAULT_ROLES,
  BUILT_IN_ROLE_KEYS,
  ADMIN_ROLE_KEY,
  DEFAULT_ROLE_KEY,
  MAX_ROLE_LABEL_LENGTH,
  roleKeyOf,
} from './_lib/validators/roles';
export { teamValidator, MAX_TEAM_NAME_LENGTH } from './_lib/validators/teams';
export { userValidator } from './_lib/validators/users';

export type { AppConfig, SsoProvider } from './_lib/validators/appConfig';
export { appConfigValidator, ssoProviderValidator } from './_lib/validators/appConfig';

export type {
  LifecycleStage,
  LifecycleConfig,
  LifecycleChangeSource,
  LifecycleStageHistory,
} from './_lib/validators/lifecycle';
export {
  lifecycleStageValidator,
  lifecycleConfigValidator,
  lifecycleChangeSourceValidator,
  lifecycleStageHistoryValidator,
} from './_lib/validators/lifecycle';

export type { AuditLog, AuditLogEntityType, AuditLogAction } from './_lib/validators/auditLogs';

export type { Company } from './_lib/validators/companies';
export { companyValidator } from './_lib/validators/companies';

export type {
  LeadDedupe,
  DuplicateReason,
  LeadDuplicate,
  DuplicateScan,
} from './_lib/validators/duplicates';
export {
  leadDedupeValidator,
  duplicateReasonValidator,
  leadDuplicateValidator,
  duplicateScanValidator,
} from './_lib/validators/duplicates';

export type {
  Attachment,
  AttachmentEntityType,
  AttachmentsConfig,
  StorageProvider,
} from './_lib/validators/attachments';
export {
  attachmentValidator,
  attachmentEntityTypeValidator,
  attachmentsConfigValidator,
  storageProviderValidator,
  DEFAULT_ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_BYTES_CEILING,
} from './_lib/validators/attachments';

export type { Activity, ActivityType, ActivityStatus } from './_lib/validators/activities';
export {
  activityValidator,
  activityTypeValidator,
  activityStatusValidator,
} from './_lib/validators/activities';

export type {
  Deal,
  DealStatus,
  Pipeline,
  PipelineStage,
  DealStageHistory,
} from './_lib/validators/deals';
export {
  dealValidator,
  dealStatusValidator,
  pipelineValidator,
  pipelineStageValidator,
  dealStageHistoryValidator,
} from './_lib/validators/deals';

export type {
  Lead,
  MarketingConsentChannel,
  ConsentSource,
  Campaign,
  CampaignStatus,
  CampaignChannel,
  MessageType,
  CampaignSend,
  CampaignSendStatus,
  CampaignTrackedLink,
  CampaignLinkToken,
  CampaignEvent,
  CampaignEventType,
  TrackedLinkStandardField,
  LeadNote,
} from './_lib/validators/crm';
export {
  leadValidator,
  trackedLinkStandardFieldValidator,
  marketingConsentChannelValidator,
  consentSourceValidator,
  campaignValidator,
  campaignStatusValidator,
  campaignChannelValidator,
  messageTypeValidator,
  campaignSendValidator,
  campaignSendStatusValidator,
  campaignTrackedLinkValidator,
  campaignLinkTokenValidator,
  campaignEventValidator,
  campaignEventTypeValidator,
  leadNoteValidator,
} from './_lib/validators/crm';

export type { LeadList, LeadListMember } from './_lib/validators/leadLists';
export { leadListValidator, leadListMemberValidator } from './_lib/validators/leadLists';

export type { ApiKey, ApiScope } from './_lib/validators/apiKeys';
export { apiKeyValidator, apiScopeValidator, API_SCOPES } from './_lib/validators/apiKeys';

export type {
  Form,
  FormField,
  FormFieldTarget,
  FormAfterSubmit,
  FormSubmission,
  FormStandardField,
} from './_lib/validators/forms';
export {
  formValidator,
  formFieldValidator,
  formFieldTargetValidator,
  formAfterSubmitValidator,
  formSubmissionValidator,
  formStandardFieldValidator,
  formFieldKey,
  validateFormShape,
  FORM_STANDARD_FIELDS,
  MAX_FORM_FIELDS,
} from './_lib/validators/forms';

export type {
  WorkflowEmailEvent,
  WorkflowSmsEvent,
  WorkflowTrigger,
  WorkflowTriggerType,
  WorkflowLeadTarget,
  WorkflowWaitUnit,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowStatus,
  Workflow,
  WorkflowRunStatus,
  WorkflowRun,
  WorkflowStepOutcome,
  WorkflowRunStep,
} from './_lib/validators/workflows';
export {
  workflowEmailEventValidator,
  workflowSmsEventValidator,
  workflowTriggerValidator,
  workflowLeadTargetValidator,
  workflowWaitUnitValidator,
  workflowNodeValidator,
  workflowStatusValidator,
  workflowValidator,
  workflowRunStatusValidator,
  workflowRunValidator,
  workflowStepOutcomeValidator,
  workflowRunStepValidator,
} from './_lib/validators/workflows';

export type {
  PropertyEntityType,
  PropertyType,
  PropertyOption,
  PropertyValue,
  PropertyValidation,
  PropertyDefinition,
} from './_lib/validators/properties';
export {
  propertyTypeValidator,
  propertyOptionValidator,
  propertyValueValidator,
  propertyValidationValidator,
  propertyDefinitionValidator,
  PROPERTY_ENTITY_TYPES,
  propertyEntityTypeValidator,
  customPropertiesValidator,
  validatePropertyValue,
  customPropertyParamKey,
  formatPropertyParamValue,
  OPTION_BASED_TYPES,
} from './_lib/validators/properties';

const tables = {
  // Sessions, accounts and verifications live inside the Better Auth component (convex/convex.config.ts), not in this schema.
  users: defineTable(userValidator)
    .index('by_email', ['email', 'deletedAt'])
    .index('by_email_type', ['email', 'type', 'deletedAt'])
    .index('by_type', ['type'])
    // Live users of a type without scanning the deleted ones (seat counts, overlays).
    .index('by_type_deleted', ['type', 'deletedAt'])
    .index('by_authId', ['authId']),

  // Invitation allowlist (Better Auth membership gate). See invitations validator.
  invitations: defineTable(invitationValidator)
    .index('by_email', ['email'])
    .index('by_email_status', ['email', 'status'])
    .index('by_status', ['status'])
    // The purge reads expired pending invitations straight from the index.
    .index('by_status_expiresAt', ['status', 'expiresAt']),

  auditLogs: defineTable(auditLogValidator)
    .index('by_entity', ['entityType', 'entityId'])
    .index('by_timestamp', ['timestamp']),

  // Reusable e-mails (validators/emailTemplates.ts): the ones people wrote, read whole and filtered by scope.
  emailTemplates: defineTable(emailTemplateValidator).index('by_deletedAt', ['deletedAt']),
  // Text blocks typed by shortcut: a handful of rows.
  snippets: defineTable(snippetValidator).index('by_shortcut', ['shortcut']),

  // The topics a contact subscribes to (validators/subscriptions.ts): a handful of rows, read whole.
  subscriptionTypes: defineTable(subscriptionTypeValidator),
  // Every change of a contact's consent, never edited: the proof of when and how it was collected.
  consentEvents: defineTable(consentEventValidator).index('by_lead', ['leadId', 'at']),
  // The refusals of contacts deleted for good, by hashed address: never purged, that is their purpose.
  optOutKeys: defineTable(optOutKeyValidator).index('by_key', ['key']),

  leads: defineTable(leadValidator)
    // [lifecycleStage, _creationTime]: single-stage filter under the default sort.
    .index('by_lifecycleStage', ['lifecycleStage'])
    .index('by_company', ['companyId'])
    .index('by_consentToken', ['consentToken'])
    .index('by_lastName', ['lastName'])
    .index('by_leadScore', ['leadScore'])
    // The contacts that carry page-view marks, for the sweep when named tracking is left.
    .index('by_lastPageViewAt', ['lastPageViewAt'])
    .index('by_email', ['email'])
    // Duplicate detection candidates (lib/duplicates/detection.ts): same phone / name block.
    .index('by_dedupe_phone', ['dedupe.phone'])
    .index('by_dedupe_block', ['dedupe.block'])
    // An import row's namesakes.
    .index('by_dedupe_name', ['dedupe.name'])
    // The nightly purge reads the trash oldest first (lib/retention/purge.ts).
    .index('by_deletedAt', ['deletedAt'])
    .searchIndex('by_searchText', { searchField: 'searchText' }),

  // Potential duplicate pairs found by a scan: `by_pair` dedupes upserts, `by_leadA` and `by_leadB` clear a merged lead's pairs.
  leadDuplicates: defineTable(leadDuplicateValidator)
    .index('by_pair', ['leadAId', 'leadBId'])
    // [status, score]: the open list reads strongest pairs first (desc).
    .index('by_status_score', ['status', 'score'])
    .index('by_leadA', ['leadAId'])
    .index('by_leadB', ['leadBId']),

  duplicateScans: defineTable(duplicateScanValidator).index('by_status', ['status']),

  attachments: defineTable(attachmentValidator)
    .index('by_entity', ['entityType', 'entityId'])
    // Whether a blob is a record's file: an e-mail image may not be registered over one.
    .index('by_storageId', ['storageId']),

  // The images of e-mail bodies the CRM hosts: `by_campaign_createdAt` serves the purge of the unclaimed ones.
  emailImages: defineTable(emailImageValidator)
    .index('by_storageId', ['storageId'])
    .index('by_campaign_createdAt', ['campaignId', 'createdAt']),

  teams: defineTable(teamValidator),

  // Roles = rows of the access matrix (see roleValidator); resolved by key per request.
  roles: defineTable(roleValidator).index('by_key', ['key']),

  companies: defineTable(companyValidator)
    .index('by_domain', ['domain'])
    .index('by_country_registrationNumber', ['country', 'registrationNumber'])
    .index('by_vatNumber', ['vatNumber'])
    .index('by_name', ['name'])
    .index('by_deletedAt', ['deletedAt'])
    .searchIndex('by_searchText', { searchField: 'searchText' }),

  pipelines: defineTable(pipelineValidator),

  deals: defineTable(dealValidator)
    .index('by_pipeline_stage', ['pipelineId', 'stageKey'])
    .index('by_pipeline_status', ['pipelineId', 'status'])
    .index('by_lead', ['leadId'])
    .index('by_deletedAt', ['deletedAt']),

  dealStageHistory: defineTable(dealStageHistoryValidator).index('by_deal', ['dealId']),

  activities: defineTable(activityValidator)
    .index('by_owner_status_dueAt', ['ownerId', 'status', 'dueAt'])
    // « Mon équipe » buckets: team-assigned tasks.
    .index('by_team_status_dueAt', ['teamId', 'status', 'dueAt'])
    .index('by_lead', ['leadId'])
    .index('by_company', ['companyId'])
    .index('by_deal', ['dealId'])
    .index('by_telephonyCallId', ['telephonyCallId'])
    .index('by_deletedAt', ['deletedAt']),

  telephonyDials: defineTable(telephonyDialValidator).index('by_user_phone', ['userId', 'phone']),

  propertyDefinitions: defineTable(propertyDefinitionValidator).index('by_entityType', [
    'entityType',
  ]),

  // The values of the properties marked unique, one row per contact (lib/properties/unique.ts).
  leadUniqueValues: defineTable(leadUniqueValueValidator)
    .index('by_value', ['definitionId', 'value'])
    .index('by_clash', ['definitionId', 'clash', 'value'])
    .index('by_lead', ['leadId', 'definitionId']),

  // Named lead groupings (typically CSV imports). Few rows, read in full.
  leadLists: defineTable(leadListValidator).index('by_kind', ['kind']),

  // Lead ↔ list junction: `by_list_lead` serves both the membership checks and, as a prefix on listId, the scans of a list.
  leadListMembers: defineTable(leadListMemberValidator)
    .index('by_list_lead', ['listId', 'leadId'])
    .index('by_lead', ['leadId']),

  scoringRules: defineTable(scoringRuleValidator),

  apiKeys: defineTable(apiKeyValidator).index('by_keyId', ['keyId']),

  // Connector foundation: a user's account at a provider (tokens as ciphertext), the connections in progress, the grants awaiting their owner.
  connectorAccounts: defineTable(connectorAccountValidator).index('by_user_provider', [
    'userId',
    'provider',
  ]),
  connectorStates: defineTable(connectorStateValidator)
    .index('by_nonceHash', ['nonceHash'])
    .index('by_expiresAt', ['expiresAt']),
  connectorPendingAccounts: defineTable(connectorPendingAccountValidator)
    .index('by_tokenHash', ['tokenHash'])
    .index('by_expiresAt', ['expiresAt']),
  connectorFailures: defineTable(connectorFailureValidator)
    .index('by_tokenHash', ['tokenHash'])
    .index('by_expiresAt', ['expiresAt']),

  apiIdempotencyKeys: defineTable(apiIdempotencyKeyValidator)
    .index('by_apiKey_key', ['apiKeyId', 'key'])
    .index('by_expiresAt', ['expiresAt']),

  scoringState: defineTable(scoringStateValidator),

  // Public capture forms (settings-managed). Few rows, read in full.
  forms: defineTable(formValidator).index('by_deletedAt', ['deletedAt']),

  formSubmissions: defineTable(formSubmissionValidator).index('by_lead', ['leadId']),

  // Hosted pages (/p/<slug>): few rows, the ones people built.
  landingPages: defineTable(landingPageValidator)
    .index('by_slug', ['slug'])
    .index('by_deletedAt', ['deletedAt']),

  // The counters of a page by day, summed on read (landingPageStatsValidator).
  landingPageStats: defineTable(landingPageStatsValidator)
    .index('by_page_day_test_variant_shard', ['pageId', 'day', 'test', 'variant', 'shard'])
    // A test reads its own rows and no other of the page.
    .index('by_page_test_day', ['pageId', 'test', 'day']),

  // Browser identity for progressive profiling (see formVisitorTokenValidator).
  formVisitorTokens: defineTable(formVisitorTokenValidator)
    .index('by_token', ['token'])
    .index('by_lead', ['leadId']),

  campaigns: defineTable(campaignValidator)
    .index('by_status', ['status'])
    // The campaigns sent from one template, for its usage figures.
    .index('by_template', ['templateId'])
    // Closed campaigns past their retention whose tracked links are still there, for the purge: a campaign leaves the range once they are gone.
    .index('by_status_linksPurgedAt_updatedAt', ['status', 'linksPurgedAt', 'updatedAt'])
    // The list and the pickers search a name as one types.
    .searchIndex('by_name', { searchField: 'name', filterFields: ['status'] }),

  // The counters of a campaign, summed over its rows on read.
  campaignStatShards: defineTable(campaignStatShardValidator).index('by_campaign_shard', [
    'campaignId',
    'shard',
  ]),

  campaignSends: defineTable(campaignSendValidator)
    .index('by_campaign', ['campaignId'])
    .index('by_campaign_status', ['campaignId', 'status'])
    // The pending sends due by now, and the earliest still to come.
    .index('by_campaign_status_sendAt', ['campaignId', 'status', 'sendAt'])
    .index('by_lead', ['leadId'])
    // Whether one contact has a send in one campaign: the exclusions of a new campaign.
    .index('by_lead_campaign', ['leadId', 'campaignId'])
    // Correlates the providers' webhook events back to the send.
    .index('by_providerMessageId', ['providerMessageId'])
    // Correlates inbound SMS events by recipient phone: an inbound STOP carries a fresh messageId that won't match by_providerMessageId.
    .index('by_smsRecipient', ['smsRecipient']),

  // Per-recipient tracked-link tokens, resolved by the public GET /l/<token> HTTP route.
  campaignLinkTokens: defineTable(campaignLinkTokenValidator)
    .index('by_token', ['token'])
    .index('by_send', ['sendId'])
    // The one-time value a click left in the landing URL, for the tracking beacon that redeems it.
    .index('by_identifyHash', ['identifyHash'])
    // The purge drops the tokens of a closed campaign once its retention is over.
    .index('by_campaign', ['campaignId']),

  // Append-only event log: `by_campaign_eventAt` drives the campaign page's table, `by_send` the recipient's timeline and the webhook dedup, `by_lead_eventAt` the lead's timeline.
  campaignEvents: defineTable(campaignEventValidator)
    .index('by_campaign_eventAt', ['campaignId', 'eventAt'])
    .index('by_send', ['sendId'])
    .index('by_lead_eventAt', ['leadId', 'eventAt'])
    .index('by_eventAt', ['eventAt']),

  // Free-text notes attached to a lead (many per lead, pinnable). See crm validators.
  leadNotes: defineTable(leadNoteValidator).index('by_lead', ['leadId']),

  // Append-only lifecycle transitions: `by_lead` serves the lead page timeline, in _creationTime order.
  lifecycleStageHistory: defineTable(lifecycleStageHistoryValidator).index('by_lead', ['leadId']),
  // `by_status` serves the dispatch of every lead event: only the workflows that run are read.
  workflows: defineTable(workflowValidator).index('by_status', ['status']),

  // One row per enrollment: `by_workflow_lead` serves the re-enrollment, active-run and daily-cap checks, `by_workflow_status` the resume on activation and the active counts.
  workflowRuns: defineTable(workflowRunValidator)
    .index('by_workflow', ['workflowId'])
    .index('by_workflow_status', ['workflowId', 'status'])
    .index('by_workflow_lead', ['workflowId', 'leadId'])
    .index('by_lead', ['leadId']),

  // Append-only per-run step log (≤ MAX_STEPS_PER_RUN rows per run).
  workflowRunSteps: defineTable(workflowRunStepValidator)
    .index('by_run', ['runId'])
    // Finished steps past their retention, per outcome, for the purge.
    .index('by_status_startedAt', ['status', 'startedAt'])
    // A contact's steps in one read, for the RGPD export.
    .index('by_lead', ['leadId']),

  // The RGPD requests handled, one row each, kept after the contact is gone (validators/rgpd.ts).
  rgpdRequests: defineTable(rgpdRequestValidator)
    .index('by_lead', ['leadId'])
    // Erasures left in progress by a failed step, for the hourly resume.
    .index('by_outcome_requestedAt', ['outcome', 'requestedAt']),

  // Web tracking (validators/tracking.ts): browsers by their cookie id, and their page views.
  webVisitors: defineTable(webVisitorValidator)
    .index('by_visitor', ['visitorId'])
    .index('by_lead', ['leadId'])
    // Idle browsers past the tracking retention, for the purge.
    .index('by_lastSeenAt', ['lastSeenAt']),
  pageViews: defineTable(pageViewValidator)
    // A browser's views by contact: the anonymous ones (no contact) are what an identification attaches.
    .index('by_visitor_lead_at', ['visitorId', 'leadId', 'at'])
    .index('by_lead_at', ['leadId', 'at'])
    // Views past the tracking retention, for the purge.
    .index('by_at', ['at']),

  // Advanced import (validators/imports.ts): saved column mappings, one job per file, its rows while they are needed.
  importMappings: defineTable(importMappingValidator).index('by_entity', ['entity']),
  importJobs: defineTable(importJobValidator)
    .index('by_createdBy_updatedAt', ['createdBy', 'updatedAt'])
    // Finished jobs past their retention, for the purge of their error rows.
    .index('by_status_finishedAt', ['status', 'finishedAt']),
  importRows: defineTable(importRowValidator)
    .index('by_job_index', ['jobId', 'index'])
    // The report lists one outcome at a time: the duplicates to decide on, the rows in error to export.
    .index('by_job_outcome_index', ['jobId', 'outcome', 'index']),

  // The facts to tell, a queue the fan-out drains oldest first (lib/notifications).
  notificationEvents: defineTable(notificationEventValidator).index('by_at', ['at']),
  // Singleton: the pending fan-out run. Read with `.first()`.
  notificationFanOut: defineTable(notificationFanOutValidator),
  // One row per person told; every read starts with the person.
  notifications: defineTable(notificationValidator)
    .index('by_user_unread', ['userId', 'readAt', 'deliveredAt'])
    .index('by_user_created', ['userId', 'createdAt'])
    // The same fact twice rings once while the first is unread.
    .index('by_dedupe_unread', ['dedupeKey', 'readAt'])
    // The purge reads the aged rows straight from the index.
    .index('by_createdAt', ['createdAt']),
  // The deliveries on external channels, purged with the notifications.
  notificationDeliveries: defineTable(notificationDeliveryValidator)
    // A notification refreshed while its delivery still waits adds none.
    .index('by_notification', ['notificationId', 'channel', 'status'])
    .index('by_createdAt', ['createdAt']),
  notificationPreferences: defineTable(notificationPreferencesValidator).index('by_user', [
    'userId',
  ]),

  // Singleton runtime config (org basics + SSO providers). Read with `.first()`.
  appConfig: defineTable(appConfigValidator),
};

export default defineSchema({ ...tables, ...extensionTables });
