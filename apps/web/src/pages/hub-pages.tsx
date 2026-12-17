/**
 * P204: the office pages of the Agentic hub (components/hub-frame.tsx): the Library, Forms, AI reports, Library
 * analytics, Members and organization, and Sign-in and usage. Who may open each is the router's and the sidebar's rule
 * (nav.ts: the Library, Forms and AI reports given to the person; members.manage, team.manage or org.manage for Members
 * and organization; members.manage for Sign-in and usage); the hub and the office check again.
 */
import { HubFrame } from "@/components/hub-frame";

export const LibraryHubPage = () => <HubFrame view="library" title="Library" />;
export const FormsHubPage = () => <HubFrame view="forms" title="Forms" />;
export const ReportsHubPage = () => <HubFrame view="aireports" title="AI reports" />;
export const LibraryAnalyticsHubPage = () => <HubFrame view="libanalytics" title="Library analytics" />;
export const MembersHubPage = () => <HubFrame view="members" title="Members and organization" />;
export const SigninsHubPage = () => <HubFrame view="signins" title="Sign-in and usage" />;
