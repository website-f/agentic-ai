import { teamsEvidenceModule } from './connections-teams/controller';
import { ItExtractionController } from './arisha-it-extraction.controller';
import { ItImportReviewController } from './arisha-it-import.controller';
import { DraftHelpController } from './draft-help.controller';
import { KeyInController } from './key-in.controller';
import { QuoteSheetController } from './quote-sheet.controller';
import { StaffDirectoryController } from './staff-directory.controller';
import { jobEmailRuntimeModule } from './connections-mail/controllers';
import { Module } from '@nestjs/common';
import {
  AnalyticsFeedController,
  AppController,
  InhouseFeedController,
  AuthController,
  DoorFeedController,
  HealthController,
  JaFeedController,
  OfficeController,
  PlannerFeedController,
  ShareController,
} from './controllers';
import { ViewAsController } from './view-as.controller';
import { Db } from './db';
import { GuardPhoneController, GuardPhoneOpenController } from './guard-phone.controller';
import { SiteDeviceController, SiteDeviceOpenController } from './site-device.controller';
import { CleaningController } from './cleaning.controller';
import { RosterController } from './roster.controller';
import { ConnectionsController } from './connections.controller';
import { SharePointConnections } from './connections';
import { alertsModule } from './alerts/controller';
import { usageModule } from './m365-usage/controller';
import { m365ConnectionsModule } from './connections-m365/controller';
import { OrgController, OrgHealthController } from './org.controller';
import { SPECIAL_OPS_CONTROLLERS } from './special-ops.controller';
import { WHATSAPP_CONTROLLERS, WhatsAppRunner } from './whatsapp';
import { TenderWatcherRunner } from './tender-watcher-online';
import { AutoReportsRunner } from './auto-reports-online';
import { PlannerSyncRunner } from './planner-sync-online';
import { TeamsApprovalsRunner } from './teams-approvals-online';
import { OfflineController } from './offline.controller';
// Agentic Office: office sign-in/hosting routes, staff check-in by place and the InfoTech attendance PDF reports.
import { CheckinController } from './checkin.controller';
import { AttendanceReportsController, AttendanceUploads } from './attendance-reports.controller';
import { PRIMAHOME_CONTROLLERS } from './primahome-link.controller';
import { PrimaHomeSender } from './primahome-sender';

const jobEmail = jobEmailRuntimeModule();
const teamsEvidence = teamsEvidenceModule();
const alerts = alertsModule();
const usage = usageModule();
const m365 = m365ConnectionsModule();

@Module({
  controllers: [
    HealthController,
    AttendanceReportsController,
    AuthController,
    CheckinController,
    OfficeController,
    AppController,
    JaFeedController,
    DoorFeedController,
    PlannerFeedController,
    AnalyticsFeedController,
    InhouseFeedController,
    ConnectionsController,
    ItExtractionController,
    ItImportReviewController,
    ...jobEmail.controllers,
    ...teamsEvidence.controllers,
    OfflineController,
    ...SPECIAL_OPS_CONTROLLERS,
    ...WHATSAPP_CONTROLLERS,
    OrgHealthController,
    OrgController,
    ...m365.controllers,
    ShareController,
    StaffDirectoryController,
    CleaningController,
    RosterController,
    ...alerts.controllers,
    DraftHelpController,
    KeyInController,
    QuoteSheetController,
    GuardPhoneOpenController,
    GuardPhoneController,
    SiteDeviceOpenController,
    SiteDeviceController,
    ViewAsController,
    ...PRIMAHOME_CONTROLLERS,
    ...usage.controllers,
  ],
  providers: [
    Db,
    { provide: SharePointConnections, useFactory: () => new SharePointConnections() },
    { provide: AttendanceUploads, useFactory: () => new AttendanceUploads() },
    ...jobEmail.providers,
    ...teamsEvidence.providers,
    WhatsAppRunner,
    TenderWatcherRunner,
    TeamsApprovalsRunner,
    AutoReportsRunner,
    PlannerSyncRunner,
    PrimaHomeSender,
    ...m365.providers,
    ...alerts.providers,
    ...usage.providers,
  ],
})
export class AppModule {}
